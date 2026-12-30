'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');

const directory = storage => path.join(storage, 'motionguard-ring');
function privateDir(storage) {
  const dir = directory(storage);
  fs.mkdirSync(dir, { mode: 0o700, recursive: true });
  const st = fs.lstatSync(dir);
  if (!st.isDirectory() || (st.mode & 0o077) || (process.getuid && st.uid !== process.getuid())) {
    throw Error('Ring provider directory must be private and owned by the service user.');
  }
  return dir;
}
function readPrivate(dir, name) {
  const fd = fs.openSync(path.join(dir, name), fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile() || (st.mode & 0o077) || st.size > 1024 * 1024 || (process.getuid && st.uid !== process.getuid())) throw Error('Invalid private Ring file.');
    return fs.readFileSync(fd, 'utf8');
  } finally { fs.closeSync(fd); }
}
function writePrivate(dir, name, data) {
  const tmp = path.join(dir, '.' + name + '.' + crypto.randomBytes(12).toString('hex'));
  let fd;
  try {
    fd = fs.openSync(tmp, 'wx', 0o600);
    fs.writeFileSync(fd, data);
    fs.fsyncSync(fd);
    fs.closeSync(fd); fd = undefined;
    fs.renameSync(tmp, path.join(dir, name));
    const d = fs.openSync(dir, 'r');
    try { fs.fsyncSync(d); } finally { fs.closeSync(d); }
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
    try { fs.unlinkSync(tmp); } catch {}
  }
}
function enroll(storage, token) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 100000 || /\s/.test(token)) throw Error('Invalid token input.');
  const dir = privateDir(storage);
  if (fs.existsSync(path.join(dir, 'token'))) throw Error('Token already enrolled. Stop MotionGuard and explicitly remove the old token before re-enrolling.');
  writePrivate(dir, 'token', token);
}
function readRingInventory(storage) {
  try {
    const raw = JSON.parse(readPrivate(privateDir(storage), 'inventory.json'));
    return { state: 'cached', checkedAt: raw.checkedAt, devices: Array.isArray(raw.devices) ? raw.devices.filter(d => d.provider === 'ring' && /^\d+$/.test(d.resourceId)) : [] };
  } catch { return { state: 'unavailable', devices: [] }; }
}
// Only expose bounded diagnostic metadata, never raw notification payloads.
function notificationCategory(notification, actions) {
  const value = notification?.android_config?.category;
  if (typeof value !== 'string') return 'missing';
  if (value === actions.Motion) return 'motion';
  if (actions.Ding && value === actions.Ding) return 'ding';
  // Ring category identifiers are useful for troubleshooting; reject arbitrary strings.
  return /^com\.ring\.[a-zA-Z0-9._-]{1,100}$/.test(value) ? value : 'other';
}
function readRingDiagnostics(storage) {
  try {
    const data = JSON.parse(readPrivate(privateDir(storage), 'diagnostics.json'));
    const age = Date.now() - Date.parse(data.updatedAt);
    return { ...data, stale: !Number.isFinite(age) || age > 45000 || age < -5000 };
  } catch { return { state: 'unavailable', cameras: [], stale: true }; }
}
async function loadRing(dir) {
  const pkgDir = path.join(dir, 'node_modules', 'ring-client-api');
  const pkg = JSON.parse(fs.readFileSync(path.join(pkgDir, 'package.json'), 'utf8'));
  if (pkg.version !== '15.0.1') throw Error('Install the pinned Ring client in the private provider directory.');
  const entry = path.resolve(pkgDir, pkg.main || 'lib/index.js');
  if (!entry.startsWith(pkgDir + path.sep)) throw Error('Invalid Ring client entry.');
  return import(pathToFileURL(entry).href);
}
class RingProvider {
  constructor(storage, onMotion, log, load = loadRing) {
    this.storage = storage; this.onMotion = onMotion; this.log = log; this.load = load;
    this.subs = []; this.stopped = false;
    this.diagnostics = { state: 'starting', startedAt: new Date().toISOString(), cameras: [], zones: [] };
    this.diagnosticTimer = null;
  }
  publishDiagnostics() {
    try {
      this.diagnostics.updatedAt = new Date().toISOString();
      if (this.effectiveSettings) this.diagnostics.effectiveSettings = this.effectiveSettings();
      writePrivate(privateDir(this.storage), 'diagnostics.json', JSON.stringify(this.diagnostics));
    } catch {
      if (!this.diagnosticWriteFailed) this.log.warn('Direct Ring diagnostics write failed.');
      this.diagnosticWriteFailed = true;
    }
  }
  recordZoneOutcome(zoneId, kind, result) {
    try {
      let zone = this.diagnostics.zones.find(z => z.zoneId === zoneId);
      if (!zone) {
        if (this.diagnostics.zones.length >= 100) return;
        zone = { zoneId, motion: {}, restore: {}, lastMotion: null, lastRestore: null };
        this.diagnostics.zones.push(zone);
      }
      const counters = kind === 'restore' ? zone.restore : zone.motion;
      counters[result.status] = (counters[result.status] || 0) + 1;
      zone[kind === 'restore' ? 'lastRestore' : 'lastMotion'] = { ...result, at: new Date().toISOString() };
    } catch { /* Observability must never interrupt lighting. */ }
  }
  recordNotification(camera, notification, actions) {
    const category = notificationCategory(notification, actions);
    const motion = category === 'motion';
    camera.received++;
    camera.lastNotificationAt = new Date().toISOString();
    camera.lastCategory = category;
    if (motion) {
      camera.accepted++;
      camera.lastMotionAt = camera.lastNotificationAt;
    } else camera.filtered++;
    if (this.verbose !== false) this.log.info('Direct Ring notification for "' + camera.name + '": category=' + category +
      ' decision=' + (motion ? 'accepted' : 'filtered') + ' received=' + camera.received);
    return motion;
  }
  async start() {
    this.publishDiagnostics();
    const dir = privateDir(this.storage);
    const refreshToken = readPrivate(dir, 'token').trim();
    const { RingApi, PushNotificationAction } = await this.load(dir);
    if (this.stopped) return;
    if (!RingApi || !PushNotificationAction?.Motion) throw Error('Unsupported Ring client API.');
    this.api = new RingApi({ refreshToken, controlCenterDisplayName: 'MotionGuard for Hue', debug: false });
    // Subscribe before authenticating/discovering to capture the initial rotation.
    this.subs.push(this.api.onRefreshTokenUpdated.subscribe(({ newRefreshToken }) => {
      if (this.stopped) return;
      try {
        if (typeof newRefreshToken !== 'string' || !newRefreshToken) throw Error('Invalid token.');
        writePrivate(dir, 'token', newRefreshToken);
        this.diagnostics.lastTokenPersistedAt = new Date().toISOString();
      } catch {
        this.log.error('Ring token persistence failed; stopping direct provider. Re-enrollment may be required.');
        this.stop('token-persistence-failed');
      }
    }));
    const cameras = await this.api.getCameras();
    if (this.stopped) return;
    const devices = [];
    const seen = new Set();
    for (const camera of cameras) {
      const resourceId = String(camera.id);
      if (!/^\d+$/.test(resourceId) || seen.has(resourceId) || !camera.onNewNotification?.subscribe) continue;
      seen.add(resourceId);
      const name = String(camera.name || 'Ring camera').replace(/[\r\n]/g, ' ').slice(0, 100);
      devices.push({ id: 'ring:' + resourceId, resourceId, provider: 'ring', name, serviceName: 'Ring camera motion', event: 'motion', plugin: 'Ring (direct experimental)', bridge: 'Ring cloud' });
      const stats = { resourceId, name, subscription: 'attached', received: 0, accepted: 0, filtered: 0,
        routed: 0, noDispatch: 0, routeErrors: 0, lastCategory: null, lastNotificationAt: null, lastMotionAt: null, lastDispatchAt: null, outcomes: {}, recent: [] };
      this.diagnostics.cameras.push(stats);
      this.subs.push(camera.onNewNotification.subscribe({
        next: notification => {
          if (this.stopped || !this.recordNotification(stats, notification, PushNotificationAction)) return;
          this.log.info('Direct Ring motion received for "' + name + '".');
          Promise.resolve().then(() => this.onMotion(resourceId)).then(result => {
            if (this.stopped) return;
            const dispatched = Number(result?.dispatched || 0);
            const failed = Number(result?.failed || 0);
            stats.routeErrors += failed;
            const outcomes = Array.isArray(result?.outcomes) ? result.outcomes.slice(0, 100) : [];
            for (const item of outcomes) stats.outcomes[item.status] = (stats.outcomes[item.status] || 0) + 1;
            stats.recent.push({ at: new Date().toISOString(), outcomes });
            if (stats.recent.length > 10) stats.recent.shift();
            if (dispatched > 0) {
              stats.routed++;
              stats.lastDispatchAt = new Date().toISOString();
            } else {
              stats.noDispatch++;
              this.log.info('Direct Ring motion for "' + name + '" produced no successful zone dispatch (unmapped, disabled, deduplicated or failed).');
            }
          }).catch(() => {
            stats.routeErrors++;
            this.log.error('Direct Ring event routing failed.');
          });
        },
        error: () => {
          stats.subscription = 'error';
          this.log.error('Direct Ring notification subscription failed for "' + name + '".');
          this.publishDiagnostics();
        },
        complete: () => {
          stats.subscription = 'completed';
          this.publishDiagnostics();
        },
      }));
    }
    writePrivate(dir, 'inventory.json', JSON.stringify({ checkedAt: new Date().toISOString(), devices }));
    this.diagnostics.state = 'discovered';
    this.publishDiagnostics();
    this.diagnosticTimer = setInterval(() => this.publishDiagnostics(), 5000);
    this.diagnosticTimer.unref?.();
    this.log.info('Direct Ring provider discovered ' + devices.length + ' camera(s); awaiting live motion events.');
  }
  stop(reason = 'stopped') {
    if (this.stopped) return;
    this.stopped = true;
    clearInterval(this.diagnosticTimer);
    this.diagnostics.state = reason;
    this.publishDiagnostics();
    for (const sub of this.subs.splice(0)) { try { sub.unsubscribe(); } catch {} }
    try { Promise.resolve(this.api?.disconnect()).catch(() => {}); } catch {}
  }
}
module.exports = { RingProvider, enroll, readRingInventory, readRingDiagnostics, notificationCategory };

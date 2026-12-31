'use strict';
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { HistoryObserver, historyFailure, safeTotals } = require('./ring-history');
const RING_VERSION = '15.0.1';
const MAX_PRIVATE_BYTES = 1024 * 1024;
const validToken = token => typeof token === 'string' && token.length >= 20 && token.length <= 100000 && !/\s/.test(token);
// A timed-out teardown is not proof of disconnection. Never replace that session.
async function bounded(task, ms) {
  let timer;
  try { return await Promise.race([task, new Promise((_, reject) => { timer = setTimeout(() => reject(Error('Session transition timed out')), ms); })]); }
  finally { clearTimeout(timer); }
}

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
    if (!st.isFile() || (st.mode & 0o077) || st.size > MAX_PRIVATE_BYTES || (process.getuid && st.uid !== process.getuid())) throw Error('Invalid private Ring file.');
    return fs.readFileSync(fd, 'utf8');
  } finally { fs.closeSync(fd); }
}
function writePrivate(dir, name, data) {
  if (Buffer.byteLength(data) > MAX_PRIVATE_BYTES) throw Error('Private Ring file exceeds size limit.');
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
  if (!validToken(token)) throw Error('Invalid token input.');
  const dir = privateDir(storage);
  // Atomic no-clobber enrollment: concurrent UI/CLI requests cannot replace a live token.
  const temp = path.join(dir, '.enroll-' + crypto.randomBytes(16).toString('hex'));
  try {
    const fd = fs.openSync(temp, 'wx', 0o600);
    try { fs.writeFileSync(fd, token); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.linkSync(temp, path.join(dir, 'token'));
    const d = fs.openSync(dir, 'r');
    try { fs.fsyncSync(d); } finally { fs.closeSync(d); }
  } finally { try { fs.unlinkSync(temp); } catch {} }
}
function ringSetupStatus(storage) {
  const status = { credential: 'missing', client: 'missing', expectedVersion: RING_VERSION, installedVersion: null };
  let dir;
  try { dir = privateDir(storage); } catch { return { ...status, credential: 'storage-error', client: 'unknown' }; }
  try {
    const token = readPrivate(dir, 'token').trim();
    status.credential = validToken(token) ? 'enrolled' : 'invalid';
  } catch (error) { if (error?.code !== 'ENOENT') status.credential = 'unreadable'; }
  try {
    const pkg = resolveRingPackage();
    status.installedVersion = typeof pkg.version === 'string' && /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/.test(pkg.version) ? pkg.version : null;
    status.client = status.installedVersion === status.expectedVersion ? 'installed' : 'version-mismatch';
  } catch (error) { if (!['ENOENT','MODULE_NOT_FOUND','ERR_MODULE_NOT_FOUND'].includes(error?.code)) status.client = 'unreadable'; }
  const d = readRingDiagnostics(storage);
  status.runtime = d.stale ? 'unknown' : d.state;
  status.inventoryCount = readRingInventory(storage).devices.length;
  return status;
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
function resolveRingPackage() {
  // Resolve only the declared dependency using normal Node resolution, never
  // executable code from Homebridge's credential storage directory.
  let dir = path.dirname(require.resolve('ring-client-api'));
  for (;;) {
    const file = path.join(dir, 'package.json');
    if (fs.existsSync(file)) {
      const pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (pkg.name === 'ring-client-api') return pkg;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw Error('Ring client package metadata not found.');
}
async function loadRing() {
  if (resolveRingPackage().version !== RING_VERSION) throw Error('Supported optional Ring client not installed.');
  return import('ring-client-api');
}
class RingProvider {
  constructor(storage, onMotion, log, load = loadRing) {
    this.storage = storage; this.onMotion = onMotion; this.log = log; this.load = load;
    this.subs = []; this.stopped = false;
    this.diagnostics = { state: 'starting', startedAt: new Date().toISOString(), cameras: [], zones: [] };
    this.diagnosticTimer = null;
    this.historyTimer = null;
    this.historyTargets = [];
    this.historyFailures = 0;
    this.historyCursor = 0;
    this.historySuspended = false;
    this.reliabilityArchive = new Map();
    this.lastReliabilityWrite = 0;
    this.generation = 0;
    this.recoveryTimer = null;
    this.recoveryRunning = false;
    this.recovery = this.diagnostics.recovery = { state: 'idle', attempts: 0, successes: 0,
      failures: 0, consecutiveAttempts: 0, lastReason: null, nextAttemptAt: null, lastAttemptAt: null };
    this.recoveryDelays = [30000, 60000, 120000, 300000, 600000];
    this.sessionHealthySince = null;
    this.historyInFlight = null;
    this.transitionTimeoutMs = 30000;
    this.disconnectPromise = null;
  }
  scheduleRecovery(reason) {
    if (this.stopped || this.recoveryTimer || this.recoveryRunning || this.recovery.state === 'suspended') return;
    if (this.historySuspended) {
      this.recovery.state = 'suspended';
      this.recovery.lastReason = reason;
      this.diagnostics.state = 'degraded';
      this.publishDiagnostics();
      return;
    }
    const now = Date.now();
    if (this.sessionHealthySince && now - this.sessionHealthySince >= 30 * 60 * 1000) {
      this.recovery.consecutiveAttempts = 0;
    }
    this.sessionHealthySince = null;
    this.recovery.lastReason = reason;
    if (this.recovery.consecutiveAttempts >= this.recoveryDelays.length) {
      this.recovery.state = 'suspended';
      this.recovery.nextAttemptAt = null;
      this.diagnostics.state = 'degraded';
      this.log.warn('Direct Ring recovery limit reached; restart after checking provider configuration.');
      this.publishDiagnostics();
      return;
    }
    const delay = this.recoveryDelays[this.recovery.consecutiveAttempts];
    this.recovery.state = 'backoff';
    this.recovery.nextAttemptAt = new Date(now + delay).toISOString();
    this.diagnostics.state = 'degraded';
    this.recoveryTimer = setTimeout(() => {
      this.recoveryTimer = null;
      this.recover().catch(() => {
        if (!this.stopped) {
          this.recovery.state = 'suspended';
          this.recovery.nextAttemptAt = null;
          this.diagnostics.state = 'degraded';
          this.publishDiagnostics();
        }
      });
    }, delay);
    this.recoveryTimer.unref?.();
    this.publishDiagnostics();
  }
  async disconnectSession() {
    ++this.generation;
    clearTimeout(this.historyTimer);
    this.historyTimer = null;
    this.diagnostics.nextHistoryPollAt = null;
    // Wait for the existing request before creating another Ring session.
    // No timeout can safely imply that the old client actually stopped.
    if (this.historyInFlight) await bounded(this.historyInFlight.catch(() => {}), this.transitionTimeoutMs);
    const api = this.api;
    if (api) {
      await bounded(this.disconnectOnce(api), this.transitionTimeoutMs);
      if (this.api === api) this.api = null;
    }
    for (const sub of this.subs.splice(0)) { try { sub.unsubscribe(); } catch {} }
  }
  disconnectOnce(api) {
    if (!api) return Promise.resolve();
    if (this.disconnectPromise?.api === api) return this.disconnectPromise.task;
    const task = Promise.resolve().then(() => api.disconnect());
    this.disconnectPromise = { api, task };
    return task;
  }
  async recover() {
    if (this.stopped || this.recoveryRunning || this.recovery.state === 'suspended') return;
    if (this.historySuspended) {
      this.recovery.state = 'suspended';
      this.recovery.nextAttemptAt = null;
      this.publishDiagnostics();
      return;
    }
    this.recoveryRunning = true;
    this.recovery.state = 'recovering';
    this.recovery.nextAttemptAt = null;
    this.recovery.lastAttemptAt = new Date().toISOString();
    this.recovery.attempts++;
    this.recovery.consecutiveAttempts++;
    this.diagnostics.state = 'recovering';
    this.publishDiagnostics();
    try {
      // Transfer existing aggregate checkpoints into memory; do not depend on disk writes.
      const previous = new Map(this.historyTargets.map(t => [t.resourceId, t.observer]));
      await this.disconnectSession();
      if (this.stopped) return;
      for (const [id, observer] of previous) this.reliabilityArchive.set(id, observer.checkpoint());
      this.historyTargets = [];
      this.diagnostics.cameras = [];
      this.historyCursor = 0;
      this.historyFailures = 0;
      await this.connectSession(previous);
      if (this.stopped) return;
      if (this.diagnostics.state !== 'discovered') throw Error('Subscription did not attach');
      this.recovery.successes++;
      this.recovery.state = 'idle';
      this.sessionHealthySince = Date.now();
      this.log.info('Direct Ring recovery completed; subscriptions attached.');
    } catch (error) {
      if (this.stopped) return;
      this.recovery.failures++;
      this.diagnostics.state = 'degraded';
      // If teardown failed, the existing API may still be live: do not replace it.
      // Startup/auth errors are deliberately fail-closed rather than risking token churn.
      this.recovery.state = 'suspended';
      this.log.warn('Direct Ring recovery suspended after a failed session transition; check logs and enrollment.');
    } finally {
      this.recoveryRunning = false;
      if (!this.stopped) this.publishDiagnostics();
    }
  }
  loadReliability(dir) {
    try {
      const raw = JSON.parse(readPrivate(dir, 'reliability.json'));
      if (raw.version !== 1 || !Array.isArray(raw.cameras)) return;
      for (const entry of raw.cameras.slice(0,100)) {
        if (/^\d{1,30}$/.test(entry?.resourceId)) this.reliabilityArchive.set(entry.resourceId, safeTotals(entry.totals));
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') this.log.warn('Ring reliability archive unavailable; starting new counters.');
    }
  }
  saveReliability(dir, now = Date.now()) {
    if (!this.historyTargets.length || (!this.stopped && now - this.lastReliabilityWrite < 60000)) return;
    try {
      const current = new Map(this.reliabilityArchive);
      for (const target of this.historyTargets) current.set(target.resourceId, target.observer.checkpoint(now));
      const active = new Set(this.historyTargets.map(t => t.resourceId));
      const entries = [...current].sort((a,b) => Number(active.has(b[0])) - Number(active.has(a[0]))).slice(0,100);
      writePrivate(dir, 'reliability.json', JSON.stringify({ version: 1, updatedAt: new Date(now).toISOString(),
        cameras: entries.map(([resourceId, totals]) => ({ resourceId, totals })) }));
      this.lastReliabilityWrite = now;
      this.diagnostics.reliabilityCheckpointAt = new Date(now).toISOString();
    } catch {
      if (!this.reliabilityWriteFailed) this.log.warn('Ring reliability checkpoint failed; lighting remains available.');
      this.reliabilityWriteFailed = true;
    }
  }
  publishDiagnostics() {
    try {
      this.diagnostics.updatedAt = new Date().toISOString();
      if (this.effectiveSettings) this.diagnostics.effectiveSettings = this.effectiveSettings();
      for (const target of this.historyTargets) target.observer.recount();
      const dir = privateDir(this.storage);
      this.saveReliability(dir);
      writePrivate(dir, 'diagnostics.json', JSON.stringify(this.diagnostics));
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
  scheduleHistory(delay = 60000) {
    if (this.stopped || this.historySuspended || !this.historyTargets.length) return;
    const generation = this.generation;
    this.historyTimer = setTimeout(() => {
      if (this.stopped || generation !== this.generation) return;
      const task = this.pollHistory(generation);
      this.historyInFlight = task;
      task.catch(() => {
        if (!this.stopped && generation === this.generation) this.scheduleHistory(300000);
      }).finally(() => {
        if (this.historyInFlight === task) this.historyInFlight = null;
      });
    }, delay);
    this.historyTimer.unref?.();
  }
  async pollHistory(generation = this.generation) {
    if (this.stopped || generation !== this.generation || this.historySuspended || !this.historyTargets.length) return;
    const target = this.historyTargets[this.historyCursor++ % this.historyTargets.length];
    const stats = target.observer.stats;
    stats.requests++;
    target.observer.totals.requests++;
    let delay = Math.max(30000, Math.ceil(60000 / this.historyTargets.length));
    try {
      const result = await target.camera.getEvents({ limit: 10, kind: 'motion' });
      if (this.stopped || generation !== this.generation) return;
      target.observer.observeHistory(result?.events, target.resourceId);
      this.historyFailures = 0;
    } catch (error) {
      if (this.stopped || generation !== this.generation) return;
      stats.failures++;
      target.observer.totals.failures++;
      stats.state = historyFailure(error);
      this.historyFailures++;
      if (stats.state === 'auth-suspended') {
        this.historySuspended = true;
        this.diagnostics.historyState = 'auth-suspended';
      } else {
        delay = Math.min(1800000, Math.max(stats.state === 'rate-limited' ? 300000 : 60000, 60000 * 2 ** Math.min(this.historyFailures, 5)));
        this.diagnostics.historyState = 'backoff';
      }
      this.log.warn('Ring history reconciliation: ' + stats.state + '; push lighting remains unchanged.');
    }
    if (this.stopped || generation !== this.generation) return;
    if (stats.state === 'observing') this.diagnostics.historyState = 'observing';
    this.diagnostics.nextHistoryPollAt = this.historySuspended ? null : new Date(Date.now() + delay).toISOString();
    this.publishDiagnostics();
    this.scheduleHistory(delay);
  }
  async start() {
    this.publishDiagnostics();
    const dir = privateDir(this.storage);
    if (this.historyEnabled) this.loadReliability(dir);
    await this.connectSession();
    if (this.stopped) return;
    this.diagnosticTimer = setInterval(() => this.publishDiagnostics(), 5000);
    this.diagnosticTimer.unref?.();
    if (this.diagnostics.state === 'discovered') this.sessionHealthySince = Date.now();
    else this.scheduleRecovery('initial-subscription-failure');
  }
  async connectSession(previous = new Map()) {
    const generation = ++this.generation;
    const current = () => !this.stopped && generation === this.generation;
    const dir = privateDir(this.storage);
    const refreshToken = readPrivate(dir, 'token').trim();
    if (!validToken(refreshToken)) throw Error('Invalid enrolled Ring credential.');
    const { RingApi, PushNotificationAction } = await this.load(dir);
    if (!current()) return;
    if (!RingApi || !PushNotificationAction?.Motion) throw Error('Unsupported Ring client API.');
    this.api = new RingApi({ refreshToken, controlCenterDisplayName: 'MotionGuard for Hue', debug: false });
    // Subscribe before authenticating/discovering to capture the initial rotation.
    const sessionApi = this.api;
    this.subs.push(sessionApi.onRefreshTokenUpdated.subscribe(({ newRefreshToken }) => {
      if (this.stopped || this.api !== sessionApi) return;
      try {
        if (!validToken(newRefreshToken)) throw Error('Invalid token.');
        writePrivate(dir, 'token', newRefreshToken);
        this.diagnostics.lastTokenPersistedAt = new Date().toISOString();
      } catch {
        this.log.error('Ring token persistence failed; stopping direct provider. Re-enrollment may be required.');
        this.stop('token-persistence-failed');
      }
    }));
    const cameras = await this.api.getCameras();
    if (!current()) return;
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
      let observer = null;
      if (this.historyEnabled && this.historyCameraIds?.has(resourceId) && typeof camera.getEvents === 'function') {
        observer = previous.get(resourceId) || new HistoryObserver(Date.parse(this.diagnostics.startedAt), this.reliabilityArchive.get(resourceId));
        stats.history = observer.stats;
        this.historyTargets.push({ camera, resourceId, observer });
      }
      this.subs.push(camera.onNewNotification.subscribe({
        next: notification => {
          if (!current() || !this.recordNotification(stats, notification, PushNotificationAction)) return;
          if (observer) { try { observer.observePush(notification); } catch { /* Diagnostics must never block motion. */ } }
          this.log.info('Direct Ring motion received for "' + name + '".');
          Promise.resolve().then(() => current() ? this.onMotion(resourceId) : undefined).then(result => {
            if (!current()) return;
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
            if (!current()) return;
            stats.routeErrors++;
            this.log.error('Direct Ring event routing failed.');
          });
        },
        error: () => {
          if (!current()) return;
          stats.subscription = 'error';
          this.log.error('Direct Ring notification subscription failed for "' + name + '".');
          this.scheduleRecovery('subscription-error');
        },
        complete: () => {
          if (!current()) return;
          stats.subscription = 'completed';
          this.scheduleRecovery('subscription-completed');
        },
      }));
    }
    writePrivate(dir, 'inventory.json', JSON.stringify({ checkedAt: new Date().toISOString(), devices }));
    this.diagnostics.state = this.diagnostics.cameras.some(c => c.subscription !== 'attached') ? 'degraded' : 'discovered';
    this.diagnostics.historyState = this.historyEnabled ? (this.historyTargets.length ? 'baseline-pending' : 'no-eligible-cameras') : 'disabled';
    if (this.historyTargets.length) {
      this.diagnostics.nextHistoryPollAt = new Date(Date.now() + 30000).toISOString();
      this.scheduleHistory(30000);
    }
    this.publishDiagnostics();
    this.log.info('Direct Ring provider discovered ' + devices.length + ' camera(s); awaiting live motion events.');
  }
  stop(reason = 'stopped') {
    if (this.stopped) return;
    this.stopped = true;
    ++this.generation;
    clearTimeout(this.recoveryTimer);
    this.recoveryTimer = null;
    this.recovery.nextAttemptAt = null;
    this.recovery.state = 'stopped';
    clearInterval(this.diagnosticTimer);
    clearTimeout(this.historyTimer);
    this.diagnostics.nextHistoryPollAt = null;
    this.diagnostics.state = reason;
    this.publishDiagnostics();
    for (const sub of this.subs.splice(0)) { try { sub.unsubscribe(); } catch {} }
    this.disconnectOnce(this.api).catch(() => {});
  }
}
module.exports = { RingProvider, enroll, ringSetupStatus, readRingInventory, readRingDiagnostics, notificationCategory };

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
  }
  async start() {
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
      } catch {
        this.log.error('Ring token persistence failed; stopping direct provider. Re-enrollment may be required.');
        this.stop();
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
      this.subs.push(camera.onNewNotification.subscribe(notification => {
        if (this.stopped || notification?.android_config?.category !== PushNotificationAction.Motion) return;
        this.log.info('Direct Ring motion received for "' + name + '".');
        Promise.resolve().then(() => this.onMotion(resourceId)).catch(() => this.log.error('Direct Ring event routing failed.'));
      }));
    }
    writePrivate(dir, 'inventory.json', JSON.stringify({ checkedAt: new Date().toISOString(), devices }));
    this.log.info('Direct Ring provider discovered ' + devices.length + ' camera(s); awaiting live motion events.');
  }
  stop() {
    this.stopped = true;
    for (const sub of this.subs.splice(0)) { try { sub.unsubscribe(); } catch {} }
    try { this.api?.disconnect(); } catch {}
  }
}
module.exports = { RingProvider, enroll, readRingInventory };

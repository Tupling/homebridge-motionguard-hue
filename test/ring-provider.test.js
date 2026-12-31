'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { notificationCategory, RingProvider } = require('../lib/ring-provider');
const actions = { Motion: 'com.ring.pn.live-event.motion', Ding: 'com.ring.pn.live-event.ding' };
test('notification categories expose only bounded Ring identifiers', () => {
  const n = category => ({ android_config: { category } });
  assert.equal(notificationCategory(n(actions.Motion), actions), 'motion');
  assert.equal(notificationCategory(n(actions.Ding), actions), 'ding');
  assert.equal(notificationCategory(n('com.ring.pn.other'), actions), 'com.ring.pn.other');
  assert.equal(notificationCategory(n('private arbitrary data'), actions), 'other');
  assert.equal(notificationCategory({}, actions), 'missing');
});
test('camera diagnostic counters distinguish accepted and filtered events', () => {
  const provider = new RingProvider('/unused', () => {}, { info() {} });
  const camera = { name: 'test', received: 0, accepted: 0, filtered: 0 };
  assert.equal(provider.recordNotification(camera, { android_config: { category: actions.Motion } }, actions), true);
  assert.equal(provider.recordNotification(camera, { android_config: { category: actions.Ding } }, actions), false);
  assert.equal(camera.received, 2);
  assert.equal(camera.accepted, 1);
  assert.equal(camera.filtered, 1);
  assert.equal(camera.lastCategory, 'ding');
  assert.ok(camera.lastMotionAt);
});

 test('zone motion and restoration outcomes are counted independently', () => {
  const provider = new RingProvider('/unused', () => {}, { info() {} });
  provider.recordZoneOutcome('zone-a', 'motion', { status: 'daylight-blocked' });
  provider.recordZoneOutcome('zone-a', 'motion', { status: 'applied', succeeded: 2, failed: 0 });
  provider.recordZoneOutcome('zone-a', 'restore', { status: 'restored', succeeded: 2, skipped: 0 });
  const zone = provider.diagnostics.zones[0];
  assert.deepEqual(zone.motion, { 'daylight-blocked': 1, applied: 1 });
  assert.deepEqual(zone.restore, { restored: 1 });
  assert.equal(zone.lastMotion.status, 'applied');
  assert.equal(zone.lastRestore.status, 'restored');
});

test('confirmed subscription failure schedules only one bounded recovery', () => {
  const provider = new RingProvider('/unused', () => {}, { info() {}, warn() {} });
  provider.publishDiagnostics = () => {};
  provider.scheduleRecovery('subscription-error');
  const timer = provider.recoveryTimer;
  assert.ok(timer);
  provider.scheduleRecovery('subscription-completed');
  assert.equal(provider.recoveryTimer, timer);
  assert.equal(provider.recovery.state, 'backoff');
  provider.stop();
  assert.equal(provider.recoveryTimer, null);
  assert.equal(provider.recovery.state, 'stopped');
});
test('recovery limit is fail-closed', () => {
  const provider = new RingProvider('/unused', () => {}, { info() {}, warn() {} });
  provider.publishDiagnostics = () => {};
  provider.recovery.consecutiveAttempts = provider.recoveryDelays.length;
  provider.scheduleRecovery('subscription-error');
  assert.equal(provider.recovery.state, 'suspended');
  assert.equal(provider.recoveryTimer, null);
});
test('recovery waits for teardown and keeps lighting outcomes and observers', async () => {
  const provider = new RingProvider('/unused', () => {}, { info() {}, warn() {} });
  provider.publishDiagnostics = () => {};
  const observer = { checkpoint: () => ({ matched: 1 }) };
  provider.historyTargets = [{ resourceId: '123', observer }];
  provider.recordZoneOutcome('zone-a','motion',{status:'applied'});
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  provider.api = { disconnect: () => gate };
  let connected = false;
  provider.connectSession = async previous => {
    assert.equal(previous.get('123'), observer);
    assert.equal(provider.api, null);
    connected = true;
    provider.diagnostics.state = 'discovered';
  };
  const recovery = provider.recover();
  assert.equal(connected, false);
  release();
  await recovery;
  assert.equal(connected, true);
  assert.equal(provider.recovery.successes, 1);
  assert.equal(provider.diagnostics.zones[0].motion.applied, 1);
});
test('failed teardown never starts replacement session', async () => {
  const provider = new RingProvider('/unused', () => {}, { info() {}, warn() {} });
  provider.publishDiagnostics = () => {};
  provider.api = { disconnect: async () => { throw Error('failed'); } };
  let connected = false;
  provider.connectSession = async () => { connected = true; };
  await provider.recover();
  assert.equal(connected, false);
  assert.equal(provider.recovery.state, 'suspended');
});
test('shutdown during recovery prevents new connection', async () => {
  const provider = new RingProvider('/unused', () => {}, { info() {}, warn() {} });
  provider.publishDiagnostics = () => {};
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  provider.api = { disconnect: () => gate };
  let connected = false;
  provider.connectSession = async () => { connected = true; };
  const recovery = provider.recover();
  provider.stop();
  release();
  await recovery;
  assert.equal(connected, false);
});

test('enrollment is private, status is redacted, and existing tokens cannot be overwritten', () => {
  const fs = require('node:fs');
  const os = require('node:os');
  const path = require('node:path');
  const { enroll, ringSetupStatus } = require('../lib/ring-provider');
  const storage = fs.mkdtempSync(path.join(os.tmpdir(), 'motionguard-'));
  try {
    const token = 'test-credential-not-a-real-token';
    assert.equal(ringSetupStatus(storage).credential, 'missing');
    enroll(storage, token);
    const status = ringSetupStatus(storage);
    assert.equal(status.credential, 'enrolled');
    assert.ok(['missing', 'installed'].includes(status.client));
    assert.equal(status.expectedVersion, '15.0.1');
    assert.equal(JSON.stringify(status).includes(token), false);
    assert.throws(() => enroll(storage, 'different-test-credential'));
    const file = path.join(storage, 'motionguard-ring', 'token');
    assert.equal(fs.readFileSync(file, 'utf8'), token);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  } finally { fs.rmSync(storage, { recursive: true, force: true }); }
});

test('private storage cannot supply a Ring client dependency', () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const { ringSetupStatus } = require('../lib/ring-provider');
  const storage = fs.mkdtempSync(path.join(os.tmpdir(), 'motionguard-client-'));
  try {
    const before = ringSetupStatus(storage);
    const fake = path.join(storage, 'motionguard-ring', 'node_modules', 'ring-client-api');
    fs.mkdirSync(fake, { recursive: true });
    fs.writeFileSync(path.join(fake, 'package.json'), JSON.stringify({ name: 'ring-client-api', version: '99.0.0' }));
    const after = ringSetupStatus(storage);
    assert.equal(after.client, before.client);
    assert.equal(after.installedVersion, before.installedVersion);
  } finally { fs.rmSync(storage, { recursive: true, force: true }); }
});


test('hung history request suspends recovery without opening another session', async () => {
  const p = new RingProvider('/unused', () => {}, { info() {}, warn() {} });
  p.publishDiagnostics = () => {};
  p.transitionTimeoutMs = 15;
  p.historyInFlight = new Promise(() => {});
  let connected = false;
  p.connectSession = async () => { connected = true; };
  await p.recover();
  assert.equal(p.recovery.state, 'suspended');
  assert.equal(p.recovery.failures, 1);
  assert.equal(connected, false);
});
test('hung disconnect suspends recovery and shutdown does not duplicate disconnect', async () => {
  const p = new RingProvider('/unused', () => {}, { info() {}, warn() {} });
  p.publishDiagnostics = () => {};
  p.transitionTimeoutMs = 15;
  let disconnects = 0, connected = false;
  p.api = { disconnect: () => { disconnects++; return new Promise(() => {}); } };
  p.connectSession = async () => { connected = true; };
  await p.recover();
  assert.equal(p.recovery.state, 'suspended');
  p.stop();
  await Promise.resolve();
  assert.equal(disconnects, 1);
  assert.equal(connected, false);
});
test('terminal subscription failure after history auth rejection is visibly degraded', () => {
  const p = new RingProvider('/unused', () => {}, { info() {}, warn() {} });
  p.publishDiagnostics = () => {};
  p.historySuspended = true;
  p.scheduleRecovery('subscription-error');
  assert.equal(p.recovery.state, 'suspended');
  assert.equal(p.diagnostics.state, 'degraded');
  assert.equal(p.recoveryTimer, null);
});
test('invalid rotated token leaves original private token intact and stops provider', async () => {
  const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
  const { enroll } = require('../lib/ring-provider');
  const storage = fs.mkdtempSync(path.join(os.tmpdir(), 'motionguard-rotation-'));
  const original = 'synthetic-original-token-for-test';
  let rotate;
  class Api {
    onRefreshTokenUpdated = { subscribe(fn) { rotate = fn; return { unsubscribe() {} }; } };
    async getCameras() { return []; }
    async disconnect() {}
  }
  const p = new RingProvider(storage, () => {}, { info() {}, warn() {}, error() {} }, async () => ({ RingApi: Api, PushNotificationAction: actions }));
  try {
    enroll(storage, original);
    await p.start();
    rotate({ newRefreshToken: 'bad token' });
    assert.equal(p.stopped, true);
    assert.equal(fs.readFileSync(path.join(storage,'motionguard-ring','token'),'utf8'), original);
    assert.equal(p.diagnostics.state, 'token-persistence-failed');
  } finally { p.stop(); fs.rmSync(storage,{recursive:true,force:true}); }
});
test('history rate limit backs off and auth rejection suspends polling without stopping lighting', async () => {
  const { HistoryObserver } = require('../lib/ring-history');
  const p = new RingProvider('/unused', () => {}, { info() {}, warn() {} });
  p.publishDiagnostics = () => {};
  let code = 429, delay;
  p.scheduleHistory = ms => { delay = ms; };
  p.historyTargets = [{ resourceId: '123', observer: new HistoryObserver(), camera: { async getEvents() { throw { statusCode: code }; } } }];
  await p.pollHistory();
  assert.equal(p.diagnostics.historyState, 'backoff');
  assert.ok(delay >= 300000);
  code = 401;
  await p.pollHistory();
  assert.equal(p.historySuspended,true);
  assert.equal(p.diagnostics.historyState,'auth-suspended');
  assert.equal(p.diagnostics.nextHistoryPollAt,null);
  assert.equal(p.stopped,false);
});

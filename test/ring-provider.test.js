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

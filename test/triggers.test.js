'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeTriggers, routeTrigger, createMomentaryPulse, SourceEventRouter, hueMotionIds } = require('../lib/triggers');
const zones = [{ id: 'garage' }, { id: 'front' }];
test('legacy configurations have no source triggers', () => {
  assert.deepEqual(normalizeTriggers(undefined, zones), []);
});
test('one source routes to multiple zones without duplicate dispatch', async () => {
  const [trigger] = normalizeTriggers([{ id: 'camera', name: 'Garage', zoneIds: ['garage', 'front', 'garage'] }], zones);
  const calls = [];
  await routeTrigger(trigger, async id => { calls.push(id); });
  assert.deepEqual(calls, ['garage', 'front']);
});
test('disabled source does not dispatch', async () => {
  const [trigger] = normalizeTriggers([{ id: 'camera', enabled: false, zoneIds: ['garage'] }], zones);
  assert.deepEqual(await routeTrigger(trigger, () => assert.fail('dispatched')), []);
});
test('unknown zones, duplicate IDs and unsupported providers fail validation', () => {
  for (const raw of [[{ id: 'camera', zoneIds: ['missing'] }], [{ id: 'camera' }, { id: 'camera' }], [{ id: 'camera', provider: 'unsupported' }]]) {
    assert.throws(() => normalizeTriggers(raw, zones));
  }
});
test('a failed target does not block subsequent targets', async () => {
  const [trigger] = normalizeTriggers([{ id: 'camera', zoneIds: ['garage', 'front'] }], zones);
  const results = await routeTrigger(trigger, async id => { if (id === 'garage') throw new Error('offline'); });
  assert.deepEqual(results.map(r => r.dispatched), [false, true]);
});

test('momentary pulse suppresses duplicate ON writes and permits later activation', async () => {
  const timers = [];
  const pulse = createMomentaryPulse({ schedule: fn => timers.push(fn) });
  let calls = 0, resets = 0;
  let finish;
  const first = pulse.write(true, () => { calls++; return new Promise(resolve => { finish = resolve; }); }, () => resets++);
  assert.equal(pulse.active, true);
  assert.equal(await pulse.write(true, () => calls++, () => resets++), false);
  assert.equal(await pulse.write(false, () => calls++, () => resets++), false);
  finish();
  assert.equal(await first, true);
  assert.equal(await pulse.write(true, () => calls++, () => resets++), false);
  assert.equal(calls, 1);
  timers.shift()();
  assert.equal(pulse.active, false);
  assert.equal(resets, 1);
  assert.equal(await pulse.write(true, () => calls++, () => resets++), true);
  assert.equal(calls, 2);
});
test('independent pulses do not block each other; failures reset', async () => {
  const timers = [];
  const a = createMomentaryPulse({ schedule: fn => timers.push(fn) });
  const b = createMomentaryPulse({ schedule: fn => timers.push(fn) });
  await assert.rejects(a.write(true, async () => { throw Error('offline'); }, () => {}));
  assert.equal(a.active, true);
  assert.equal(await b.write(true, async () => {}, () => {}), true);
  timers.forEach(fn => fn());
  assert.equal(a.active, false);
  assert.equal(b.active, false);
});

test('direct Hue events route only matching sources; duplicate delivery is suppressed', async () => {
  const id = '12345678-1234-1234-1234-123456789abc';
  const triggers = normalizeTriggers([
    { id: 'hue1', provider: 'hue', device: { resourceId: id }, zoneIds: ['front'] },
    { id: 'home1', provider: 'homekit', zoneIds: ['garage'] }
  ], zones);
  let now = 1000;
  const calls = [];
  const router = new SourceEventRouter(triggers, async (zone, source) => calls.push([zone, source.id]), { now: () => now });
  await router.receiveHueMotion(id);
  await router.receiveHueMotion(id);
  await router.receive('hue1', 'homekit');
  await router.receive('home1', 'homekit');
  now += 800;
  await router.receiveHueMotion(id);
  assert.deepEqual(calls, [['front', 'hue1'], ['garage', 'home1'], ['front', 'hue1']]);
});
test('Hue parser accepts positive motion updates only, deduplicating resources within a frame', () => {
  const motion = { type: 'motion', id: 'a', motion: { motion: true, motion_valid: true } };
  assert.deepEqual(hueMotionIds([
    { type: 'add', data: [motion] },
    { type: 'update', data: [motion, motion, { ...motion, id: 'b', motion: { motion: false } },
      { ...motion, id: 'c', motion: { motion: true, motion_valid: false } }] },
    { type: 'delete', data: [motion] }
  ]), ['a']);
  assert.throws(() => normalizeTriggers([{ id: 'bad', provider: 'hue' }], zones));
});

test('Ring events route only to matching numeric camera identities', async () => {
  const triggers = normalizeTriggers([
    { id: 'r1', provider: 'ring', device: { resourceId: '123' }, zoneIds: ['front'] },
    { id: 'r2', provider: 'ring', device: { resourceId: '456' }, zoneIds: ['garage'] },
    { id: 'hk', zoneIds: ['garage'] }
  ], zones);
  const calls = [];
  const router = new SourceEventRouter(triggers, async id => calls.push(id));
  await router.receiveRingMotion('123');
  await router.receiveRingMotion('123');
  await router.receiveRingMotion('unknown');
  assert.deepEqual(calls, ['front']);
  assert.throws(() => normalizeTriggers([{ id: 'bad', provider: 'ring' }], zones));
});

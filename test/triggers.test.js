'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalizeTriggers, routeTrigger, createMomentaryPulse } = require('../lib/triggers');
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
  for (const raw of [[{ id: 'camera', zoneIds: ['missing'] }], [{ id: 'camera' }, { id: 'camera' }], [{ id: 'camera', provider: 'ring' }]]) {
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

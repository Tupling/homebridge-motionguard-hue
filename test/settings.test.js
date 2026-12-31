'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { resolveGlobal, resolveZone, reconcileZone } = require('../lib/settings');
test('compact ignores stale global and zone controls', () => {
  const defaults = { nightOnly: false, brightness: 100, protectManualChanges: true };
  assert.equal(resolveGlobal(defaults, {}, { nightOnly: true }, 'compact').nightOnly, false);
  assert.equal(resolveGlobal(defaults, { nightOnly: true }, {}, 'compact').nightOnly, true);
  assert.deepEqual(resolveZone({ enabled: true, nightOnly: false, pausedUntil: 0 }, { enabled: false, nightOnly: true, pausedUntil: 123 }, 'compact'), { enabled: true, nightOnly: false, pausedUntil: 0 });
});
test('minimal retains exposed pause and enabled controls but not hidden night control', () => {
  assert.deepEqual(resolveZone({ enabled: true, nightOnly: false, pausedUntil: 0 }, { enabled: false, nightOnly: true, pausedUntil: 123 }, 'minimal'), { enabled: false, nightOnly: false, pausedUntil: 123 });
});
test('standard retains runtime override until configuration changes', () => {
  const old = JSON.stringify({ enabled: true, nightOnly: null, globalNightOnly: true, globalExplicit: true, profile: 'standard' });
  const next = JSON.stringify({ enabled: true, nightOnly: null, globalNightOnly: false, globalExplicit: true, profile: 'standard' });
  const defaults = { enabled: true, nightOnly: false, pausedUntil: 0 };
  assert.equal(reconcileZone(defaults, { nightOnly: true }, next, next, 'standard').nightOnly, true);
  assert.equal(reconcileZone(defaults, { nightOnly: true }, old, next, 'standard').nightOnly, false);
});
test('compact explicit zone night setting overrides global default', () => {
  assert.equal(resolveZone({ enabled: true, nightOnly: true, pausedUntil: 0 }, { nightOnly: false }, 'compact').nightOnly, true);
});

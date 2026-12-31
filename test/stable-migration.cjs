'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const path = require('node:path');
const crypto = require('node:crypto');
const { EventEmitter } = require('node:events');

const stable = process.env.MOTIONGUARD_STABLE_DIR;
assert.ok(stable, 'Set MOTIONGUARD_STABLE_DIR to an isolated installation of v0.8.3');
const candidate = path.resolve(__dirname, '..');
assert.equal(require(path.join(stable, 'package.json')).version, '0.8.3');

class Characteristic {
  onGet(fn) { this.get = fn; return this; }
  onSet(fn) { this.set = fn; return this; }
}
class Service {
  constructor(type, displayName, subtype) {
    this.type = type; this.displayName = displayName; this.subtype = subtype;
    this.characteristics = new Map();
  }
  getCharacteristic(type) {
    if (!this.characteristics.has(type)) this.characteristics.set(type, new Characteristic());
    return this.characteristics.get(type);
  }
  setCharacteristic() { return this; }
  updateCharacteristic() { return this; }
  addOptionalCharacteristic() { return this; }
  setPrimaryService() { return this; }
}
class Accessory {
  constructor(displayName, UUID) {
    this.displayName = displayName; this.UUID = UUID; this.context = {};
    this.services = [new Service('AccessoryInformation', 'Information')];
  }
  getService(type) { return this.services.find(s => s.type === type); }
  getServiceById(type, subtype) { return this.services.find(s => s.type === type && s.subtype === subtype); }
  addService(type, name, subtype) {
    const service = new Service(type, name, subtype); this.services.push(service); return service;
  }
  removeService(service) { this.services = this.services.filter(s => s !== service); }
}
function copyCache(accessories) {
  return accessories.map(old => {
    const a = new Accessory(old.displayName, old.UUID);
    a.context = structuredClone(old.context);
    a.services = old.services.map(s => new Service(s.type, s.displayName, s.subtype));
    return a;
  });
}
function serviceKeys(a) { return a.services.map(s => JSON.stringify([s.type, s.subtype])).sort(); }
const log = { info() {}, warn() {}, error(message) { throw Error(message); }, debug() {} };
function platform(dir, config, cache = []) {
  const api = new EventEmitter();
  const registered = [], removed = [];
  api.hap = {
    Service: { Switch: 'Switch', MotionSensor: 'MotionSensor', AccessoryInformation: 'AccessoryInformation' },
    Characteristic: new Proxy({}, { get: (_, key) => key }),
    // A deterministic mock, not an assertion about HAP's actual UUID algorithm.
    uuid: { generate: seed => crypto.createHash('sha256').update(seed).digest('hex') },
  };
  api.platformAccessory = Accessory;
  api.registerPlatform = (plugin, name, ctor) => {
    assert.equal(plugin, 'homebridge-hue-motion-restore');
    assert.equal(name, 'HueMotionRestore'); api.Platform = ctor;
  };
  api.registerPlatformAccessories = (_, __, list) => registered.push(...list);
  api.unregisterPlatformAccessories = (_, __, list) => removed.push(...list);
  api.updatePlatformAccessories = () => {};
  // No Ring credentials or storage path: accidental provider activation fails.
  require(path.join(dir, 'index.js'))(api);
  const p = new api.Platform(log, config, api);
  cache.forEach(a => p.configureAccessory(a));
  p.logHueZoneInventory = async () => {};
  return { p, api, registered, removed };
}
async function start(t, dir, config, cache = []) {
  const Hue = require(path.join(dir, 'lib/hue-client.js')).HueClient;
  t.mock.method(Hue.prototype, 'startEventStream', () => {});
  t.mock.method(Hue.prototype, 'stopEventStream', () => {});
  const h = platform(dir, config, cache);
  t.after(() => { h.api.emit('shutdown'); h.p.hue?.agent?.destroy(); });
  await h.p.discoverAndConfigure();
  assert.ok(h.p.hue, 'Hue client initialized');
  assert.equal(h.p.ringProvider, undefined, 'Ring must not be required by existing users');
  return h;
}
const credentials = {
  bridgeHost: '192.168.10.2', hueApplicationKey: 'synthetic-test-key',
  certificateFingerprint: 'ab'.repeat(32), bridgeId: '001788FFFE123456',
};
const multi = {
  zoneManagerVersion: 1,
  zones: [
    { id: 'garage', name: 'Garage', lights: ['light-a', 'light-b'], primary: true, legacyTrigger: true, brightness: 73 },
    { id: 'porch', name: 'Porch', lights: ['light-c'], delaySeconds: 120, lightSettings: { 'light-c': { brightness: 48 } } },
  ],
};
for (const profile of ['minimal', 'standard', 'advanced']) {
  for (const [label, zoneConfig] of [['legacy single zone', { lights: ['light-a'] }], ['multi-zone', multi]]) {
    test('v0.8.3 upgrade: ' + profile + ' / ' + label, async t => {
      const config = { ...credentials, ...structuredClone(zoneConfig), homekitProfile: profile };
      // Minimal exposes no global brightness/delay switches: test explicit configuration.
      if (profile === 'minimal') Object.assign(config, { brightness: 67, delaySeconds: 120 });
      const original = structuredClone(config);
      const old = await start(t, stable, config);
      const zone = old.p.zones[0];
      old.p.persistSettings({ brightness: 67, delaySeconds: 120, securityMode: 'normal' });
      old.p.persistZoneControls(zone.id, { enabled: false, nightOnly: true });
      const previousSettings = structuredClone(old.p.settings);
      const previousControls = old.p.zones.map(z => structuredClone(old.p.zoneControls(z)));
      const cache = copyCache([...old.p.cachedAccessories.values()]);
      const before = new Map(cache.map(a => [a.UUID, serviceKeys(a)]));
      const next = await start(t, candidate, config, cache);
      assert.deepEqual(config, original, 'configuration and Hue credentials unchanged');
      for (const k of ['host', 'applicationKey', 'certificateFingerprint', 'bridgeId']) {
        assert.equal(next.p.hue[k], old.p.hue[k], 'Hue client field: ' + k);
      }
      const expectedZones = old.p.zones.map(z => z.legacy ? z : { ...z, colorMode: 'white' });
      assert.deepEqual(next.p.zones, expectedZones, 'legacy zones gain only the white color default');
      for (const z of next.p.zones) assert.equal(next.p.zoneEffectiveSettings(z).colorMode, 'white');
      assert.equal(next.p.primaryZoneId, old.p.primaryZoneId);
      assert.equal(next.registered.length, 0, 'no replacement accessories');
      assert.equal(next.removed.length, 0, 'no retired accessories');
      assert.deepEqual(next.p.settings, previousSettings);
      for (const [i, z] of next.p.zones.entries()) {
        const expected = previousControls[i];
        // Minimal does not expose night-only; beta intentionally uses config/default.
        if (profile === 'minimal') expected.nightOnly = next.p.defaultZoneControls(z).nightOnly;
        assert.deepEqual(next.p.zoneControls(z), expected);
        const a = next.p.zoneAccessories.get(z.id);
        assert.deepEqual(serviceKeys(a), before.get(a.UUID), 'existing service identities');
        assert.equal(a, cache.find(c => c.UUID === a.UUID), 'reuse cached accessory');
      }
      const calls = [];
      next.p.handleZoneMotionPulse = async id => calls.push(id);
      const a = next.p.zoneAccessories.get(zone.id);
      const trigger = a.getServiceById('Switch', 'zone-trigger') || a.getService('Switch');
      await trigger.getCharacteristic('On').set(true);
      assert.deepEqual(calls, [zone.id], 'legacy switch still routes to the same zone');
    });
  }
}
test('v0.8.3 active override survives upgrade and re-arms restoration', async t => {
  const config = { ...credentials, ...structuredClone(multi), homekitProfile: 'standard' };
  const old = await start(t, stable, config);
  const now = Date.now();
  const active = {
    snapshot: [['light-a', { state: { on: true, bri: 42, xy: [0.2, 0.7] } }]],
    expectedStates: [['light-a', { on: true, bri: 100, ct: 200 }]],
    overrideStartedAt: now, restoreAt: now + 120000, hardStopAt: now + 600000,
  };
  old.p.settingsAccessory.context.activeOverrides = { garage: active };
  const next = await start(t, candidate, config, copyCache([...old.p.cachedAccessories.values()]));
  const restored = next.p.zoneRuntimes.get('garage');
  assert.ok(restored?.timer, 'restoration timer re-armed');
  assert.deepEqual([...restored.snapshot], active.snapshot);
  assert.deepEqual([...restored.expectedStates], active.expectedStates);
  assert.equal(restored.restoreAt, active.restoreAt);
  assert.equal(restored.hardStopAt, active.hardStopAt);
});
test('minimal upgrade gives explicit configuration precedence over hidden cached controls', async t => {
  const config = { ...credentials, lights: ['light-a'], homekitProfile: 'minimal',
    brightness: 73, delaySeconds: 120, nightOnly: false };
  const old = await start(t, stable, config);
  old.p.persistSettings({ brightness: 44, delaySeconds: 60, nightOnly: true });
  old.p.persistZoneControls('default', { nightOnly: true });
  assert.equal(old.p.settings.brightness, 44);
  assert.equal(old.p.settings.delaySeconds, 60);
  const next = await start(t, candidate, config, copyCache([...old.p.cachedAccessories.values()]));
  assert.equal(next.p.settings.brightness, 73);
  assert.equal(next.p.settings.delaySeconds, 120);
  assert.equal(next.p.zoneControls('default').nightOnly, false);
});
test('minimal upgrade without explicit settings uses documented defaults for hidden controls', async t => {
  const config = { ...credentials, lights: ['light-a'], homekitProfile: 'minimal' };
  const old = await start(t, stable, config);
  old.p.persistSettings({ brightness: 67, delaySeconds: 120 });
  assert.equal(old.p.settings.brightness, 67);
  assert.equal(old.p.settings.delaySeconds, 120);
  const next = await start(t, candidate, config, copyCache([...old.p.cachedAccessories.values()]));
  assert.equal(next.p.settings.brightness, 100);
  assert.equal(next.p.settings.delaySeconds, 90);
});
test('fresh configuration initializes controllers without Ring', async t => {
  const h = await start(t, candidate, { ...credentials, ...structuredClone(multi) });
  assert.equal(h.registered.length, 2);
  assert.equal(h.removed.length, 0);
  assert.equal(h.p.zoneAccessories.size, 2);
  assert.equal(h.p.homekitProfile(), 'standard');
});

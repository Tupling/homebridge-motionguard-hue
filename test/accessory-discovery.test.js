'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { extractSources } = require('../lib/accessory-discovery');
const fixture = { plugin: 'homebridge-ring', platform: 'Ring', context: { secret: 'never expose' }, accessory: { UUID: 'camera-uuid', displayName: 'Garage Camera', services: [{ UUID: '00000085-0000-1000-8000-0026BB765291', displayName: 'Motion', subtype: 'motion' }, { UUID: '00000049-0000-1000-8000-0026BB765291' }] } };
test('select motion services and expose only public metadata', () => {
  const [source, extra] = extractSources([fixture], 'cachedAccessories');
  assert.equal(extra, undefined);
  assert.equal(source.event, 'motion');
  assert.equal(source.name, 'Garage Camera');
  assert.equal(source.plugin, 'homebridge-ring');
  assert.ok(!JSON.stringify(source).includes('never expose'));
});
test('identity survives renaming but separates bridge and service', () => {
  const a = extractSources([fixture], 'cachedAccessories')[0];
  const renamed = structuredClone(fixture);
  renamed.accessory.displayName = 'New name';
  assert.equal(extractSources([renamed], 'cachedAccessories')[0].id, a.id);
  assert.notEqual(extractSources([fixture], 'cachedAccessories.AABBCCDDEEFF')[0].id, a.id);
});
test('exclude own plugin and malformed cache entries', () => {
  assert.deepEqual(extractSources([null, {}, { ...fixture, plugin: 'homebridge-hue-motion-restore' }], 'cachedAccessories'), []);
});

'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { HueClient } = require('../lib/hue-client');
const config = { host:'192.168.10.2', applicationKey:'synthetic-key', certificateFingerprint:'ab'.repeat(32), bridgeId:'001788FFFE123456' };
test('reject public and hostname Hue targets before sending credentials', () => {
  for (const host of ['8.8.8.8','example.com','::ffff:8.8.8.8']) assert.throws(() => new HueClient({...config,host}));
  assert.throws(() => new HueClient({...config,certificateFingerprint:'invalid'}));
});
test('oversized Hue event frames are discarded and connection is reset', () => {
  const h = new HueClient(config);
  let destroyed = 0;
  h.eventRequest = { destroy() { destroyed++; } };
  try {
    h.consumeEventStreamChunk('x'.repeat(1024*1024+1));
    assert.equal(h.eventBuffer,'');
    assert.equal(destroyed,1);
  } finally { h.eventRequest=null; h.stopEventStream(); }
});

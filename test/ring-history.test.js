'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { HistoryObserver, eventId, historyFailure } = require('../lib/ring-history');
const base = 1700000000000;
const event = (id, at = base + 1000) => ({ kind: 'motion', ding_id_str: id, doorbot_id: 123, created_at: new Date(at).toISOString() });
const push = id => ({ data: { event: { ding: { id } } } });
test('matches exact IDs without numeric precision loss', () => {
  const o = new HistoryObserver(base);
  o.observePush(push('9007199254740993123'), base + 2000);
  o.observeHistory([event('9007199254740993123')], '123', base + 3000);
  assert.equal(o.stats.matched, 1);
  assert.equal(eventId(9007199254740992), null);
});
test('baseline ignores old events; unmatched events remain pending for grace period', () => {
  const o = new HistoryObserver(base);
  o.observeHistory([event('1', base - 1), event('2')], '123', base + 3000);
  assert.equal(o.stats.preStartIgnored, 1);
  assert.equal(o.stats.pending, 1);
  o.recount(base + 123000);
  assert.equal(o.stats.potentialMissed, 1);
  o.observePush(push('2'), base + 124000);
  assert.equal(o.stats.potentialMissed, 0);
  assert.equal(o.stats.matched, 1);
  o.recount(base + 1900000);
  assert.equal(o.stats.matched, 0);
});
test('duplicate history does not increase unique observations', () => {
  const o = new HistoryObserver(base);
  o.observeHistory([event('1')], '123', base + 2000);
  o.observeHistory([event('1')], '123', base + 3000);
  assert.equal(o.stats.historyObserved, 1);
});
test('history errors classify auth and rate limit without exposing payloads', () => {
  assert.equal(historyFailure({ response: { statusCode: 429 } }), 'rate-limited');
  assert.equal(historyFailure({ status: 401 }), 'auth-suspended');
  assert.equal(historyFailure(new Error('network')), 'request-failed');
});

test('matched totals survive window expiry and restart without double counting', () => {
  const o = new HistoryObserver(base);
  o.observePush(push('1'), base + 2000);
  o.observeHistory([event('1')], '123', base + 3000);
  assert.equal(o.checkpoint(base + 3000).matched, 1);
  assert.equal(o.checkpoint(base + 4000).matched, 1);
  o.recount(base + 1900000);
  assert.equal(o.stats.matched, 0);
  assert.equal(o.stats.cumulative.matched, 1);
  const restarted = new HistoryObserver(base + 1900000, o.checkpoint(base + 1900000));
  restarted.observeHistory([event('1')], '123', base + 1901000);
  assert.equal(restarted.stats.cumulative.matched, 1);
  assert.equal(restarted.stats.cumulative.ageCount, 1);
});
test('late matches correct provisional misses and latency is sampled once', () => {
  const o = new HistoryObserver(base);
  o.observeHistory([event('1')], '123', base + 51000);
  o.recount(base + 172000);
  assert.equal(o.stats.cumulative.potentialMissed, 1);
  o.observePush(push('1'), base + 173000);
  assert.equal(o.stats.cumulative.potentialMissed, 0);
  assert.equal(o.stats.cumulative.matched, 1);
  assert.equal(o.stats.cumulative.ageAverageMs, 50000);
  assert.equal(o.stats.cumulative.p95UpperMs, 60000);
});
test('pending checkpoint is unresolved, not a confirmed missing push', () => {
  const o = new HistoryObserver(base);
  o.observeHistory([event('1')], '123', base + 3000);
  const t = o.checkpoint(base + 3000);
  assert.equal(t.unresolved, 1);
  assert.equal(t.potentialMissed, 0);
});

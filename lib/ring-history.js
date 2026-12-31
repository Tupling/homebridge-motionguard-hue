'use strict';
// Passive observation only. No dependency on the lighting router.
const WINDOW_MS = 30 * 60 * 1000;
const GRACE_MS = 120 * 1000;
const MAX_IDS = 2048;
function eventId(value) {
  // Never convert unsafe numeric IDs into strings: Ring IDs can exceed 2^53.
  if (typeof value === 'number' && !Number.isSafeInteger(value)) return null;
  return (typeof value === 'string' || typeof value === 'number') && /^\d{1,40}$/.test(String(value)) ? String(value) : null;
}
function pushId(notification) {
  return eventId(notification?.data?.event?.ding?.id);
}
const AGE_BOUNDS = [1000,5000,10000,30000,60000,120000,300000,1800000];
function emptyTotals() {
  return { matched: 0, potentialMissed: 0, unresolved: 0, requests: 0, failures: 0,
    ageCount: 0, ageSumMs: 0, ageMinMs: null, ageMaxMs: null, ageBuckets: AGE_BOUNDS.map(() => 0) };
}
function safeTotals(value) {
  const result = emptyTotals();
  for (const key of Object.keys(result)) {
    if (key === 'ageBuckets') continue;
    if (Number.isSafeInteger(value?.[key]) && value[key] >= 0) result[key] = value[key];
  }
  if (Array.isArray(value?.ageBuckets) && value.ageBuckets.length === AGE_BOUNDS.length &&
      value.ageBuckets.every(v => Number.isSafeInteger(v) && v >= 0)) result.ageBuckets = value.ageBuckets.slice();
  return result;
}
function ageSample(t, age) {
  t.ageCount++;
  t.ageSumMs += age;
  t.ageMinMs = t.ageMinMs === null ? age : Math.min(t.ageMinMs, age);
  t.ageMaxMs = t.ageMaxMs === null ? age : Math.max(t.ageMaxMs, age);
  const i = AGE_BOUNDS.findIndex(bound => age <= bound);
  t.ageBuckets[i < 0 ? AGE_BOUNDS.length - 1 : i]++;
}
function summarize(t) {
  let cumulative = 0, p95UpperMs = null;
  if (t.ageCount) for (let i = 0; i < AGE_BOUNDS.length; i++) {
    cumulative += t.ageBuckets[i];
    if (cumulative >= Math.ceil(t.ageCount * 0.95)) { p95UpperMs = i === AGE_BOUNDS.length - 1 ? Math.max(AGE_BOUNDS[i], t.ageMaxMs) : AGE_BOUNDS[i]; break; }
  }
  return { ...t, ageBuckets: t.ageBuckets.slice(), ageAverageMs: t.ageCount ? Math.round(t.ageSumMs / t.ageCount) : null, p95UpperMs };
}
class HistoryObserver {
  constructor(startedAt = Date.now(), prior = null) {
    this.startedAt = startedAt;
    this.pushes = new Map();
    this.history = new Map();
    this.totals = safeTotals(prior);
    this.stats = { state: 'baseline-pending', requests: 0, failures: 0,
      pushIdentified: 0, pushUnidentified: 0, repeatedPushIds: 0,
      historyObserved: 0, matched: 0, potentialMissed: 0, pending: 0,
      preStartIgnored: 0, invalidIgnored: 0, capacityEvictions: 0,
      fullPages: 0, lastSuccessAt: null, latestFirstSeenLagMs: null };
  }
  finalize(event, now, capacity = false) {
    if (event.matched) this.totals.matched++;
    else if (!capacity && now - event.firstSeenAt >= GRACE_MS) this.totals.potentialMissed++;
    else this.totals.unresolved++;
  }
  prune(now) {
    // Latch matches before pruning either map. Matched IDs cannot regress
    // when the push and history records have different timestamps.
    for (const [id, event] of this.history) {
      if (this.pushes.has(id)) event.matched = true;
      if (event.at < now - WINDOW_MS) { this.finalize(event, now); this.history.delete(id); }
    }
    while (this.history.size > MAX_IDS) {
      const id = this.history.keys().next().value;
      this.finalize(this.history.get(id), now, true);
      this.history.delete(id); this.stats.capacityEvictions++;
    }
    for (const [id, value] of this.pushes) if (value.at < now - WINDOW_MS) this.pushes.delete(id);
    while (this.pushes.size > MAX_IDS) { this.pushes.delete(this.pushes.keys().next().value); this.stats.capacityEvictions++; }
  }
  // Persist aggregate counts only, never event identities or payloads.
  // Active observations are checkpointed as provisional outcomes.
  checkpoint(now = Date.now()) {
    this.recount(now);
    const t = safeTotals(this.totals);
    t.matched += this.stats.matched;
    t.potentialMissed += this.stats.potentialMissed;
    t.unresolved += this.stats.pending;
    return t;
  }
  observePush(notification, now = Date.now()) {
    const id = pushId(notification);
    if (!id) { this.stats.pushUnidentified++; return; }
    this.stats.pushIdentified++;
    if (this.pushes.has(id)) this.stats.repeatedPushIds++;
    this.pushes.set(id, { at: now });
    this.recount(now);
  }
  observeHistory(events, cameraId, now = Date.now()) {
    if (!Array.isArray(events)) throw Error('Invalid history response');
    if (events.length >= 10) this.stats.fullPages++;
    for (const event of events.slice(0,10)) {
      if (event?.kind !== 'motion') continue;
      const id = eventId(event.ding_id_str);
      const at = typeof event.created_at === 'string' ? Date.parse(event.created_at) : NaN;
      if (!id || String(event.doorbot_id) !== String(cameraId) || !Number.isFinite(at) || at > now + 5000) {
        this.stats.invalidIgnored++; continue;
      }
      if (at < this.startedAt || at < now - WINDOW_MS) { this.stats.preStartIgnored++; continue; }
      if (this.history.has(id)) continue;
      this.history.set(id, { at, firstSeenAt: now, matched: this.pushes.has(id) });
      this.stats.historyObserved++;
      this.stats.latestFirstSeenLagMs = Math.max(0, now - at);
      ageSample(this.totals, this.stats.latestFirstSeenLagMs);
    }
    this.stats.state = 'observing';
    this.stats.lastSuccessAt = new Date(now).toISOString();
    this.recount(now);
  }
  recount(now = Date.now()) {
    this.prune(now);
    let matched = 0, potentialMissed = 0, pending = 0;
    for (const [id, event] of this.history) {
      if (event.matched) matched++;
      else if (now - event.firstSeenAt >= GRACE_MS) potentialMissed++;
      else pending++;
    }
    const total = safeTotals(this.totals);
    total.matched += matched; total.potentialMissed += potentialMissed; total.unresolved += pending;
    Object.assign(this.stats, { matched, potentialMissed, pending, windowHistory: this.history.size, cumulative: summarize(total) });
  }
}
function historyFailure(error) {
  const code = Number(error?.statusCode ?? error?.response?.statusCode ?? error?.response?.status ?? error?.status);
  return code === 401 || code === 403 ? 'auth-suspended' : code === 429 ? 'rate-limited' : 'request-failed';
}
module.exports = { HistoryObserver, eventId, pushId, historyFailure, safeTotals };

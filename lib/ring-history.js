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
class HistoryObserver {
  constructor(startedAt = Date.now()) {
    this.startedAt = startedAt;
    this.pushes = new Map();
    this.history = new Map();
    this.stats = { state: 'baseline-pending', requests: 0, failures: 0,
      pushIdentified: 0, pushUnidentified: 0, repeatedPushIds: 0,
      historyObserved: 0, matched: 0, potentialMissed: 0, pending: 0,
      preStartIgnored: 0, invalidIgnored: 0, capacityEvictions: 0,
      fullPages: 0, lastSuccessAt: null, latestFirstSeenLagMs: null };
  }
  prune(now) {
    for (const map of [this.pushes, this.history]) {
      for (const [id, value] of map) if (value.at < now - WINDOW_MS) map.delete(id);
      while (map.size > MAX_IDS) { map.delete(map.keys().next().value); this.stats.capacityEvictions++; }
    }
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
      this.history.set(id, { at, firstSeenAt: now });
      this.stats.historyObserved++;
      this.stats.latestFirstSeenLagMs = Math.max(0, now - at);
    }
    this.stats.state = 'observing';
    this.stats.lastSuccessAt = new Date(now).toISOString();
    this.recount(now);
  }
  recount(now = Date.now()) {
    this.prune(now);
    let matched = 0, potentialMissed = 0, pending = 0;
    for (const [id, event] of this.history) {
      if (this.pushes.has(id)) matched++;
      else if (now - event.firstSeenAt >= GRACE_MS) potentialMissed++;
      else pending++;
    }
    Object.assign(this.stats, { matched, potentialMissed, pending, windowHistory: this.history.size });
  }
}
function historyFailure(error) {
  const code = Number(error?.statusCode ?? error?.response?.statusCode ?? error?.response?.status ?? error?.status);
  return code === 401 || code === 403 ? 'auth-suspended' : code === 429 ? 'rate-limited' : 'request-failed';
}
module.exports = { HistoryObserver, eventId, pushId, historyFailure };

'use strict';

// Source identities are independent of zone identities and display names.
function normalizeTriggers(raw, zones) {
  if (!Array.isArray(raw)) return [];
  const known = new Set(zones.map(zone => zone.id));
  const seen = new Set();
  return raw.map(item => {
    if (!item || typeof item.id !== 'string' || !/^[a-zA-Z0-9_-]{1,64}$/.test(item.id) || seen.has(item.id)) {
      throw new Error('Trigger IDs must be unique and contain only letters, numbers, hyphens or underscores.');
    }
    seen.add(item.id);
    const provider = item.provider || 'homekit';
    if (!['homekit', 'hue', 'ring'].includes(provider)) throw new Error('Unsupported trigger provider.');
    const resourceId = provider !== 'homekit' ? String(item.device?.resourceId || '') : '';
    if (provider === 'hue' && !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(resourceId)) {
      throw new Error('Hue source requires a valid motion resource UUID.');
    }
    if (provider === 'ring' && !/^\d{1,24}$/.test(resourceId)) throw Error('Ring source requires a numeric camera ID.');
    const zoneIds = [...new Set(Array.isArray(item.zoneIds) ? item.zoneIds : [])];
    if (zoneIds.some(id => !known.has(id))) throw new Error('Trigger ' + item.id + ' references an unknown zone.');
    return { id: item.id, name: String(item.name || item.id).trim() || item.id,
      enabled: item.enabled !== false, provider, resourceId, zoneIds };
  });
}

async function routeTrigger(trigger, activate) {
  if (!trigger.enabled) return [];
  const results = [];
  // Sequential fan-out preserves the existing overlap protection.
  for (const zoneId of trigger.zoneIds) {
    try {
      const outcome = await activate(zoneId);
      results.push({ zoneId, dispatched: true, ...(outcome === undefined ? {} : { outcome }) });
    } catch (error) {
      results.push({ zoneId, dispatched: false, error });
    }
  }
  return results;
}

// Each switch owns its pulse state; repeated ON writes during the pulse are ignored.
function createMomentaryPulse({ resetMs = 600, schedule = setTimeout } = {}) {
  let active = false;
  return {
    get active() { return active; },
    async write(value, dispatch, reset) {
      if (!value || active) return false;
      active = true;
      try {
        await dispatch();
        return true;
      } finally {
        const timer = schedule(() => {
          active = false;
          reset();
        }, resetMs);
        timer?.unref?.();
      }
    },
  };
}

// Provider-neutral dispatcher. Delivery is recorded separately from light activation.
class SourceEventRouter {
  constructor(triggers, activate, { now = Date.now, dedupMs = 750, onEvent = () => {} } = {}) {
    this.triggers = new Map(triggers.map(t => [t.id, t]));
    this.activate = activate;
    this.now = now;
    this.dedupMs = dedupMs;
    this.onEvent = onEvent;
    this.last = new Map();
    this.inFlight = new Set();
  }

  async receive(id, provider) {
    const trigger = this.triggers.get(id);
    if (!trigger || trigger.provider !== provider || !trigger.enabled) return [];
    const now = this.now();
    const last = this.last.get(id);
    if (this.inFlight.has(id) || (last !== undefined && now - last < this.dedupMs)) return [];
    this.last.set(id, now);
    this.inFlight.add(id);
    try {
      this.onEvent(trigger, now);
      return await routeTrigger(trigger, zoneId => this.activate(zoneId, trigger));
    } finally {
      this.inFlight.delete(id);
    }
  }

  async receiveRingMotion(resourceId) {
    const matching = [...this.triggers.values()].filter(t => t.provider === 'ring' && t.resourceId === resourceId);
    return Promise.all(matching.map(t => this.receive(t.id, 'ring')));
  }

  async receiveHueMotion(resourceId) {
    const matching = [...this.triggers.values()].filter(t => t.provider === 'hue' && t.resourceId === resourceId);
    return Promise.all(matching.map(t => this.receive(t.id, 'hue')));
  }
}

// Only valid positive motion updates are eligible, never initial/add/delete events.
function hueMotionIds(payload) {
  const ids = new Set();
  for (const envelope of Array.isArray(payload) ? payload : [payload]) {
    if (envelope?.type !== 'update') continue;
    for (const update of Array.isArray(envelope.data) ? envelope.data : []) {
      if (update?.type === 'motion' && typeof update.id === 'string' &&
          update.motion?.motion === true && update.motion?.motion_valid !== false &&
          update.enabled !== false) ids.add(update.id);
    }
  }
  return [...ids];
}

module.exports = { normalizeTriggers, routeTrigger, createMomentaryPulse, SourceEventRouter, hueMotionIds };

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
    if (item.provider !== undefined && item.provider !== 'homekit') throw new Error('Unsupported trigger provider.');
    const zoneIds = [...new Set(Array.isArray(item.zoneIds) ? item.zoneIds : [])];
    if (zoneIds.some(id => !known.has(id))) throw new Error('Trigger ' + item.id + ' references an unknown zone.');
    return { id: item.id, name: String(item.name || item.id).trim() || item.id,
      enabled: item.enabled !== false, provider: 'homekit', zoneIds };
  });
}

async function routeTrigger(trigger, activate) {
  if (!trigger.enabled) return [];
  const results = [];
  // Sequential fan-out preserves the existing overlap protection.
  for (const zoneId of trigger.zoneIds) {
    try {
      await activate(zoneId);
      results.push({ zoneId, dispatched: true });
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

module.exports = { normalizeTriggers, routeTrigger, createMomentaryPulse };

'use strict';
// Configuration owns controls that are not exposed in the selected profile.
function resolveGlobal(defaults, configured, cached, profile) {
  const result = { ...defaults, ...cached };
  for (const key of ['brightness', 'colorTemperature', 'delaySeconds', 'nightOnly', 'securityMode']) {
    if (profile === 'compact' || profile === 'minimal' || configured[key] !== undefined) result[key] = configured[key] ?? defaults[key];
  }
  if (profile === 'compact' || profile === 'minimal' || (profile !== 'advanced' && configured.protectManualChanges !== undefined)) result.protectManualChanges = configured.protectManualChanges ?? defaults.protectManualChanges;
  return result;
}
function resolveZone(defaults, cached, profile) {
  const result = { ...defaults, ...cached };
  if (profile === 'compact') {
    result.enabled = defaults.enabled;
    result.pausedUntil = 0;
  }
  if (profile === 'compact' || profile === 'minimal') result.nightOnly = defaults.nightOnly;
  return result;
}
// Standard/advanced HomeKit night controls remain mutable until the configuration
// changes. A changed global default or explicit zone override resets that control.
function reconcileZone(defaults, cached, previous, signature, profile) {
  const result = { ...cached };
  if (previous !== signature) {
    const next = JSON.parse(signature);
    let old = null;
    try { old = JSON.parse(previous); } catch {}
    if (old && old.enabled !== next.enabled) result.enabled = defaults.enabled;
    if (!old && next.enabled === false) result.enabled = false;
    if (old || next.nightOnly !== null || next.globalExplicit) result.nightOnly = defaults.nightOnly;
  }
  return resolveZone(defaults, result, profile);
}
module.exports = { resolveGlobal, resolveZone, reconcileZone };

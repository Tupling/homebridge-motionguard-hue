'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const { createHash } = require('node:crypto');
const types = { '85': 'motion', '121': 'doorbell', '80': 'contact', '86': 'occupancy' };
function extractSources(items, cacheName) {
  if (!Array.isArray(items)) return [];
  const out = [];
  for (const item of items) {
    const a = item?.accessory || item;
    if (!a || typeof a.UUID !== 'string' || !Array.isArray(a.services)) continue;
    if ([item.plugin, a.plugin].includes('homebridge-hue-motion-restore') || [item.platform, a.platform].includes('HueMotionRestore')) continue;
    for (const service of a.services) {
      const uuid = String(service?.UUID || service?.uuid || '').toUpperCase();
      const match = /^00000([0-9A-F]{3})-0000-1000-8000-0026BB765291$/.exec(uuid);
      const event = match && types[match[1].replace(/^0+/, '')];
      if (!event) continue;
      const id = createHash('sha256').update(JSON.stringify([cacheName,a.UUID,uuid,service.subtype || ''])).digest('hex');
      out.push({ id, name: String(a.displayName || service.displayName || 'Unnamed accessory').slice(0,160),
        serviceName: String(service.displayName || '').slice(0,160), event,
        plugin: String(item.plugin || a.plugin || item.platform || a.platform || 'Unknown plugin').slice(0,160),
        bridge: cacheName === 'cachedAccessories' ? 'Main bridge' : 'Child bridge ' + cacheName.slice(-12) });
    }
  }
  return out;
}
async function discoverSources(storagePath) {
  if (!storagePath || !path.isAbsolute(storagePath)) throw new Error('Homebridge storage path unavailable.');
  const dir = path.join(storagePath, 'accessories');
  const entries = await fs.readdir(dir, { withFileTypes: true });
  const devices = new Map();
  let skipped = 0;
  for (const entry of entries.filter(e => e.isFile() && /^cachedAccessories(?:\.[0-9A-Fa-f]{12})?$/.test(e.name))) {
    let handle;
    try {
      handle = await fs.open(path.join(dir, entry.name), require('node:fs').constants.O_RDONLY | require('node:fs').constants.O_NOFOLLOW);
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > 32 * 1024 * 1024) { skipped++; continue; }
      const items = JSON.parse(await handle.readFile('utf8'));
      if (!Array.isArray(items)) { skipped++; continue; }
      for (const source of extractSources(items, entry.name)) devices.set(source.id, source);
    } catch { skipped++; } finally { await handle?.close(); }
  }
  return { devices: [...devices.values()].sort((a,b) => a.name.localeCompare(b.name)), skipped, mode: 'cached' };
}
module.exports = { extractSources, discoverSources };

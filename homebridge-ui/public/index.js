'use strict';

(() => {
  let config = null;
  let syncTimer = null;
  let initialized = false;
  let latestRing = null;
  let latestSetup = null;
  const openSources = new Set();
  let discoveredSources = [];
  let discoveredLights = [];
  let discoveredFixtures = [];
  let bridgeHealth = {
    state: 'unknown',
    checkedAt: null,
    lightCount: null,
    message: '',
  };

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  function confirmInline(button, message, action) {
    const existing = (button.closest('.hmr-zone') || button.parentElement).querySelector('.hmr-confirm');
    if (existing) { existing.remove(); return; }
    const box = document.createElement('div');
    box.className = 'hmr-confirm alert alert-warning mt-2';
    const text = document.createElement('div');
    text.textContent = message;
    const yes = document.createElement('button');
    yes.type = 'button'; yes.className = 'btn btn-danger btn-sm me-2 mt-2'; yes.textContent = 'Confirm deletion';
    const no = document.createElement('button');
    no.type = 'button'; no.className = 'btn btn-secondary btn-sm mt-2'; no.textContent = 'Cancel';
    yes.addEventListener('click', () => { box.remove(); action(); });
    no.addEventListener('click', () => box.remove());
    box.append(text, yes, no);
    const header = button.closest('.hmr-zone-head');
    if (header) header.insertAdjacentElement('afterend', box);
    else button.parentElement.appendChild(box);
    window.homebridge?.fixScrollHeight?.();
  }

  function clone(value) {
    return JSON.parse(JSON.stringify(value));
  }

  function makeZoneId() {
    if (globalThis.crypto?.randomUUID) {
      return `zone-${globalThis.crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
    }
    const random = Math.random().toString(36).slice(2, 10);
    return `zone-${Date.now().toString(36)}-${random}`;
  }

  function legacyDerivedZoneId(value, index = 0) {
    const cleaned = String(value || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48);
    return cleaned || `zone-${index + 1}`;
  }

  function normalizeLocalConfig(raw) {
    const next = clone(raw || {});
    next.platform = next.platform || 'HueMotionRestore';
    next.name = next.name || 'MotionGuard for Hue';
    if (next.brightness !== undefined) next.brightness = Number(next.brightness);
    if (next.colorTemperature !== undefined) next.colorTemperature = Number(next.colorTemperature);
    if (next.delaySeconds !== undefined) next.delaySeconds = Number(next.delaySeconds);
    if (next.nightOnly !== undefined) next.nightOnly = Boolean(next.nightOnly);
    if (next.protectManualChanges !== undefined) next.protectManualChanges = Boolean(next.protectManualChanges);
    if (next.securityMode !== undefined && !['normal', 'night', 'away', 'party'].includes(next.securityMode)) delete next.securityMode;
    if (next.homekitProfile !== undefined && !['compact', 'minimal', 'standard', 'advanced'].includes(next.homekitProfile)) delete next.homekitProfile;
    if (next.pauseDurationMinutes !== undefined) next.pauseDurationMinutes = Number(next.pauseDurationMinutes);
    next.maxOverrideSeconds = Number(next.maxOverrideSeconds || 600);
    delete next.directRingEnabled;
    delete next.directRingDebug;
    delete next.ringRefreshToken;
    next.ringProviderEnabled = next.ringProviderEnabled === true;
    next.ringHistoryReconciliation = next.ringHistoryReconciliation === true;
    next.performanceLogging = next.performanceLogging !== false;
    next.debug = Boolean(next.debug);

    if (Array.isArray(next.zones)) {
      const upgradingFromV03 = Number(next.zoneManagerVersion || 0) < 1;
      if (upgradingFromV03 && next.zones.length) {
        let legacyIndex = next.zones.findIndex((zone) => zone?.primary);
        if (legacyIndex < 0) legacyIndex = 0;
        next.zones = next.zones.map((zone, index) => ({
          ...zone,
          legacyTrigger: index === legacyIndex,
        }));
      }
      next.zoneManagerVersion = 2;
      next.zones = next.zones.map((zone, index) => {
        const name = String(zone?.name || `Zone ${index + 1}`);
        return {
          id: String(zone?.id || (upgradingFromV03 ? legacyDerivedZoneId(name, index) : makeZoneId())),
          name,
          enabled: zone?.enabled !== false,
          primary: Boolean(zone?.primary),
          legacyTrigger: Boolean(zone?.legacyTrigger),
          lights: Array.isArray(zone?.lights) ? zone.lights.map(String) : [],
          lightSettings: zone?.lightSettings && typeof zone.lightSettings === 'object' && !Array.isArray(zone.lightSettings) ? clone(zone.lightSettings) : {},
          // Unconfigured existing zones retain their original bright-white behavior.
          colorMode: zone?.colorMode === 'preserve' ? 'preserve' : 'white',
          ...(zone?.brightness !== undefined ? { brightness: Number(zone.brightness) } : {}),
          ...(zone?.colorTemperature !== undefined ? { colorTemperature: Number(zone.colorTemperature) } : {}),
          ...(zone?.delaySeconds !== undefined ? { delaySeconds: Number(zone.delaySeconds) } : {}),
          ...(typeof zone?.nightOnly === 'boolean' ? { nightOnly: zone.nightOnly } : {}),
          ...(zone?.maxOverrideSeconds !== undefined ? { maxOverrideSeconds: Number(zone.maxOverrideSeconds) } : {}),
        };
      });
      ensureSinglePrimary(next.zones);
    }
    return next;
  }

  function ensureSinglePrimary(zones, preferredIndex = null) {
    if (!zones?.length) return;
    let primaryIndex = preferredIndex;
    if (primaryIndex === null || primaryIndex < 0 || primaryIndex >= zones.length) {
      primaryIndex = zones.findIndex((zone) => zone.primary);
      if (primaryIndex < 0) primaryIndex = 0;
    }
    zones.forEach((zone, index) => { zone.primary = index === primaryIndex; });
  }

  let configRevision = 0;
  let persistedRevision = 0;
  let savingConfig = false;
  let credentialReview = false;
  const credentialKeys = new Set(['bridgeHost', 'bridgeId', 'certificateFingerprint', 'hueApplicationKey']);
  const openZones = new Set();

  function setSyncStatus(message) {
    const status = $('#configSyncStatus');
    if (status) status.textContent = message;
  }

  function scheduleSync(immediate = false) {
    renderOverview();
    renderRingConnection();
    updateSourceSummaries();
    updateZoneSummaries();
    configRevision++;
    window.homebridge.disableSaveButton?.();
    clearTimeout(syncTimer);
    if (credentialReview) {
      setSyncStatus('Bridge connection changes pending. Review and click Save now / Retry.');
      return;
    }
    setSyncStatus('Unsaved changes · saving automatically…');
    syncTimer = setTimeout(() => saveMotionGuardConfig(false), immediate ? 0 : 750);
  }

  async function saveMotionGuardConfig(explicit = false) {
    if (!config || savingConfig || (credentialReview && !explicit)) return;
    clearTimeout(syncTimer);
    savingConfig = true;
    if (explicit) credentialReview = false;
    const button = $('#saveMotionGuardConfig');
    button.disabled = true;
    window.homebridge.disableSaveButton?.();
    setSyncStatus('Saving changes…');
    let failed = false;
    try {
      do {
        const revision = configRevision;
        const snapshot = clone(config);
        // Materialize the displayed defaults when the Homebridge UI owns settings.
        if (['compact', 'minimal'].includes(snapshot.homekitProfile)) {
          for (const [key, value] of Object.entries({ brightness: 100, colorTemperature: 200, delaySeconds: 90,
            nightOnly: false, protectManualChanges: true, securityMode: 'normal', pauseDurationMinutes: 60 })) {
            if (snapshot[key] === undefined) snapshot[key] = value;
          }
        }
        await window.homebridge.updatePluginConfig([snapshot]);
        if (credentialReview || revision !== configRevision) {
          if (credentialReview) break;
          continue;
        }
        await window.homebridge.savePluginConfig();
        persistedRevision = revision;
      } while (!credentialReview && persistedRevision !== configRevision);
      if (credentialReview) setSyncStatus('Bridge connection changes pending. Review and click Save now / Retry.');
      else setSyncStatus('All changes saved · restart child bridge to apply.');
    } catch (error) {
      failed = true;
      setSyncStatus('Save failed · click Save now / Retry before closing.');
      window.homebridge.toast.error(error.message || String(error), 'Could not save configuration');
    } finally {
      savingConfig = false;
      button.disabled = false;
      if (!failed && !credentialReview && persistedRevision !== configRevision) {
        clearTimeout(syncTimer);
        syncTimer = setTimeout(() => saveMotionGuardConfig(false), 750);
      }
    }
  }

  function selectTab(name) {
    $$('.hmr-panel').forEach(panel => { panel.hidden = panel.dataset.panel !== name; });
    $$('[data-tab]').forEach(button => {
      const active = button.dataset.tab === name;
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    window.homebridge.fixScrollHeight?.();
    if (config && ['overview','sources','diagnostics'].includes(name)) {
      renderOverview();
      refreshRingSetup();
      refreshRingDiagnostics();
    }
  }

  function setBasicFields() {
    $$('.config-field').forEach((field) => {
      const key = field.dataset.key;
      const value = config[key];
      if (field.type === 'checkbox' || field.dataset.boolean === 'true') {
        field.checked = value === undefined
          ? field.dataset.defaultBoolean === 'true'
          : Boolean(value);
      } else {
        field.value = value ?? field.dataset.defaultValue ?? '';
      }
    });
  }

  function readBasicField(field) {
    if (!config || !initialized) return;
    const key = field.dataset.key;
    if (credentialKeys.has(key)) credentialReview = true;
    if (field.type === 'checkbox' || field.dataset.boolean === 'true') {
      config[key] = field.checked;
    } else if (field.dataset.number === 'true') {
      if (field.value === '') delete config[key];
      else config[key] = Number(field.value);
    } else {
      config[key] = field.value;
    }
    scheduleSync();
  }

  function renderLegacyBanner() {
    const hasLegacyLights = Array.isArray(config.lights) && config.lights.filter(Boolean).length > 0;
    const hasZones = Array.isArray(config.zones) && config.zones.length > 0;
    $('#legacyBanner').classList.toggle('d-none', !hasLegacyLights || hasZones);
  }

  function convertLegacyToManaged(name) {
    const legacyLights = Array.isArray(config.lights)
      ? config.lights.filter((item) => String(item).trim())
      : [];
    if (!legacyLights.length) return false;

    config.zoneManagerVersion = 2;
    config.zones = [{
      id: makeZoneId(),
      name: String(name || 'Current Zone').trim() || 'Current Zone',
      enabled: true,
      primary: true,
      legacyTrigger: true,
      lights: legacyLights,
      lightSettings: {},
      colorMode: 'white',
    }];
    config.lights = [];
    return true;
  }

  function newZone() {
    return {
      id: makeZoneId(),
      name: `Zone ${(config.zones?.length || 0) + 1}`,
      enabled: false,
      primary: !(config.zones?.length),
      legacyTrigger: false,
      lights: [],
      lightSettings: {},
      // New zones preserve their Hue color; existing zones remain bright white.
      colorMode: 'preserve',
    };
  }

  function zoneNumberInput(label, key, value, min, max, step = 1, placeholder = 'Inherit global') {
    const wrapper = document.createElement('div');
    wrapper.innerHTML = `
      <label class="form-label small">${label}</label>
      <input class="form-control form-control-sm" type="number" min="${min}" max="${max}" step="${step}" placeholder="${placeholder}">
    `;
    const input = $('input', wrapper);
    input.value = value ?? '';
    input.addEventListener('input', () => {
      if (input.value === '') delete wrapper.zone[key];
      else wrapper.zone[key] = Number(input.value);
      scheduleSync();
    });
    return wrapper;
  }

  function zoneOptionalBoolean(label, key, zone) {
    const wrapper = document.createElement('div');
    wrapper.innerHTML = `
      <label class="form-label small">${label}</label>
      <select class="form-select form-select-sm">
        <option value="inherit">Inherit global</option>
        <option value="true">Yes</option>
        <option value="false">No</option>
      </select>
    `;
    const select = $('select', wrapper);
    select.value = typeof zone[key] === 'boolean' ? String(zone[key]) : 'inherit';
    select.addEventListener('change', () => {
      if (select.value === 'inherit') delete zone[key];
      else zone[key] = select.value === 'true';
      scheduleSync();
    });
    return wrapper;
  }

  function bridgePayload() {
    return {
      bridgeHost: String(config.bridgeHost || '').trim(),
      bridgeId: String(config.bridgeId || '').trim(),
      certificateFingerprint: String(config.certificateFingerprint || '').trim(),
      hueApplicationKey: String(config.hueApplicationKey || config.hueUsername || '').trim(),
    };
  }

  function bridgeCredentialsReady() {
    const payload = bridgePayload();
    return Boolean(payload.bridgeHost && payload.bridgeId && payload.certificateFingerprint && payload.hueApplicationKey);
  }

  function formatCheckedAt(value) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleString();
  }

  function renderBridgeHealth() {
    renderOverview();
    const dot = $('#healthDot');
    const title = $('#healthTitle');
    const badge = $('#healthBadge');
    const detail = $('#healthDetail');
    dot.dataset.state = bridgeHealth.state;

    if (bridgeHealth.state === 'online') {
      title.textContent = 'Hue Bridge online';
      badge.className = 'badge text-bg-success';
      badge.textContent = `${bridgeHealth.fixtureCount ?? discoveredFixtures.length ?? 0} fixture(s) · ${bridgeHealth.lightCount ?? discoveredLights.length} service(s)`;
      const multi = Number(bridgeHealth.multiServiceFixtureCount || 0);
      detail.textContent = `Pinned TLS and Hue API v2 authentication succeeded${multi ? ` · ${multi} multi-zone fixture(s) detected` : ''}${bridgeHealth.checkedAt ? ` · checked ${formatCheckedAt(bridgeHealth.checkedAt)}` : ''}.`;
      return;
    }

    if (bridgeHealth.state === 'offline') {
      title.textContent = 'Hue Bridge unavailable';
      badge.className = 'badge text-bg-danger';
      badge.textContent = 'Check failed';
      detail.textContent = `${bridgeHealth.message || 'The bridge could not be reached or verified.'}${discoveredLights.length ? ' The previous discovery list is being retained until a successful refresh.' : ''}`;
      return;
    }

    title.textContent = 'Bridge status unknown';
    badge.className = 'badge text-bg-secondary';
    badge.textContent = 'Not checked';
    detail.textContent = bridgeCredentialsReady()
      ? 'Press Discover / Refresh Lights to verify the bridge and load available Hue lights.'
      : 'Complete the private IP, Bridge ID, pinned TLS fingerprint, and Hue Application Key first.';
  }

  async function discoverHueLights({ quiet = false } = {}) {
    if (!bridgeCredentialsReady()) {
      bridgeHealth = { state: 'unknown', checkedAt: null, lightCount: null, message: '' };
      renderBridgeHealth();
      if (!quiet) window.homebridge.toast.warning('Complete the secure Hue Bridge fields before discovery.', 'MotionGuard for Hue');
      return false;
    }

    const button = $('#discoverLights');
    const original = button.textContent;
    button.disabled = true;
    button.textContent = 'Discovering…';
    try {
      const result = await window.homebridge.request('/discover-lights', bridgePayload());
      discoveredLights = Array.isArray(result?.lights) ? result.lights : [];
      discoveredFixtures = Array.isArray(result?.fixtures) && result.fixtures.length
        ? result.fixtures
        : discoveredLights.map((light) => ({ id: light.ownerId || light.id, name: light.name || light.id, product: {}, multiService: false, lightServiceCount: 1, lightServices: [light] }));
      bridgeHealth = {
        state: 'online',
        checkedAt: result?.checkedAt || new Date().toISOString(),
        lightCount: Number(result?.lightCount ?? discoveredLights.length),
        fixtureCount: Number(result?.fixtureCount ?? discoveredFixtures.length),
        multiServiceFixtureCount: Number(result?.multiServiceFixtureCount ?? discoveredFixtures.filter((fixture) => fixture.multiService).length),
        message: '',
      };
      renderBridgeHealth();
      renderZones();
      if (!quiet) {
        const multi = discoveredFixtures.filter((fixture) => fixture.multiService).length;
        window.homebridge.toast.success(`Discovered ${discoveredFixtures.length} Hue fixture(s), ${discoveredLights.length} controllable light service(s)${multi ? `, including ${multi} multi-zone fixture(s)` : ''}.`, 'MotionGuard for Hue');
      }
      return true;
    } catch (error) {
      bridgeHealth = {
        state: 'offline',
        checkedAt: new Date().toISOString(),
        lightCount: null,
        message: error?.message || String(error),
      };
      renderBridgeHealth();
      renderZones();
      if (!quiet) window.homebridge.toast.error(bridgeHealth.message, 'Hue discovery failed');
      return false;
    } finally {
      button.disabled = false;
      button.textContent = original;
    }
  }

  function normalizeId(value) {
    return String(value || '').trim();
  }

  function lightMatchesEntry(light, raw) {
    const entry = normalizeId(raw);
    if (!entry) return false;
    if (entry === light.id) return true;
    if (light.id_v1 && entry === light.id_v1) return true;
    if (light.id_v1 && light.id_v1.startsWith('/lights/') && entry === light.id_v1.slice('/lights/'.length)) return true;
    return String(light.name || '').toLowerCase() === entry.toLowerCase();
  }

  function zoneHasLight(zone, light) {
    return (zone.lights || []).some((entry) => lightMatchesEntry(light, entry));
  }

  function dedupeEntries(entries) {
    const seen = new Set();
    return entries.filter((item) => {
      const value = normalizeId(item);
      if (!value || seen.has(value)) return false;
      seen.add(value);
      return true;
    });
  }

  function setZoneLightSelected(zone, light, selected) {
    const current = Array.isArray(zone.lights) ? zone.lights : [];
    const others = current.filter((entry) => !lightMatchesEntry(light, entry));
    if (selected) others.push(light.id);
    else removeServiceSettings(zone, light.id);
    zone.lights = dedupeEntries(others);
  }

  function ensureLightSettings(zone) {
    if (!zone.lightSettings || typeof zone.lightSettings !== 'object' || Array.isArray(zone.lightSettings)) {
      zone.lightSettings = {};
    }
    return zone.lightSettings;
  }

  function serviceSettings(zone, lightId) {
    const settings = ensureLightSettings(zone);
    const value = settings[lightId];
    return value && typeof value === 'object' ? value : {};
  }

  function setServiceSetting(zone, lightId, key, rawValue) {
    const settings = ensureLightSettings(zone);
    const current = { ...(settings[lightId] || {}) };
    if (rawValue === '' || rawValue === null || rawValue === undefined || !Number.isFinite(Number(rawValue))) {
      delete current[key];
    } else {
      current[key] = Number(rawValue);
    }
    if (Object.keys(current).length) settings[lightId] = current;
    else delete settings[lightId];
    scheduleSync();
  }

  function removeServiceSettings(zone, lightId) {
    const settings = ensureLightSettings(zone);
    if (Object.prototype.hasOwnProperty.call(settings, lightId)) delete settings[lightId];
  }

  function unresolvedEntries(zone) {
    if (!discoveredLights.length) return Array.isArray(zone.lights) ? zone.lights : [];
    return (zone.lights || []).filter((entry) => !discoveredLights.some((light) => lightMatchesEntry(light, entry)));
  }

  function renderManualEntries(zone, container, entries) {
    container.innerHTML = '';
    if (!entries.length) {
      const empty = document.createElement('div');
      empty.className = 'small text-muted mb-2';
      empty.textContent = 'No manual or unresolved light identifiers.';
      container.appendChild(empty);
    }

    entries.forEach((entry) => {
      const row = document.createElement('div');
      row.className = 'hmr-light-row';
      row.innerHTML = `
        <input class="form-control form-control-sm" type="text" placeholder="Exact Hue light name or ID">
        <button class="btn btn-outline-danger btn-sm" type="button" aria-label="Remove light">Remove</button>
      `;
      const input = $('input', row);
      input.value = entry;
      input.addEventListener('input', () => {
        const index = zone.lights.indexOf(entry);
        if (index >= 0) zone.lights[index] = input.value;
        entry = input.value;
        scheduleSync();
      });
      $('button', row).addEventListener('click', () => {
        const index = zone.lights.indexOf(entry);
        if (index >= 0) zone.lights.splice(index, 1);
        renderZones();
        scheduleSync();
      });
      container.appendChild(row);
    });
  }

  function featureLabels(light) {
    const labels = [];
    if (light.features?.color) labels.push('Color');
    if (light.features?.colorTemperature) labels.push('White');
    if (light.features?.dimming) labels.push('Dimmable');
    return labels;
  }

  function renderServiceOverride(zone, light, root) {
    const settings = serviceSettings(zone, light.id);
    const details = document.createElement('details');
    details.className = 'hmr-service-override mt-2';
    details.open = false;
    details.innerHTML = `
      <summary class="small fw-semibold">Individual motion override</summary>
      <div class="small text-muted mt-1 mb-2">Leave blank to inherit the zone setting. This lets each light service of a multi-zone fixture use a different motion state.</div>
      <div class="row g-2">
        <div class="col-sm-6">
          <label class="form-label small mb-1">Brightness (%)</label>
          <input class="form-control form-control-sm service-brightness" type="number" min="1" max="100" step="1" placeholder="Inherit zone">
        </div>
        <div class="col-sm-6">
          <label class="form-label small mb-1">White Temperature (mirek)</label>
          <input class="form-control form-control-sm service-temperature" type="number" min="153" max="500" step="1" placeholder="Inherit zone">
        </div>
      </div>
    `;
    const brightness = $('.service-brightness', details);
    const temperature = $('.service-temperature', details);
    brightness.value = settings.brightness ?? '';
    temperature.value = settings.colorTemperature ?? '';
    brightness.addEventListener('input', () => setServiceSetting(zone, light.id, 'brightness', brightness.value));
    temperature.addEventListener('input', () => setServiceSetting(zone, light.id, 'colorTemperature', temperature.value));
    root.appendChild(details);
  }

  function renderFixture(zone, fixture) {
    const card = document.createElement('div');
    card.className = 'hmr-fixture';
    const services = Array.isArray(fixture.lightServices) ? fixture.lightServices : [];
    const selectedCount = services.filter((light) => zoneHasLight(zone, light)).length;
    const productName = fixture.product?.productName || fixture.archetype || '';
    const modelId = fixture.product?.modelId || '';
    const multi = services.length > 1;

    card.innerHTML = `
      <div class="hmr-fixture-head d-flex flex-wrap justify-content-between align-items-start gap-2">
        <div>
          <div class="d-flex flex-wrap align-items-center gap-2">
            <strong class="fixture-name"></strong>
            <span class="badge ${multi ? 'text-bg-info' : 'text-bg-secondary'}">${multi ? `${services.length}-zone fixture` : 'Single-zone fixture'}</span>
          </div>
          <div class="small text-muted fixture-product"></div>
        </div>
        ${multi ? '<div class="form-check"><input class="form-check-input select-fixture" type="checkbox"><label class="form-check-label small">Entire fixture</label></div>' : ''}
      </div>
      <div class="hmr-fixture-services"></div>
      <details class="hmr-device-inspector mt-2">
        <summary class="small fw-semibold">Device inspector</summary>
        <div class="small text-muted mt-2 inspector-content"></div>
      </details>
    `;
    $('.fixture-name', card).textContent = fixture.name || 'Hue fixture';
    $('.fixture-product', card).textContent = [productName, modelId].filter(Boolean).join(' · ') || 'Hue device';

    if (multi) {
      const entire = $('.select-fixture', card);
      entire.checked = selectedCount === services.length && services.length > 0;
      entire.indeterminate = selectedCount > 0 && selectedCount < services.length;
      entire.addEventListener('change', () => {
        services.forEach((light) => setZoneLightSelected(zone, light, entire.checked));
        openZones.delete(zone.id);
        scheduleSync(true);
        renderZones();
      });
    }

    const serviceHost = $('.hmr-fixture-services', card);
    services.forEach((light, index) => {
      const selected = zoneHasLight(zone, light);
      const service = document.createElement('div');
      service.className = 'hmr-service';
      const badges = featureLabels(light)
        .map((value) => `<span class="badge text-bg-secondary hmr-feature-badge">${value}</span>`)
        .join(' ');
      const serviceLabel = light.serviceName && light.serviceName !== fixture.name
        ? light.serviceName
        : (multi ? `Light service ${Number.isFinite(light.serviceId) ? light.serviceId : index + 1}` : fixture.name || light.name || light.id);
      service.innerHTML = `
        <div class="form-check">
          <input class="form-check-input service-select" type="checkbox" ${selected ? 'checked' : ''}>
          <label class="form-check-label fw-semibold service-label"></label>
        </div>
        <div class="d-flex flex-wrap gap-1 mt-1">${badges}</div>
        <div class="hmr-light-meta mt-1"></div>
      `;
      $('.service-label', service).textContent = serviceLabel;
      $('.hmr-light-meta', service).textContent = `Service ${Number.isFinite(light.serviceId) ? light.serviceId : '—'} · ${light.id}`;
      $('.service-select', service).addEventListener('change', (event) => {
        setZoneLightSelected(zone, light, event.currentTarget.checked);
        scheduleSync();
        renderZones();
      });
      if (selected) renderServiceOverride(zone, light, service);
      serviceHost.appendChild(service);
    });

    const inspector = $('.inspector-content', card);
    const lines = [
      `Device UUID: ${fixture.id || 'unavailable'}`,
      `Controllable light services: ${services.length}`,
    ];
    if (modelId) lines.push(`Model: ${modelId}`);
    if (fixture.product?.softwareVersion) lines.push(`Firmware: ${fixture.product.softwareVersion}`);
    for (const light of services) {
      lines.push(`• service_id ${Number.isFinite(light.serviceId) ? light.serviceId : '—'} · ${light.serviceName || light.name || 'Light'} · ${light.id}`);
    }
    inspector.textContent = lines.join('\n');

    return card;
  }

  const inventoryOpen = new Set();
  const inventoryQueries = new Map();

  function renderLights(zone, container) {
    container.replaceChildren();
    ensureLightSettings(zone);

    if (discoveredLights.length) {
      const fixtures = discoveredFixtures.length ? discoveredFixtures :
        discoveredLights.map(light => ({ id: light.ownerId || light.id, name: light.name || light.id, product: {}, lightServices: [light] }));
      const assigned = discoveredLights.filter(light => zoneHasLight(zone, light));
      const heading = document.createElement('div');
      heading.className = 'hmr-assigned-heading';
      const title = document.createElement('strong');
      title.textContent = 'Assigned lights (' + assigned.length + ')';
      const add = document.createElement('button');
      add.type = 'button';
      add.className = 'btn btn-outline-primary btn-sm';
      add.textContent = inventoryOpen.has(zone.id) ? 'Close inventory' : '+ Add lights';
      heading.append(title, add);
      container.appendChild(heading);
      const list = document.createElement('div');
      list.className = 'hmr-assigned-list';
      if (!assigned.length) {
        const empty = document.createElement('p');
        empty.className = 'small text-muted mb-2';
        empty.textContent = 'No discovered lights assigned. Add lights to build this zone.';
        list.appendChild(empty);
      }
      function refresh() {
        renderLights(zone, container);
        const summary = container.closest('.hmr-zone')?.querySelector('.hmr-zone-summary');
        if (summary) summary.textContent = (zone.lights || []).filter(Boolean).length + ' light service(s)';
        window.homebridge.fixScrollHeight?.();
      }
      function changeLight(light, selected) {
        setZoneLightSelected(zone, light, selected);
        scheduleSync();
        refresh();
      }
      for (const light of assigned) {
        const fixture = fixtures.find(f => (f.lightServices || []).some(service => service.id === light.id));
        const row = document.createElement('div');
        row.className = 'hmr-assigned-row';
        const head = document.createElement('div');
        head.className = 'hmr-assigned-main';
        const info = document.createElement('div');
        info.className = 'hmr-device-label';
        const name = document.createElement('strong');
        name.textContent = light.serviceName || light.name || fixture?.name || 'Hue light';
        const type = document.createElement('small');
        type.textContent = [fixture?.name !== name.textContent ? fixture?.name : '', fixture?.product?.productName || fixture?.archetype].filter(Boolean).join(' · ');
        info.append(name, type);
        const remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'btn btn-outline-danger btn-sm';
        remove.textContent = 'Remove';
        remove.addEventListener('click', () => changeLight(light, false));
        head.append(info, remove);
        row.appendChild(head);
        renderServiceOverride(zone, light, row);
        const technical = document.createElement('details');
        technical.className = 'hmr-technical';
        const label = document.createElement('summary');
        label.textContent = 'Device details';
        const data = document.createElement('div');
        data.textContent = [fixture?.product?.modelId, ...featureLabels(light), light.id].filter(Boolean).join(' · ');
        technical.append(label, data);
        row.appendChild(technical);
        list.appendChild(row);
      }
      container.appendChild(list);
      add.addEventListener('click', () => {
        if (inventoryOpen.has(zone.id)) inventoryOpen.delete(zone.id);
        else inventoryOpen.add(zone.id);
        refresh();
      });
      if (inventoryOpen.has(zone.id)) {
        const panel = document.createElement('div');
        panel.className = 'hmr-inventory';
        const search = document.createElement('input');
        search.type = 'search';
        search.className = 'form-control form-control-sm mb-2';
        search.placeholder = 'Search lights by name or model';
        search.setAttribute('aria-label', 'Search available lights');
        search.value = inventoryQueries.get(zone.id) || '';
        const results = document.createElement('div');
        results.className = 'hmr-inventory-results';
        const count = document.createElement('div');
        count.className = 'small text-muted mb-2';
        function filterInventory() {
          const query = search.value.trim().toLowerCase();
          inventoryQueries.set(zone.id, search.value);
          results.replaceChildren();
          let visible = 0;
          for (const fixture of fixtures) {
            const services = (fixture.lightServices || []).filter(light => !zoneHasLight(zone, light));
            const matching = services.filter(light => [fixture.name, fixture.product?.productName, fixture.product?.modelId, light.name, light.serviceName].filter(Boolean).join(' ').toLowerCase().includes(query));
            if (!matching.length) continue;
            visible += matching.length;
            const group = document.createElement('div');
            group.className = 'hmr-inventory-group';
            const title = document.createElement('div');
            title.className = 'hmr-inventory-row';
            const name = document.createElement('strong');
            name.textContent = fixture.name || 'Hue fixture';
            title.appendChild(name);
            if ((fixture.lightServices || []).length > 1) {
              const all = document.createElement('button');
              all.type = 'button';
              all.className = 'btn btn-outline-primary btn-sm';
              all.textContent = 'Add entire fixture';
              all.addEventListener('click', () => {
                services.forEach(light => setZoneLightSelected(zone, light, true));
                scheduleSync(); refresh();
              });
              title.appendChild(all);
            }
            group.appendChild(title);
            for (const light of matching) {
              const row = document.createElement('div');
              row.className = 'hmr-inventory-row';
              const label = document.createElement('span');
              label.textContent = [light.serviceName || light.name || 'Light service', fixture.product?.productName].filter(Boolean).join(' · ');
              const button = document.createElement('button');
              button.type = 'button';
              button.className = 'btn btn-outline-primary btn-sm';
              button.textContent = 'Add';
              button.addEventListener('click', () => changeLight(light, true));
              row.append(label, button);
              group.appendChild(row);
            }
            results.appendChild(group);
          }
          count.textContent = visible + ' available light service(s)';
          if (!visible) results.textContent = 'No matching unassigned lights.';
        }
        search.addEventListener('input', filterInventory);
        panel.append(search, count, results);
        container.appendChild(panel);
        filterInventory();
      }
      const unresolved = unresolvedEntries(zone);
      const details = document.createElement('details');
      details.className = 'hmr-manual-details';
      details.open = unresolved.length > 0;
      details.innerHTML = `
        <summary class="small fw-semibold">Manual / unresolved identifiers (${unresolved.length})</summary>
        <div class="small text-muted my-2">Use this only for a light service that is unavailable to discovery or when entering a Hue resource ID manually.</div>
        <div class="manual-list"></div>
        <button class="btn btn-outline-secondary btn-sm mt-2 add-manual" type="button">+ Add Manual Identifier</button>
      `;

      renderManualEntries(zone, $('.manual-list', details), unresolved);
      $('.add-manual', details).addEventListener('click', () => {
        zone.lights.push('');
        renderZones();
        scheduleSync();
      });
      container.appendChild(details);
      return;
    }

    const empty = document.createElement('div');
    empty.className = 'small text-muted mb-2';
    empty.textContent = zone.lights.length
      ? 'Hue discovery is not currently available. Existing identifiers are shown below.'
      : 'No Hue lights assigned yet. This zone can remain disabled and staged.';
    container.appendChild(empty);
    const manual = document.createElement('div');
    renderManualEntries(zone, manual, zone.lights);
    container.appendChild(manual);
    const add = document.createElement('button');
    add.className = 'btn btn-outline-secondary btn-sm mt-2';
    add.type = 'button';
    add.textContent = '+ Add Manual Identifier';
    add.addEventListener('click', () => {
      zone.lights.push('');
      renderZones();
      scheduleSync();
    });
    container.appendChild(add);
  }

  function updateZoneSummaries() {
    for (const card of $$('.hmr-zone[data-zone-id]')) {
      const z = (config?.zones || []).find(zone => zone.id === card.dataset.zoneId);
      if (!z) continue;
      const count = (z.lights || []).filter(id => String(id).trim()).length;
      const delay = z.delaySeconds ?? config.delaySeconds ?? 90;
      const mode = z.colorMode === 'preserve' ? 'Preserve color' : 'Bright white';
      $('.hmr-zone-summary', card).textContent = count + (count === 1 ? ' light service' : ' light services') + ' · ' + mode + ' · Restore delay ' + delay + 's';
      const sources = (config.triggers || []).filter(t => (t.zoneIds || []).includes(z.id));
      $('.hmr-zone-source-summary', card).textContent = sources.length
        ? 'Motion: ' + sources.map(t => (t.name || 'Unnamed source') + (t.enabled === false ? ' (disabled)' : '')).join(', ')
        : 'No assigned source route · direct zone trigger available';
    }
  }

  function renderZone(zone, index) {
    const el = document.createElement('div');
    el.className = 'hmr-zone';
    el.dataset.disabled = String(!zone.enabled);
    el.dataset.zoneId = zone.id;
    el.innerHTML = `
      <div class="hmr-zone-head">
        <div class="hmr-line">
          <strong class="zone-title"></strong>
          <span class="badge zone-state"></span>
        </div>
        <div class="hmr-zone-summary mt-2"></div>
        <div class="hmr-zone-source-summary small text-muted mt-1"></div>
        <div class="hmr-zone-actions"></div>
      </div>
      <div class="hmr-zone-body">
        <div class="row g-3 mb-3">
          <div class="col-12">
            <label class="form-label w-100">Zone name
              <input class="form-control zone-name mt-1" type="text">
            </label>
          </div>
        </div>
        <div class="d-flex flex-wrap gap-4 mb-2">
          <div class="form-check form-switch">
            <input class="form-check-input zone-enabled" type="checkbox">
            <label class="form-check-label">Enabled</label>
          </div>
        </div>
        <div class="hmr-muted-box mb-3">
          <div class="d-flex justify-content-between align-items-center mb-2 gap-2">
            <div>
              <div class="fw-semibold">Hue Lights</div>
              <div class="small text-muted">${discoveredLights.length ? 'Manage assigned lights or search the available inventory.' : 'Discover the bridge to pick fixtures/light services, or use manual identifiers.'}</div>
            </div>
            ${discoveredLights.length ? `<span class="badge text-bg-secondary">${discoveredFixtures.length || discoveredLights.length} fixture(s) · ${discoveredLights.length} service(s)</span>` : ''}
          </div>
          <div class="lights-list"></div>
        </div>
        <details>
          <summary class="fw-semibold mb-2">Motion behavior & overrides</summary>
          <div class="hmr-option-grid overrides"></div>
        </details>
        <details class="hmr-zone-advanced mt-3">
          <summary class="fw-semibold">Advanced &amp; compatibility</summary>
          <div class="small text-muted mt-2">These settings preserve existing Apple Home behavior. List order is not motion priority.</div>
          <div class="form-check mt-2">
            <label><input class="form-check-input zone-primary" type="radio" name="primaryZone"> Shared settings controller</label>
          </div>
          <div class="small text-muted">Used for shared controller settings, not trigger priority.</div>
          <div class="mt-2"><span class="badge text-bg-secondary legacy-badge d-none">Preserves original Apple Home trigger</span> <span class="badge text-bg-secondary primary-badge d-none">Shared settings controller</span></div>
          <div class="small mt-2">Stable zone ID: <span class="font-monospace hmr-zone-id"></span></div>
          <div class="small text-muted hmr-zone-services mt-1">Apple Home services depend on the selected exposure profile.</div>
          <div class="hmr-line mt-3"><span class="small">List order</span><div class="hmr-drag-buttons"><button class="btn btn-outline-secondary btn-sm move-up" type="button">Move up</button><button class="btn btn-outline-secondary btn-sm move-down" type="button">Move down</button></div></div>
        </details>
        <div class="hmr-zone-danger mt-3"><button class="btn btn-outline-danger btn-sm delete-zone" type="button">Remove zone</button></div>
      </div>
    `;

    $('.zone-title', el).textContent = zone.name || `Zone ${index + 1}`;
    const stateBadge = $('.zone-state', el);
    stateBadge.textContent = zone.enabled ? 'Enabled' : 'Staged';
    stateBadge.className = `badge zone-state ${zone.enabled ? 'text-bg-success' : 'text-bg-secondary'}`;
    $('.legacy-badge', el).classList.toggle('d-none', !zone.legacyTrigger);
    $('.primary-badge', el).classList.toggle('d-none', !zone.primary);
    $('.hmr-zone-id', el).textContent = zone.id;

    const nameInput = $('.zone-name', el);
    nameInput.value = zone.name;
    nameInput.addEventListener('input', () => {
      zone.name = nameInput.value;
      $('.zone-title', el).textContent = zone.name || `Zone ${index + 1}`;
      scheduleSync();
    });

    const enabledInput = $('.zone-enabled', el);
    enabledInput.checked = zone.enabled;
    enabledInput.addEventListener('change', () => {
      zone.enabled = enabledInput.checked;
      renderZones();
      scheduleSync();
    });

    const primaryInput = $('.zone-primary', el);
    primaryInput.checked = zone.primary;
    primaryInput.addEventListener('change', () => {
      ensureSinglePrimary(config.zones, index);
      renderZones();
      scheduleSync();
    });

    $('.move-up', el).hidden = config.zones.length < 2;
    $('.move-down', el).hidden = config.zones.length < 2;
    $('.move-up', el).disabled = index === 0;
    $('.move-down', el).disabled = index === config.zones.length - 1;
    $('.move-up', el).addEventListener('click', () => {
      [config.zones[index - 1], config.zones[index]] = [config.zones[index], config.zones[index - 1]];
      renderZones();
      scheduleSync();
    });
    $('.move-down', el).addEventListener('click', () => {
      [config.zones[index + 1], config.zones[index]] = [config.zones[index], config.zones[index + 1]];
      renderZones();
      scheduleSync();
    });

    $('.delete-zone', el).addEventListener('click', () => {
      const warning = zone.legacyTrigger
        ? `Delete ${zone.name}? This zone owns the existing legacy Ring Motion Pulse accessory. Its HomeKit automation will be removed after restart.`
        : `Delete ${zone.name}? Its MotionGuard zone accessory and Apple Home services will be removed after restart.`;
      confirmInline($('.delete-zone', el), warning + ' Existing source routes to this zone will also be removed.', () => {
        config.zones = config.zones.filter(z => z.id !== zone.id);
        for (const trigger of config.triggers || []) {
          trigger.zoneIds = (trigger.zoneIds || []).filter(id => id !== zone.id);
        }
        ensureSinglePrimary(config.zones);
        scheduleSync();
        renderZones();
      });
    });

    const body = $('.hmr-zone-body', el);
    const toggle = document.createElement('button');
    toggle.type = 'button';
    toggle.className = 'btn btn-outline-primary btn-sm hmr-zone-toggle';
    toggle.classList.add('hmr-accent-action');
    function refreshOpen() {
      const expanded = openZones.has(zone.id);
      body.hidden = !expanded;
      toggle.textContent = expanded ? 'Collapse' : 'Configure';
      toggle.setAttribute('aria-expanded', String(expanded));
    }
    toggle.addEventListener('click', () => {
      if (openZones.has(zone.id)) openZones.delete(zone.id); else openZones.add(zone.id);
      refreshOpen();
      window.homebridge.fixScrollHeight?.();
    });
    $('.hmr-zone-actions', el).append(toggle);
    refreshOpen();
    renderLights(zone, $('.lights-list', el));

    const overrides = $('.overrides', el);
    const colorMode = document.createElement('div');
    colorMode.innerHTML = `
      <label class="form-label small">Motion Color Mode</label>
      <select class="form-select form-select-sm">
        <option value="preserve">Preserve Existing Color</option>
        <option value="white">Bright White</option>
      </select>
      <div class="form-text">Preserve uses the Hue light's last color, including when the light was off.</div>
    `;
    const colorModeSelect = $('select', colorMode);
    colorModeSelect.value = zone.colorMode === 'preserve' ? 'preserve' : 'white';
    colorModeSelect.addEventListener('change', () => {
      zone.colorMode = colorModeSelect.value;
      scheduleSync();
    });
    const brightness = zoneNumberInput('Brightness (%)', 'brightness', zone.brightness, 1, 100, 1);
    brightness.zone = zone;
    const temp = zoneNumberInput('Bright White Temperature (mirek)', 'colorTemperature', zone.colorTemperature, 153, 500, 1);
    temp.zone = zone;
    const delay = zoneNumberInput('Restore Delay (seconds)', 'delaySeconds', zone.delaySeconds, 5, 3600, 1);
    delay.zone = zone;
    const max = zoneNumberInput('Maximum Override (seconds)', 'maxOverrideSeconds', zone.maxOverrideSeconds, 60, 7200, 1);
    max.zone = zone;
    const night = zoneOptionalBoolean('Night Only', 'nightOnly', zone);
    [colorMode, brightness, temp, delay, max, night].forEach((item) => overrides.appendChild(item));

    return el;
  }

  function renderDiscoveryHint() {
    const hint = $('#discoveryHint');
    if (discoveredLights.length) {
      hint.classList.add('d-none');
      return;
    }
    hint.classList.remove('d-none');
    hint.textContent = bridgeCredentialsReady()
      ? 'No Hue light inventory is loaded yet. Press Discover / Refresh Lights. Existing manual identifiers remain supported.'
      : 'Complete the Hue Bridge security fields, then use Discover / Refresh Lights to populate light pickers.';
  }

  function renderTriggers() {
    const host = $('#triggerRoutes');
    if (!host) return;
    host.replaceChildren();
    if (!Array.isArray(config.triggers)) config.triggers = [];
    const zones = config.zones || [];
    for (const trigger of config.triggers) {
      const card = document.createElement('details');
      card.className = 'hmr-tile hmr-source-card mb-2';
      card.dataset.sourceId = trigger.id;
      card.open = openSources.has(trigger.id);
      const summary = document.createElement('summary');
      summary.className = 'hmr-source-summary';
      const title = document.createElement('div');
      title.className = 'hmr-line';
      const sourceName = document.createElement('strong');
      sourceName.className = 'hmr-source-name';
      const badge = document.createElement('span');
      badge.className = 'badge hmr-source-badge text-bg-secondary';
      title.append(sourceName, badge);
      const caption = document.createElement('div');
      caption.className = 'small text-muted hmr-source-caption';
      summary.append(title, caption);
      card.appendChild(summary);
      card.addEventListener('toggle', () => { if (card.open) openSources.add(trigger.id); else openSources.delete(trigger.id); window.homebridge.fixScrollHeight?.(); });
      const label = document.createElement('label');
      label.className = 'form-label d-block mt-3';
      label.textContent = 'Source name';
      const name = document.createElement('input');
      name.className = 'form-control mb-2';
      name.value = trigger.name;
      name.addEventListener('input', () => { trigger.name = name.value; scheduleSync(); });
      label.appendChild(name);
      card.appendChild(label);
      if (trigger.device) {
        const info = document.createElement('p');
        info.className = 'small text-muted';
        info.textContent = [trigger.device.name, trigger.device.serviceName, trigger.device.plugin, trigger.device.bridge, trigger.device.event, (trigger.provider === 'ring' ? 'Direct Ring beta route · test event delivery' : trigger.provider === 'hue' ? 'Direct event route · live event not verified' : 'Apple Home automation required · live event not verified')].filter(Boolean).join(' · ');
        card.appendChild(info);
      }
      const checkbox = (caption, checked, change) => {
        const row = document.createElement('label');
        row.className = 'd-block mb-1';
        const input = document.createElement('input');
        input.type = 'checkbox';
        input.className = 'form-check-input me-2';
        input.checked = checked;
        input.addEventListener('change', () => { change(input.checked); scheduleSync(); });
        row.append(input, document.createTextNode(caption));
        card.appendChild(row);
      };
      checkbox('Enabled', trigger.enabled !== false, value => { trigger.enabled = value; });
      const heading = document.createElement('div');
      heading.className = 'fw-semibold mt-2';
      heading.textContent = 'Target zones';
      card.appendChild(heading);
      for (const zone of zones) {
        checkbox(zone.name, (trigger.zoneIds || []).includes(zone.id), checked => {
          const ids = new Set(trigger.zoneIds || []);
          if (checked) ids.add(zone.id); else ids.delete(zone.id);
          trigger.zoneIds = [...ids];
        });
      }
      const missing = (trigger.zoneIds || []).filter(id => !zones.some(z => z.id === id));
      if (missing.length) {
        const warning = document.createElement('div');
        warning.className = 'text-danger small';
        warning.textContent = 'Missing target zones. Remove the stale targets before restarting.';
        card.appendChild(warning);
        const repair = document.createElement('button');
        repair.type = 'button';
        repair.className = 'btn btn-outline-warning btn-sm';
        repair.textContent = 'Remove missing targets';
        repair.addEventListener('click', () => {
          trigger.zoneIds = (trigger.zoneIds || []).filter(id => !missing.includes(id));
          renderTriggers(); scheduleSync();
        });
        card.appendChild(repair);
      }
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'btn btn-outline-danger btn-sm mt-2';
      remove.textContent = 'Remove source';
      remove.addEventListener('click', () => {
        confirmInline(remove, 'Remove this source and its route after restart? Any associated Apple Home switch will also be removed.', () => {
          config.triggers = config.triggers.filter(t => t !== trigger);
          scheduleSync(); renderTriggers();
        });
      });
      card.appendChild(remove);
      host.appendChild(card);
    }
    $('#addTrigger').disabled = !zones.length;
    updateSourcePicker();
    updateSourceSummaries();
    renderOverview();
  }

  function renderZones() {
    const host = $('#zones');
    host.innerHTML = '';
    const zones = Array.isArray(config.zones) ? config.zones : [];
    $('#zoneEmpty').classList.toggle('d-none', zones.length !== 0);
    zones.forEach((zone, index) => host.appendChild(renderZone(zone, index)));
    renderLegacyBanner();
    renderDiscoveryHint();
    renderTriggers();
    updateZoneSummaries();
    window.homebridge.fixScrollHeight?.();
  }

  async function initialize() {
    if (initialized) return;
    initialized = true;
    window.homebridge.showSpinner?.();
    try {
      const blocks = await window.homebridge.getPluginConfig();
      config = normalizeLocalConfig(blocks[0] || {});
      const version = window.homebridge.plugin?.installedVersion;
      if (version) $('#versionBadge').textContent = `v${version}`;
      setBasicFields();
      selectTab('overview');
      renderBridgeHealth();
      renderZones();
      renderLegacyBanner();
      $('#saveMotionGuardConfig').disabled = false;
      window.homebridge.disableSaveButton?.();
      setSyncStatus('Ready · changes autosave.');
      refreshRingSetup();
      refreshRingDiagnostics();
    } catch (error) {
      window.homebridge.toast.error(error.message || String(error), 'MotionGuard for Hue UI failed to load');
    } finally {
      window.homebridge.hideSpinner?.();
    }

    if (bridgeCredentialsReady()) {
      await discoverHueLights({ quiet: true });
    }
  }

  $$('.config-field').forEach((field) => field.addEventListener('input', () => {
    readBasicField(field);
    if (['bridgeHost', 'bridgeId', 'certificateFingerprint', 'hueApplicationKey'].includes(field.dataset.key)) {
      bridgeHealth = { state: 'unknown', checkedAt: null, lightCount: null, message: '' };
      renderBridgeHealth();
    }
  }));
  $('#debug').addEventListener('change', (event) => readBasicField(event.currentTarget));

  $('#toggleKey').addEventListener('click', () => {
    const field = $('#hueApplicationKey');
    const show = field.type === 'password';
    field.type = show ? 'text' : 'password';
    $('#toggleKey').textContent = show ? 'Hide' : 'Show';
  });

  $('#saveMotionGuardConfig').addEventListener('click', () => saveMotionGuardConfig(true));
  $$('[data-tab]').forEach(button => button.addEventListener('click', () => selectTab(button.dataset.tab)));
  $$('[data-go]').forEach(button => button.addEventListener('click', () => {
    selectTab(button.dataset.go);
    if (button.dataset.openRing === 'true') {
      $('#ringManage').open = true;
      $('#ringManage').scrollIntoView?.({ block: 'nearest' });
      window.homebridge.fixScrollHeight?.();
    }
  }));
  $('#openAddSource').addEventListener('click', () => {
    $('#addSourcePanel').open = true;
    $('#addSourcePanel').scrollIntoView?.({ block: 'nearest' });
    window.homebridge.fixScrollHeight?.();
  });
  for (const id of ['addSourcePanel', 'ringManage']) {
    $('#' + id).addEventListener('toggle', () => window.homebridge.fixScrollHeight?.());
  }
  $('#discoverLights').addEventListener('click', () => discoverHueLights({ quiet: false }));

  function updateSourcePicker() {
    const picker = $('#sourcePicker');
    if (!picker) return;
    const previous = picker.value;
    picker.replaceChildren(new Option('Select a discovered service', ''));
    const used = new Set((config?.triggers || []).map(t => t.device?.id));
    for (const device of discoveredSources) {
      const option = new Option([device.name, device.serviceName, device.event, device.plugin, device.bridge].filter(Boolean).join(' · '), device.id);
      option.disabled = used.has(device.id);
      picker.add(option);
    }
    if ([...picker.options].some(o => o.value === previous && !o.disabled)) picker.value = previous;
    picker.disabled = !discoveredSources.length;
    $('#addDiscoveredSource').disabled = !picker.value || !(config?.zones || []).length;
  }
  $('#sourcePicker').addEventListener('change', () => {
    $('#addDiscoveredSource').disabled = !$('#sourcePicker').value || !(config?.zones || []).length;
  });
  $('#discoverSources').addEventListener('click', async () => {
    const button = $('#discoverSources');
    const status = $('#sourceDiscoveryStatus');
    button.disabled = true;
    status.textContent = 'Reading local cached accessories…';
    try {
      let timeout;
      const result = await Promise.race([
        window.homebridge.request('/discover-sources', { ...(bridgeCredentialsReady() ? bridgePayload() : {}), ringProviderEnabled: config.ringProviderEnabled === true }),
        new Promise((_, reject) => { timeout = setTimeout(() => reject(new Error('Discovery request timed out after 15 seconds')), 15000); })
      ]).finally(() => clearTimeout(timeout));
      discoveredSources = result.devices || [];
      status.textContent = discoveredSources.length + ' source services found. ' +
        (result.skipped ? result.skipped + ' cache file(s) unreadable. ' : '') +
        'Inventory only; availability and event delivery are not verified.' + (result.hueWarning ? ' Hue discovery: ' + result.hueWarning : '');
    } catch (error) {
      discoveredSources = [];
      status.textContent = 'Accessory discovery failed: ' + String(error?.message || error).slice(0, 250) + '. Manual sources remain supported.';
    } finally { button.disabled = false; updateSourcePicker(); }
  });

  function freshRing() {
    if (!latestRing || latestRing.stale || Date.now() - runtimeCheckedAt > 45000) return null;
    const age = Date.now() - Date.parse(latestRing.updatedAt);
    return Number.isFinite(age) && age >= -5000 && age <= 45000 ? latestRing : null;
  }
  function paintBadge(node, label, tone) {
    node.textContent = label;
    node.className = 'badge text-bg-' + tone + (node.classList.contains('hmr-source-badge') ? ' hmr-source-badge' : '');
  }
  function ringConnection() {
    const s = latestSetup;
    const d = freshRing();
    if (!config?.ringProviderEnabled) return ['Disabled', 'secondary', 'Direct Ring is disabled in configuration. Save and restart to apply changes.'];
    if (!s || Date.now() - setupCheckedAt > 60000) return ['Checking / unknown','secondary','Local setup status is unavailable or being refreshed.'];
    if (s.client !== 'installed') return ['Setup required','warning','Supported Ring client required. See Manage connection.'];
    if (s.credential === 'missing') return ['Not enrolled','warning','Enroll a dedicated credential under Manage connection.'];
    if (s.credential !== 'enrolled') return ['Credential issue','danger','Local credential cannot be read or is invalid.'];
    if (!d) return ['Unknown','secondary','Runtime snapshot is missing or stale.'];
    if (d.recovery?.state === 'recovering' || d.recovery?.state === 'backoff') return ['Recovering','warning','Automatic recovery is underway or scheduled.'];
    if (d.state === 'starting') return ['Connecting','warning','Provider is initializing.'];
    if (d.historyState === 'auth-suspended') return ['Authentication issue','danger','Ring history authentication was rejected; check provider setup.'];
    if (d.state === 'degraded' || d.recovery?.state === 'suspended' || d.historyState === 'backoff') return ['Degraded','warning','Check diagnostics for subscription or history issues.'];
    if (d.state !== 'discovered') return ['Stopped / error','danger','Provider state: ' + d.state + '. Check logs or restart after review.'];
    const cameras = d.cameras || [];
    if (!cameras.length || cameras.some(c => c.subscription !== 'attached')) return ['Check devices','warning','No cameras discovered or a subscription is not attached.'];
    const recentApi = cameras.some(c => {
      const age = Date.now() - Date.parse(c.history?.lastSuccessAt);
      return Number.isFinite(age) && age >= -5000 && age <= 180000;
    });
    return recentApi
      ? ['Connected','success', cameras.length + ' cameras · recent Ring history API success; push delivery not guaranteed.']
      : ['Ready','secondary', cameras.length + ' cameras · subscriptions attached; current cloud connectivity unverified.'];
  }
  function renderRingConnection() {
    const [label,tone,detail] = ringConnection();
    paintBadge($('#ringConnectionBadge'),label,tone);
    paintBadge($('#overviewRingBadge'),label,tone);
    $('#ringConnectionDetail').textContent = detail;
    $('#overviewRingDetail').textContent = detail;
    $('#overviewUpdated').textContent = latestRing?.updatedAt ? 'Ring snapshot: ' + formatCheckedAt(latestRing.updatedAt) + ' · automatic local refresh' : 'Waiting for runtime status.';
  }
  function renderOverview() {
    if (!config) return;
    const zones = config.zones || [];
    $('#overviewZones').textContent = zones.length;
    $('#overviewZonesDetail').textContent = zones.filter(z => z.enabled !== false).length + ' configured enabled';
    const sources = config.triggers || [];
    const enabled = sources.filter(t => t.enabled !== false).length;
    $('#overviewSources').textContent = sources.length;
    $('#overviewSourcesDetail').textContent = enabled + ' configured enabled · delivery not verified';
    $('#sourceRouteCount').textContent = enabled + ' enabled / ' + sources.length + ' configured';
    $('#sourceEmpty').hidden = sources.length !== 0;
    const age = Date.now() - Date.parse(bridgeHealth.checkedAt);
    const online = bridgeHealth.state === 'online';
    const checked = Number.isFinite(age) && age >= -5000 && age < 120000;
    paintBadge($('#overviewHueBadge'), online ? (checked ? 'Verified' : 'Last check OK') : bridgeHealth.state === 'offline' ? 'Check failed' : 'Not checked', online && checked ? 'success' : bridgeHealth.state === 'offline' ? 'danger' : 'secondary');
    $('#overviewHueDetail').textContent = online ? (bridgeHealth.lightCount ?? discoveredLights.length) + ' light services · last checked ' + formatCheckedAt(bridgeHealth.checkedAt) : 'Bridge verification on opening or discovery.';
  }
  function updateSourceSummaries() {
    const d = freshRing();
    for (const card of $$('.hmr-source-card')) {
      const t = (config?.triggers || []).find(t => t.id === card.dataset.sourceId);
      if (!t) continue;
      const zones = (t.zoneIds || []).map(id => (config.zones || []).find(z => z.id === id)?.name || 'Missing zone');
      card.querySelector('.hmr-source-name').textContent = t.name || 'Motion source';
      const targets = (t.zoneIds || []).map(id => (config.zones || []).find(z => z.id === id));
      const missing = targets.some(z => !z);
      const ready = targets.some(z => z && z.enabled !== false && z.lights?.some(id => String(id).trim()));
      const providerDisabled = t.provider === 'ring' && !config.ringProviderEnabled;
      const label = t.enabled === false ? 'Disabled' : providerDisabled ? 'Provider off' : missing ? 'Missing zone' : !targets.length ? 'Assign zone' : !ready ? 'No ready zone' : 'Configured';
      paintBadge(card.querySelector('.hmr-source-badge'), label, t.enabled === false || providerDisabled ? 'secondary' : missing || !ready ? 'warning' : 'success');
      const c = t.provider === 'ring' ? d?.cameras?.find(c => String(c.resourceId) === String(t.device?.resourceId)) : null;
      const provider = t.provider === 'ring' ? 'Ring' : t.provider === 'hue' ? 'Hue' : 'Apple Home';
      const activity = c?.lastMotionAt ? ' · Last motion ' + formatCheckedAt(c.lastMotionAt) : c ? ' · No motion this session' : '';
      card.querySelector('.hmr-source-caption').textContent = provider + ' · ' + (zones.join(', ') || 'No zone assigned') + activity;
    }
  }
  function renderDiagnosticSummary(data) {
    const host = $('#ringDiagnosticSummary'), cameras = $('#ringCameraSummary');
    host.replaceChildren(); cameras.replaceChildren();
    if (!config?.ringProviderEnabled) { host.textContent = 'Direct Ring is disabled in configuration.'; return; }
    if (!freshRing() || !data) { host.textContent = 'No recent runtime snapshot.'; return; }
    const list = data.cameras || [];
    for (const [label, value] of [
      ['History requests · cumulative',list.reduce((n,c)=>n+(c.history?.cumulative?.requests ?? c.history?.requests ?? 0),0)],
      ['API failures · cumulative',list.reduce((n,c)=>n+(c.history?.cumulative?.failures ?? c.history?.failures ?? 0),0)],
      ['Recovery attempts · session',data.recovery?.attempts ?? 0],
      ['Potentially missed · cumulative',list.reduce((n,c)=>n+(c.history?.cumulative?.potentialMissed ?? c.history?.potentialMissed ?? 0),0)]
    ]) {
      const tile = document.createElement('div'); tile.className='hmr-tile';
      const caption = document.createElement('div'); caption.className='small text-muted'; caption.textContent=label;
      const metric = document.createElement('div'); metric.className='hmr-metric'; metric.textContent=value;
      tile.append(caption,metric); host.append(tile);
    }
    for (const c of list) {
      const tile = document.createElement('div'); tile.className='hmr-tile mb-2';
      const title = document.createElement('div'); title.className='hmr-line';
      const name = document.createElement('strong'); name.textContent=c.name;
      const badge = document.createElement('span'); paintBadge(badge,c.subscription === 'attached' ? 'Attached' : c.subscription,c.subscription === 'attached' ? 'secondary' : 'warning');
      title.append(name,badge);
      const info = document.createElement('div'); info.className='small text-muted mt-1';
      info.textContent=(c.lastMotionAt ? 'Last motion: '+formatCheckedAt(c.lastMotionAt) : 'No motion this session')+' · '+(c.history?.cumulative?.matched ?? c.history?.matched ?? 0)+' matched history events';
      tile.append(title,info); cameras.append(tile);
    }
  }

  let ringSetupBusy = false;
  let setupCheckedAt = 0;
  let runtimeCheckedAt = 0;
  let enrollNotice = '';
  function renderRingSetup(status) {
    latestSetup = status;
    setupCheckedAt = Date.now();
    renderRingConnection();
    $('#ringSetupStatus').textContent = 'Optional client: ' + status.client +
      (status.installedVersion ? ' (' + status.installedVersion + ')' : '') +
      ' · Required: ' + status.expectedVersion + ' · Credential: ' + status.credential +
      ' · Runtime: ' + (status.runtime || 'unknown') + ' · Cached cameras: ' + (status.inventoryCount || 0) +
      '. Enrollment is local storage only; account authentication and push delivery require runtime validation.' + (enrollNotice ? ' ' + enrollNotice : '');
    $('#ringEnrollment').hidden = status.credential !== 'missing' || status.client !== 'installed';
    if ($('#ringEnrollment').hidden) $('#ringEnrollmentToken').value = '';
  }
  async function refreshRingSetup() {
    if (ringSetupBusy) return;
    ringSetupBusy = true;
    $('#refreshRingSetup').disabled = true;
    $('#enrollRingToken').disabled = true;
    try { renderRingSetup(await window.homebridge.request('/ring-setup-status', {})); }
    catch { latestSetup = null; setupCheckedAt = 0; renderRingConnection(); $('#ringSetupStatus').textContent = 'Unable to inspect local Ring setup.'; }
    finally { ringSetupBusy = false; $('#refreshRingSetup').disabled = false; $('#enrollRingToken').disabled = false; }
  }
  $('#refreshRingSetup').addEventListener('click', refreshRingSetup);
  $('#enrollRingToken').addEventListener('click', async () => {
    if (ringSetupBusy) return;
    const input = $('#ringEnrollmentToken');
    const token = input.value.trim();
    input.value = '';
    if (token.length < 20 || /\s/.test(token)) {
      $('#ringSetupStatus').textContent = 'Enter a valid dedicated refresh token.';
      return;
    }
    ringSetupBusy = true;
    $('#enrollRingToken').disabled = true;
    $('#refreshRingSetup').disabled = true;
    try {
      enrollNotice = 'Credential saved. Enable Direct Ring, save and restart.';
      renderRingSetup(await window.homebridge.request('/ring-enroll', { token }));

    } catch { enrollNotice = 'Enrollment failed. Existing credentials are never replaced.'; $('#ringSetupStatus').textContent = enrollNotice; }
    finally { ringSetupBusy = false; $('#enrollRingToken').disabled = false; $('#refreshRingSetup').disabled = false; }
  });
  async function refreshRingDiagnostics() {
    const button = $('#refreshRingDiagnostics');
    const host = $('#ringDiagnostics');
    if (button.disabled) return;
    button.disabled = true;
    if (!host.children.length) host.textContent = 'Loading diagnostics…';
    try {
      const data = await window.homebridge.request('/ring-diagnostics', {});
      latestRing = data; runtimeCheckedAt = Date.now();
      renderRingConnection(); updateSourceSummaries(); renderDiagnosticSummary(data);
      if (!$('#ringAdvancedDiagnostics').open) return;
      host.replaceChildren();
      const summary = document.createElement('p');
      summary.textContent = 'Provider: ' + data.state + (data.stale ? ' · stale or unavailable' : ' · recent runtime snapshot') +
        (data.updatedAt ? ' · updated ' + formatCheckedAt(data.updatedAt) : '') +
        '. Subscription attachment does not prove cloud push connectivity. Zone dispatch does not prove physical light activation.';
      host.appendChild(summary);
      if (data.recovery) {
        const recovery = document.createElement('p');
        const r = data.recovery;
        recovery.textContent = 'Recovery: ' + r.state + ' · attempts ' + r.attempts + ' · successes ' + r.successes + ' · failures ' + r.failures + (r.nextAttemptAt ? ' · next ' + formatCheckedAt(r.nextAttemptAt) : '') + (r.lastReason ? ' · reason ' + r.lastReason : '') + '. Quiet cameras do not trigger recovery.';
        host.appendChild(recovery);
      }
      const historySummary = document.createElement('p');
      historySummary.textContent = 'History reconciliation: ' + (data.historyState || 'unavailable') + '. Read-only; never triggers lighting. Counts compare a rolling 30-minute window.';
      host.appendChild(historySummary);
      for (const camera of data.cameras || []) {
        const row = document.createElement('div');
        row.className = 'border rounded p-2 mb-2';
        const title = document.createElement('strong');
        title.textContent = camera.name;
        row.appendChild(title);
        for (const line of [
          'Subscription: ' + camera.subscription,
          'Received: ' + camera.received + ' · Motion: ' + camera.accepted + ' · Filtered: ' + camera.filtered,
          'Routed events: ' + camera.routed + ' · No dispatch: ' + camera.noDispatch + ' · Route errors: ' + camera.routeErrors,
          'Zone outcomes: ' + (Object.entries(camera.outcomes || {}).map(([k,v]) => k + ': ' + v).join(' · ') || 'None'),
          ...(camera.history ? [
            'History: ' + camera.history.state + ' · requests: ' + camera.history.requests + ' · failures: ' + camera.history.failures,
            'Window: matched ' + camera.history.matched + ' · potentially missed ' + camera.history.potentialMissed + ' · pending ' + camera.history.pending,
            ...(camera.history.cumulative ? [
            'Cumulative (including current window): matched ' + camera.history.cumulative.matched + ' · potentially missed ' + camera.history.cumulative.potentialMissed + ' · unresolved ' + camera.history.cumulative.unresolved,
            'History age samples: ' + camera.history.cumulative.ageCount + ' · average ' + (camera.history.cumulative.ageAverageMs == null ? 'n/a' : Math.round(camera.history.cumulative.ageAverageMs / 1000) + 's') + ' · P95 upper bucket ' + (camera.history.cumulative.p95UpperMs == null ? 'n/a' : Math.round(camera.history.cumulative.p95UpperMs / 1000) + 's'),
            'Cumulative requests: ' + camera.history.cumulative.requests + ' · failures: ' + camera.history.cumulative.failures,
          ] : []),
          'Push IDs identified: ' + camera.history.pushIdentified + ' · unidentified: ' + camera.history.pushUnidentified + ' · repeated IDs: ' + camera.history.repeatedPushIds,
            'Latest observed history age: ' + (camera.history.latestFirstSeenLagMs == null ? 'None' : Math.round(camera.history.latestFirstSeenLagMs / 1000) + 's') + ' · full pages: ' + camera.history.fullPages,
          ] : []),
          'Last category: ' + (camera.lastCategory || 'None'),
          'Last notification: ' + (formatCheckedAt(camera.lastNotificationAt) || 'None'),
          'Last motion: ' + (formatCheckedAt(camera.lastMotionAt) || 'None'),
          'Last dispatch: ' + (formatCheckedAt(camera.lastDispatchAt) || 'None'),
        ]) {
          const detail = document.createElement('div');
          detail.textContent = line;
          row.appendChild(detail);
        }
        host.appendChild(row);
      }
      for (const effective of data.effectiveSettings?.zones || []) {
        const row = document.createElement('div');
        row.className = 'small border rounded p-2 mb-2';
        row.textContent = ((config?.zones || []).find(z => z.id === effective.zoneId)?.name || effective.zoneId) +
          ' · Effective runtime: ' + (effective.enabled ? 'enabled' : 'disabled') +
          ' · Night Only ' + (effective.nightOnly ? 'ON' : 'OFF') + (effective.paused ? ' · paused' : '');
        host.appendChild(row);
      }
      for (const zone of data.zones || []) {
        const row = document.createElement('div');
        row.className = 'border rounded p-2 mb-2';
        const title = document.createElement('strong');
        title.textContent = (config?.zones || []).find(z => z.id === zone.zoneId)?.name || zone.zoneId;
        row.appendChild(title);
        for (const line of [
          'Motion outcomes: ' + (Object.entries(zone.motion || {}).map(([k,v]) => k + ': ' + v).join(' · ') || 'None'),
          'Restore outcomes: ' + (Object.entries(zone.restore || {}).map(([k,v]) => k + ': ' + v).join(' · ') || 'None'),
          'Last motion outcome: ' + (zone.lastMotion?.status || 'None'),
          'Last restore outcome: ' + (zone.lastRestore?.status || 'None'),
        ]) {
          const detail = document.createElement('div');
          detail.textContent = line;
          row.appendChild(detail);
        }
        host.appendChild(row);
      }
    } catch {
      latestRing = null; runtimeCheckedAt = 0; renderRingConnection(); updateSourceSummaries(); renderDiagnosticSummary(null);
      host.textContent = 'Unable to read Ring runtime diagnostics.';
    } finally { button.disabled = false; }
  }
  $('#refreshRingDiagnostics').addEventListener('click', refreshRingDiagnostics);
  $('#ringAdvancedDiagnostics').addEventListener('toggle', () => {
    if ($('#ringAdvancedDiagnostics').open) refreshRingDiagnostics();
    window.homebridge.fixScrollHeight?.();
  });
  setInterval(() => {
    if (!initialized || !config || document.hidden) return;
    renderRingConnection();
    renderOverview();
    if (Date.now() - setupCheckedAt >= 30000) refreshRingSetup();
    refreshRingDiagnostics();
  }, 5000);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && config) { refreshRingSetup(); refreshRingDiagnostics(); }
  });
  $('#addDiscoveredSource').addEventListener('click', () => {
    const device = discoveredSources.find(d => d.id === $('#sourcePicker').value);
    if (!device || !(config?.zones || []).length) return;
    if (!Array.isArray(config.triggers)) config.triggers = [];
    if (config.triggers.some(t => t.device?.id === device.id)) return;
    const id = makeZoneId().replace(/^zone-/, 'source-');
    openSources.add(id);
    config.triggers.push({ id, name: device.name, provider: ['ring', 'hue'].includes(device.provider) ? device.provider : 'homekit', enabled: true, zoneIds: [], device });
    renderTriggers(); scheduleSync();
  });

  $('#addTrigger').addEventListener('click', () => {
    if (!Array.isArray(config.triggers)) config.triggers = [];
    const id = makeZoneId().replace(/^zone-/, 'source-');
    openSources.add(id);
    config.triggers.push({ id, name: 'Motion Source', provider: 'homekit', enabled: true, zoneIds: [] });
    renderTriggers();
    scheduleSync();
  });

  $('#addZone').addEventListener('click', () => {
    const hasLegacyLights = Array.isArray(config.lights) && config.lights.some((item) => String(item).trim());
    const hasManagedZones = Array.isArray(config.zones) && config.zones.length > 0;
    if (hasLegacyLights && !hasManagedZones) {
      convertLegacyToManaged('Current Zone');
      window.homebridge.toast.success('Your existing single-zone setup was preserved as Current Zone before adding the new zone.', 'MotionGuard for Hue');
    }
    if (!Array.isArray(config.zones)) config.zones = [];
    config.zoneManagerVersion = 2;
    const zone = newZone();
    config.zones.push(zone);
    openZones.add(zone.id);
    ensureSinglePrimary(config.zones);
    renderZones();
    scheduleSync();
  });

  $('#convertLegacy').addEventListener('click', () => {
    const name = $('#legacyZoneName').value.trim() || 'Legacy Zone';
    if (!convertLegacyToManaged(name)) return;
    renderZones();
    scheduleSync();
    window.homebridge.toast.success('Legacy setup converted. The existing Ring Motion Pulse identity will be preserved.', 'MotionGuard for Hue');
  });

  function boot() {
    if (!window.homebridge) {
      setTimeout(boot, 50);
      return;
    }
    window.homebridge.addEventListener?.('ready', initialize);
    setTimeout(initialize, 0);
  }

  boot();
})();

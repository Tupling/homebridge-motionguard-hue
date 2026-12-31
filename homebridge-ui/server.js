'use strict';

const { readRingInventory, readRingDiagnostics, ringSetupStatus, enroll } = require('../lib/ring-provider');
const { discoverSources } = require('../lib/accessory-discovery');
const { HueClient } = require('../lib/hue-client');

function safeMessage(error) {
  const text = String(error?.message || error || 'Hue Bridge request failed');
  return text.replace(/[\r\n\t]+/g, ' ').slice(0, 400);
}

function buildClient(payload) {
  const source = payload && typeof payload === 'object' ? payload : {};
  return new HueClient({
    host: String(source.bridgeHost || '').trim(),
    applicationKey: String(source.hueApplicationKey || source.hueUsername || '').trim(),
    certificateFingerprint: String(source.certificateFingerprint || '').trim(),
    bridgeId: String(source.bridgeId || '').trim(),
    log: null,
  });
}

function publicLight(light) {
  return {
    id: light.id,
    id_v1: light.id_v1 || '',
    name: light.name || light.id,
    archetype: light.archetype || '',
    ownerId: light.owner?.rid || '',
    ownerType: light.owner?.rtype || '',
    serviceId: Number.isFinite(light.serviceId) ? light.serviceId : null,
    serviceName: light.serviceName || light.name || light.id,
    serviceArchetype: light.serviceArchetype || '',
    serviceFunction: light.serviceFunction || '',
    serviceAssociation: light.serviceAssociation || '',
    on: Boolean(light.state?.on),
    features: {
      dimming: Boolean(light.features?.dimming),
      colorTemperature: Boolean(light.features?.colorTemperature),
      color: Boolean(light.features?.color),
    },
  };
}

function publicFixture(fixture) {
  return {
    id: fixture.id,
    name: fixture.name || fixture.id,
    archetype: fixture.archetype || '',
    product: fixture.product || {},
    multiService: Boolean(fixture.multiService),
    lightServiceCount: Number(fixture.lightServiceCount || fixture.lightServices?.length || 0),
    unresolvedOwner: Boolean(fixture.unresolvedOwner),
    lightServices: (fixture.lightServices || []).map(publicLight),
  };
}

(async () => {
  const { HomebridgePluginUiServer, RequestError } = await import('@homebridge/plugin-ui-utils');

  class MotionGuardUiServer extends HomebridgePluginUiServer {
    constructor() {
      super();
      this.onRequest('/discover-lights', this.discoverLights.bind(this));
      this.onRequest('/bridge-health', this.bridgeHealth.bind(this));
      this.onRequest('/ring-diagnostics', async () => readRingDiagnostics(this.homebridgeStoragePath));
      this.onRequest('/ring-setup-status', async () => ringSetupStatus(this.homebridgeStoragePath));
      this.onRequest('/ring-enroll', async payload => {
        // Never reflect credential input or upstream errors into the UI/log.
        const status = ringSetupStatus(this.homebridgeStoragePath);
        if (status.credential !== 'missing') throw new RequestError('A credential already exists or cannot be read. Existing credentials are never replaced here.');
        if (status.client !== 'installed') throw new RequestError('Install the supported optional Ring client first.');
        if (typeof payload?.token !== 'string' || payload.token.length > 100000) throw new RequestError('Invalid credential input.');
        try { enroll(this.homebridgeStoragePath, payload.token.trim()); }
        catch { throw new RequestError('Enrollment failed. Check the setup status and local storage permissions.'); }
        return ringSetupStatus(this.homebridgeStoragePath);
      });
      this.onRequest('/discover-sources', async payload => {
        try {
          const cached = await discoverSources(this.homebridgeStoragePath);
          const ring = payload?.ringProviderEnabled === true ? readRingInventory(this.homebridgeStoragePath) : { devices: [] };
          const result = { ...cached, devices: [...(cached.devices || []), ...ring.devices] };
          if (!payload?.bridgeHost || !payload?.hueApplicationKey || !payload?.bridgeId || !payload?.certificateFingerprint) return result;
          const client = buildClient(payload);
          try {
            const direct = await client.getMotionSources();
            return { ...result, devices: [...(result.devices || []), ...direct] };
          } catch (error) {
            return { ...result, hueWarning: safeMessage(error) };
          } finally {
            client.stopEventStream();
          }
        } catch (error) { throw new RequestError(safeMessage(error)); }
      });
      this.ready();
    }

    async getInventory(payload) {
      let client;
      try {
        client = buildClient(payload);
        const inventory = await client.getDeviceInventory();
        const lights = Object.values(inventory.lights)
          .map(publicLight)
          .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
        const fixtures = (inventory.fixtures || []).map(publicFixture);
        return {
          online: true,
          checkedAt: new Date().toISOString(),
          lightCount: lights.length,
          fixtureCount: fixtures.length,
          multiServiceFixtureCount: fixtures.filter((fixture) => fixture.multiService).length,
          lights,
          fixtures,
        };
      } catch (error) {
        throw new RequestError(safeMessage(error));
      } finally {
        client?.stopEventStream();
      }
    }

    async discoverLights(payload) {
      return await this.getInventory(payload);
    }

    async bridgeHealth(payload) {
      const result = await this.getInventory(payload);
      return {
        online: result.online,
        checkedAt: result.checkedAt,
        lightCount: result.lightCount,
        fixtureCount: result.fixtureCount,
        multiServiceFixtureCount: result.multiServiceFixtureCount,
      };
    }
  }

  return new MotionGuardUiServer();
})().catch((error) => {
  console.error(`MotionGuard for Hue UI server failed: ${safeMessage(error)}`);
  process.exitCode = 1;
});

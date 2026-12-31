# Getting started

[Documentation home](../README.md) · [Motion sources](motion-sources.md) · [Configuration](configuration.md)

This guide describes the 0.9.0 candidate. Users of v0.8.3 should retain their existing Apple Home routing or follow the [upgrade guide](upgrade-and-rollback.md) after a suitable version is available.

## 1. Install

Use the Homebridge Plugins screen to search for **MotionGuard for Hue** (package: `homebridge-hue-motion-restore`). Install the published stable release unless intentionally testing a specific candidate. If using a container, use its normal plugin installation mechanism rather than installing onto the host.

For native installations, use the Node/npm environment and plugin storage used by Homebridge. The candidate has been tested with Homebridge 2.5.1 and Node 22, 24 and 26. Enable a child bridge when appropriate for your installation. Do not pair the same plugin twice.

## 2. Securely pair your Hue Bridge

Find the Hue Bridge's private IP address in your router or Hue application. From the installed plugin directory, using the Homebridge Node environment:

```bash
npm run hue-link -- 192.168.1.25
```

Replace the example address with your bridge address. Verify the displayed identity against your physical bridge before accepting it. Press the physical link button and then Enter. The utility prints the new application key and SHA-256 certificate fingerprint to your terminal. Keep that output private; do not include it in screenshots or support requests.

In **Plugins → MotionGuard for Hue → Settings → Hue Bridge**, enter the host, bridge ID, fingerprint and application key. Use a trusted local or HTTPS administrator session. Review and explicitly save credential changes. Discover / Refresh Lights verifies the pinned connection and retrieves the controllable inventory.

Existing users should retain their current working Hue credentials. A certificate mismatch is a security check, not a reason to disable validation; verify the hardware identity before pairing again.

## 3. Create a lighting zone

Open **Zones → Add Zone**. Give the zone a descriptive name and select its physical fixtures or individual light services. Prefer discovered service IDs when names are ambiguous. A disabled, empty zone may be staged for future hardware.

Choose a motion color mode:

- Bright White: configured motion brightness and white temperature.
- Preserve Existing Color: keep the current or remembered supported color while applying the motion brightness.

Set a restoration delay (90 seconds by default) and review Night Only. New UI zones default to Preserve Existing Color; legacy zones without a mode retain Bright White. For a first daytime test, use Normal mode and disable Night Only on the test zone.

## 4. Add a motion source

Open **Sources → Add Source**, discover a device or create a manual Apple Home source, and assign at least one enabled zone with lights. Follow the [provider-specific instructions](motion-sources.md). An existing zone trigger can also be used directly from Apple Home.

Save the configuration, check the save status and restart the child bridge. Discovery alone does not activate a source.

## 5. Verify behavior

Set a known color and brightness in Hue, trigger a single motion event and confirm only the expected lights change. Allow the restore delay to pass without further motion or manual adjustments. Verify the original color, brightness and on/off state. Repeat with a second zone if applicable.

Use Diagnostics and Homebridge logs to compare source delivery, routing, Hue writes and restoration. If something is wrong, see [Troubleshooting](troubleshooting.md). Never post credentials, pairing codes or a full configuration.

<p align="center">
  <img src="branding/banner.png" alt="MotionGuard for Hue" width="100%">
</p>

<p align="center">
  <strong>Low-latency, state-preserving motion lighting for Philips Hue through Homebridge and Apple Home.</strong>
</p>

<p align="center">
  <a href="https://github.com/Tupling/homebridge-motionguard-hue/actions/workflows/ci.yml"><img alt="CI" src="https://github.com/Tupling/homebridge-motionguard-hue/actions/workflows/ci.yml/badge.svg"></a>
  <a href="https://github.com/homebridge/plugins/wiki/Certified-by-Homebridge"><img alt="Homebridge certification (published stable version)" src="https://img.shields.io/endpoint?url=https://raw.githubusercontent.com/homebridge/plugins/latest/assets/badges/homebridge-hue-motion-restore.json&amp;style=flat"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue.svg"></a>
  <img alt="Homebridge 2.x" src="https://img.shields.io/badge/Homebridge-2.x-491F59">
  <img alt="Node >=22 <27" src="https://img.shields.io/badge/Node-22--26-339933">
  <img alt="Hue API v2" src="https://img.shields.io/badge/Hue%20API-v2-00AEEF">
  <a href="https://www.npmjs.com/package/homebridge-hue-motion-restore"><img alt="Published npm version" src="https://img.shields.io/npm/v/homebridge-hue-motion-restore"></a>
</p>

# MotionGuard for Hue

**Motion lighting that respects the scene you already have.** Use Philips Hue lights for motion-triggered visibility without permanently replacing your normal colors, brightness or schedules.

> Release status: this branch documents the 0.9.0 candidate. The published stable version is separate; candidate features are not necessarily available in v0.8.3. Install the stable release through Homebridge unless you intentionally want to evaluate a published prerelease. The certification badge represents the published version, not approval of this candidate.

[Get started](docs/getting-started.md) · [Configure motion sources](docs/motion-sources.md) · [Configuration reference](docs/configuration.md) · [Upgrade safely](docs/upgrade-and-rollback.md) · [Troubleshooting](docs/troubleshooting.md)

## How it works

1. A supported motion source sends an event.
2. MotionGuard captures the current state of the selected Hue light services.
3. Only the assigned zones receive the configured motion override.
4. Further motion can extend the restoration timer, subject to the maximum override duration.
5. MotionGuard restores the saved state when motion ends or the deadline is reached, subject to manual-change protection and bridge availability.

```mermaid
flowchart LR
    A[Apple Home automation] --> R[Motion source routing]
    B[Direct Hue sensor] --> R
    C[Optional Direct Ring] --> R
    R --> Z[Assigned lighting zones]
    Z --> S[Capture original state]
    S --> M[Apply motion lighting]
    M --> T[Independent restoration timers]
    T --> O[Restore saved state]
```

For example, a garage camera can activate two driveway lights while a doorbell activates a porch spotlight. Each zone keeps its own snapshot and timer. Your existing sunset scene returns after the override.

## Capabilities in 0.9.0

| Capability | Description |
| --- | --- |
| State-preserving motion | Restore supported on/off, brightness, XY color and white temperature |
| Independent zones | Route one source to one or more zones, with separate timers and settings |
| Color behavior | Bright White or Preserve Existing Color |
| Device-aware discovery | Select Hue fixtures or individual light services |
| Low-latency control | Live Hue event cache, persistent HTTPS connections and parallel light writes |
| Restart recovery | Recover saved active overrides and original deadlines |
| Manual-change protection | Avoid overwriting verified changes made during an override |
| Apple Home controls | Compact, Minimal, Standard and Advanced profiles |
| Direct sources | Local Hue motion events; optional Ring cloud motion |
| Diagnostics | Local status, timing logs and optional passive Ring event reconciliation |

## Requirements

- Homebridge 2.x; Node.js >=22 and <27. Automated qualification targets Node 22, 24 and 26.
- A compatible Philips Hue Bridge with API v2, reachable at a private or link-local IP address.
- A Hue application key and verified certificate identity.
- At least one Hue light and a supported source of motion events.

Apple Home routing requires an Apple Home automation. Direct Hue routing does not. Direct Ring is optional, requires separate enrollment and Internet access, and remains a beta integration. Hue and Apple Home routing do not require Ring credentials.

## Quick start

1. Search **MotionGuard for Hue** or `homebridge-hue-motion-restore` in Homebridge Plugins and install the stable version. For candidate testing, install only an explicitly selected published version or qualified package.
2. Pair the Hue Bridge with the included secure pairing utility, or retain an existing pairing.
3. Open the plugin settings, verify the bridge, discover lights and create a zone.
4. Assign a motion source and configure its target zones. Choose color behavior, brightness and restoration delay.
5. Save, restart the MotionGuard child bridge and perform a physical motion/restoration test.

See the [step-by-step setup guide](docs/getting-started.md) and [source setup guide](docs/motion-sources.md).

## Motion source options

| Source | Event path | Setup |
| --- | --- | --- |
| Apple Home | Automation turns on a MotionGuard trigger | Compatible sensor or camera exposed to Apple Home |
| Hue | Direct Hue Bridge motion event | Discover a supported local motion sensor |
| Ring (beta) | Direct Ring cloud push notification | Pinned optional client and dedicated Ring enrollment |

Use a single route for each intended event/zone combination. Connecting both direct and Apple Home paths to the same zone may create extra pulses.

### Experimental Direct Ring preview

Direct Ring is the optional 0.9.0 beta integration. See [Ring setup](docs/motion-sources.md#direct-ring-beta) for enrollment, routing, status interpretation and limitations. No separate Ring plugin or Apple Home automation is required for direct Ring routes.

## Documentation

| Guide | Topics |
| --- | --- |
| [Getting started](docs/getting-started.md) | Installation, secure Hue pairing, first zone |
| [Motion sources](docs/motion-sources.md) | Apple Home, direct Hue, Ring enrollment |
| [Configuration reference](docs/configuration.md) | Profiles, defaults, modes and recovery behavior |
| [Upgrade and rollback](docs/upgrade-and-rollback.md) | Stable migration, backup and safe rollback |
| [Troubleshooting](docs/troubleshooting.md) | Connection status, missed motion, restore failures |
| [Security policy](SECURITY.md) | Trust boundaries, credentials, privacy and reporting |
| [Release notes](docs/release-notes-0.9.0.md) | Candidate changes and known limitations |
| [Changelog](CHANGELOG.md) | Version history |
| [Release qualification](docs/release-qualification.md) | Maintainer release gates and test evidence |

## Security and limitations

Hue commands use pinned TLS and local bridge identity checks; no plaintext fallback is provided. Direct Ring uses an optional, pinned NPM client and a separate credential in private Homebridge storage. History observation is opt-in, read-only and never triggers lighting. The runtime plugin opens no extra inbound listener.

State restoration depends on the supported light capabilities, the availability of Hue and the manual-change policy. Gradient segments, effects and other advanced metadata are not included in the exact-state restoration promise. Discovery and attached subscriptions do not guarantee live motion delivery. MotionGuard is not a monitored security system or a substitute for life-safety equipment.

## Development and support

```bash
npm ci
npm run check
npm test
npm audit --omit=dev --audit-level=high
```

Use [GitHub Issues](https://github.com/Tupling/homebridge-motionguard-hue/issues) for reproducible defects and feature requests. For suspected vulnerabilities, follow the private reporting instructions in [SECURITY.md](SECURITY.md). Never include credentials or unredacted Homebridge backups in an issue.

[Contributing](CONTRIBUTING.md) · [GitHub Actions](https://github.com/Tupling/homebridge-motionguard-hue/actions) · [MIT License](LICENSE) · [Support development](https://paypal.me/daletupling)

---

<p align="center"><img src="branding/nine3-digital-logo.jpg" alt="Nine 3 Digital, LLC" width="300"></p>

<p align="center">Published by <strong>Nine 3 Digital, LLC</strong> · Maintained by Dale Tupling</p>

MotionGuard for Hue is an independent Homebridge project and is not affiliated with or endorsed by Signify/Philips Hue, Apple, or Ring/Amazon. The compatibility package name and platform alias remain `homebridge-hue-motion-restore` and `HueMotionRestore`.

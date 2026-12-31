# Changelog

## 0.9.0-beta.1 (release qualification)

- Freeze alpha functionality and commit the integrated Ring dependency shrinkwrap.
- Require strict locked installations, package inclusion checks and cross-platform integrated client export qualification.
- Keep prerelease publication on the next dist-tag, separate from the stable latest tag.
- Added stable migration and real Homebridge lifecycle qualification, bounded Ring recovery transitions and token validation, and Hue stream/error hardening.
- Refined overview and diagnostics into balanced responsive grids, placed configured sources before collapsed discovery, and clarified configuration versus verified runtime status.
- Initial physical restore and restart recovery passed on the deployed beta; network interruption, extended reliability, and final UI acceptance remain release gates.

## 0.9.0-alpha.14.3 (development preview)

- Declared pinned Ring client as a conventional optional NPM dependency and replaced the private-storage module loader with a fixed package import.
- Preserved existing enrollment and reliability storage; missing optional client leaves other providers usable.
- Added package-resolution regression coverage and normal-install qualification. Lockfile generation and integrated package qualification remain release gates.

## 0.9.0-alpha.14.2 (development preview)

- Refined zone cards with consistent spacing, assigned light counts, configured color mode and restore delay, and source route summaries.
- Moved ordering and shared controller compatibility controls into expanded settings; ordering does not set motion priority.
- Moved destructive zone actions inside configuration and simplified autosave feedback and restart guidance.
- No runtime, zone identity, or routing changes. Live UI regression testing pending.

## 0.9.0-alpha.14.1 (development preview)

- Added Overview dashboard and automatic local Ring connection status; distinguishes recent API success from attached subscriptions and stale runtime snapshots.
- Moved detailed diagnostics to a dedicated tab and collapsed advanced diagnostics by default.
- Added compact expandable source cards and automatic local snapshot refresh while visible. No new Ring cloud polling or lighting engine changes.
- Existing configurations and credentials are preserved. Browser rendering and upgrade testing remain pending.

## 0.9.0-alpha.14 (development preview)

- Added graphical Ring setup status and dedicated refresh-token enrollment; existing credentials cannot be overwritten.
- Added atomic no-clobber enrollment and redacted status tests. No credential returned to the browser or written into plugin config.
- Added preview setup documentation and official stable-version certification badge.
- Automatic dependency installation and interactive Ring password/MFA authentication are deliberately not implemented; certification and dependency packaging remain release gates.

## 0.9.0-alpha.13 (development preview)

- Added bounded direct Ring session recovery for terminal camera subscription failures only; inactive cameras and history mismatches never initiate reconnects.
- Added recovery cooldown, attempt cap, serialized session teardown, stale callback guards and fail-closed session transition handling. Lighting and restoration remain independent.
- Added recovery status diagnostics and regression tests. Live fault-injection and certification checks remain pending.

## 0.9.0-alpha.12.1 (development preview)

- Added opt-in persistent aggregate Ring event reconciliation statistics, rolling and cumulative comparisons, and observed history age summaries.
- Added bounded approximate P95 age buckets and atomic private checkpoints; no event payloads or event IDs stored in the archive.
- Preserved immediate push-driven lighting and independent restoration. History remains diagnostic only; no automatic reconnection or history-based lighting activation.
- Direct Ring remains experimental and requires separate enrollment and the pinned optional client. Public stable release pending regression, installation, migration and certification checks.

## 0.8.4 (proposed)

- Added a per-zone Motion Color Mode (Preserve Existing Color or Bright White) in Homebridge configuration.
- Preserves a light's last XY/CT color through a motion event, including when the light starts off.
- Corrected Hue API v2 event-stream color-mode tracking using the mirek_valid flag when both XY and remembered white temperature are present.
- Added color-aware restore protection and a single authoritative Hue Bridge read when cached states disagree before skipping restoration.
- Added regression tests for color preservation, manual changes, event cache updates, and configuration compatibility.
- Existing zones retain Bright White until explicitly changed; newly added zones default to Preserve Existing Color.
- Preserved existing HomeKit UUIDs, TLS security, live-state caching, and parallel light writes.

## 0.8.3

- Refreshed bundled MotionGuard banner and icon artwork with the approved high-resolution branding set.
- Removed extra badge/app-icon files so the package ships only the MotionGuard banner and icon assets used for presentation.
- No Hue runtime, restore, zone identity, or automation behavior changes.

## 0.8.2

- Fixed HomeKit/HAP accessory-name warnings by replacing the Unicode MotionGuard zone separator with an ASCII-safe hyphen.
- Added HomeKit name sanitization for generated zone accessory names so copied punctuation or symbols in zone names do not prevent accessories from being added to Apple Home.
- No Hue runtime, restore, zone identity, or automation behavior changes.
- Added Nine 3 Digital, LLC publisher metadata and repository branding assets.

## 0.8.1

- Removed the experimental Direct Ring provider and `ring-client-api` dependency after npm audit reported high-severity findings in its transitive WebRTC/IP dependency chain.
- Retained persistent Hue connections, Hue API v2 live-state caching, parallel motion writes, parallel restore, and performance timing logs.
- Preserved all existing Apple Home Motion Trigger identities and zone configuration compatibility.
- Configuration UI removes stale Direct Ring credentials/settings when the plugin configuration is next saved.


## 0.8.0

- Added a low-latency Hue path with persistent pinned-TLS connections.
- Added Hue API v2 event-stream state caching so motion snapshots normally avoid a bridge GET.
- Changed motion activation and restore writes to run concurrently instead of sleeping 110 ms per light.
- Added per-trigger performance timing logs.
- Added optional Direct Ring Fast Trigger using a dedicated Ring refresh token and per-zone camera mappings.
- Preserved existing Apple Home Motion Trigger services and stable accessory identities as the fallback/parallel trigger path.
- Added persistent handling of Ring refresh-token rotation in Homebridge accessory context.

## [0.7.1] - 2026-09-28

### Changed
- Reworked Apple Home presentation to one MotionGuard controller accessory per zone while preserving each zone's existing Motion Pulse accessory UUID.
- Added HomeKit exposure profiles: Minimal, Standard (recommended), and Advanced.
- Removed brightness, color temperature, delay presets, security-mode switches, and other configuration clutter from the default Apple Home experience.
- Added per-zone Enabled, Pause, Night Only, Motion Trigger, and Override Active controls in the Standard profile.
- Added Protect Manual Changes, Test, and Restore Now to the Advanced profile.
- Pause is now per-zone and its duration is configurable from 5 minutes to 24 hours.
- Migrates legacy global accessory state and active-override recovery data into the primary zone controller, then removes the obsolete global HomeKit settings accessory.
- Added Homebridge UI fields for global brightness, white temperature, restore delay, Night Only default, manual-change protection, operating mode, HomeKit exposure profile, and Pause duration.

### Compatibility
- Package/platform IDs remain unchanged.
- Existing Motion Pulse accessory identities are retained, so existing Apple Home motion automations should stay attached.
- Existing v0.7.0 Hue device/multi-service support and exact-state restore behavior remain intact.

## [0.7.0] - 2026-09-28

### Added
- Device-aware Hue API v2 discovery that groups `light` services under their owning physical Hue `device`.
- Generic multi-service fixture support for dual-zone and future multi-light Hue fixtures without hard-coding a product model.
- Whole-fixture selection plus individual light-service selection in the Homebridge custom UI.
- Optional per-light-service motion brightness and color-temperature overrides keyed by stable Hue v2 light-service UUID.
- Device Inspector showing device UUID, model/firmware metadata, service IDs, service names, and light-service UUIDs.
- Runtime timezone, sunrise, sunset, and current Night Only diagnostic logging at startup.
- Multi-service fixture unit tests and configuration migration coverage.

### Compatibility
- Existing package/platform IDs remain `homebridge-hue-motion-restore` / `HueMotionRestore`.
- Existing zones and HomeKit Motion Pulse accessory identities are preserved.
- Existing single-service fixtures continue to use the same snapshot, override, manual-change protection, and exact-restore path.
- v0.7.0 has API-model test coverage for dual-service fixtures; physical Dymera hardware validation is still required before public release.

## [0.6.1] - 2026-09-26

- Added official GitHub repository metadata.
- Added PayPal funding metadata and GitHub funding configuration.
- Added public release documentation and branding URLs.
- No motion-lighting runtime behavior changes from v0.6.0.

All notable changes to MotionGuard for Hue are documented here.

## 0.6.0 - 2026-09-27

### Added
- Public GitHub/npm project metadata.
- Absolute GitHub-hosted branding URLs alongside bundled local branding assets.
- GitHub Actions CI for supported Node LTS releases.
- Security, contribution, and issue-reporting documentation.

### Changed
- Public product branding remains **MotionGuard for Hue** while the compatibility package/platform IDs remain `homebridge-hue-motion-restore` and `HueMotionRestore`.
- Engine declarations target Homebridge 2.x and current supported Node LTS releases.

### Unchanged
- Motion snapshot/restore behavior, dynamic zones, secure Hue pairing, TLS pinning, per-zone test/status, restart recovery, and HomeKit accessory identities.

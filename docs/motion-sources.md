# Motion sources and routes

[Documentation home](../README.md) · [Getting started](getting-started.md) · [Troubleshooting](troubleshooting.md)

Sources identify where motion originates; zones identify the lights and behavior. A source can target several zones, and an existing zone trigger remains available for compatibility. Keep source and zone IDs stable; renaming is not the same as deleting and recreating.

## Apple Home

Create a manual source or select a cached Homebridge motion device under **Sources → Add Source**. Select its target zones, save and restart.

In Apple Home, create an automation using **A Sensor Detects Something**, select the relevant sensor and event, and set the matching MotionGuard Source switch to ON. Alternatively, target the existing zone's Motion Trigger switch. Do not add an OFF action; MotionGuard resets the momentary switch.

Cached motion, doorbell, contact and occupancy services may be discovered, but discovery does not subscribe to their events. Choose the appropriate Apple Home automation for the service and verify it physically. Changes to target zones can be made in MotionGuard without recreating a source automation. Removing a source or changing profiles can remove associated services or accessories.

## Direct Hue

Discover devices using the configured Hue Bridge. Select a supported direct Hue motion resource, assign target zones, save and restart. MotionGuard accepts valid positive motion updates from the bridge event stream. No Apple Home automation is needed for this route. Verify the device appears in the discovered inventory and physically test delivery.

## Direct Ring (beta)

Direct Ring receives cloud notifications through the optional pinned `ring-client-api@15.0.1` dependency. Normal plugin installation attempts to install it; if unavailable, use Hue or Apple Home routing instead. This is an independent integration, subject to upstream Ring API and network changes.

### Enrollment

1. Generate a dedicated refresh token using the upstream Ring client authentication utility, following its current instructions and MFA requirements. Do not reuse another plugin's token. See [upstream project](https://github.com/dgreif/ring).
2. Open **Sources → Ring → Manage connection** from a trusted local or HTTPS Homebridge administrator session.
3. Verify the supported client is installed. If no credential exists, enter the dedicated token and enroll it.
4. Open **Settings**, enable Direct Ring, save and restart the child bridge. Enrollment alone does not authenticate or verify motion delivery.
5. Return to Sources, discover devices, select a Ring camera and assign its zones. Save and restart again.
6. Trigger motion and check the lights and diagnostics. Do not route the same motion event through an additional Apple Home automation unless intentional.

The token is stored in a provider-owned private file below Homebridge storage, not in config.json. Rotation is handled by the client/provider. Existing credentials cannot be overwritten in the UI. Disable and restart the provider before intentional credential replacement or retirement; revoke the dedicated session using Ring account controls. Keep backups private. There is no in-app password/MFA flow, account revocation or automatic dependency installer.

### Connection indicators

| Indicator | Interpretation |
| --- | --- |
| Disabled | Direct Ring disabled in configuration |
| Setup required / Not enrolled | Optional client or dedicated credential missing |
| Ready | Subscriptions attached; current cloud connectivity unverified |
| Connected | Recent successful history API request; push delivery still not guaranteed |
| Recovering | A terminal subscription failure initiated a bounded transition |
| Degraded / Authentication issue | Review subscription, history or recovery status |
| Unknown | Snapshot unavailable or stale |

Configuration status is not runtime availability; save and restart before comparing the two.

### Optional history reconciliation

Enable **Observe Ring event history** in Settings and restart to compare recorded motion with push events. This uses periodic read-only requests, not video downloads. It never triggers lights or reconnects a session simply because a camera is quiet. Counts include rolling and cumulative observations; potential misses are diagnostic indicators, not definitive evidence of lost lighting events. Rate limits and authentication failures suspend or delay polling. Disabling history does not disable direct motion.

## Multiple zones and duplicate routes

A source can target several independent zones. Each zone maintains its own timer and state. Shared light services are protected against overlapping snapshot ownership. Avoid parallel direct and Apple Home routes for the same event/zone unless deliberately required. A configured route is not proof of a reachable device.

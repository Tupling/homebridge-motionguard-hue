# Configuration reference

[Documentation home](../README.md) · [Motion sources](motion-sources.md) · [Upgrade and rollback](upgrade-and-rollback.md)

The custom Homebridge UI is the preferred configuration editor. Changes autosave except where explicit credential review is required. Check the save status and restart the child bridge to apply changes. Do not edit configuration files while the UI is saving.

## Global defaults and zone overrides

| Setting | Default | Supported range / behavior |
| --- | --- | --- |
| Motion brightness | 100% | 1–100% |
| White temperature | 200 mirek | 153–500; lower is cooler |
| Restore delay | 90 seconds | 5–3600 seconds |
| Maximum override | 600 seconds | 60–7200 seconds |
| Night Only | Off | Uses local sunrise/sunset; requires valid coordinates when active |
| Protect Manual Changes | On | Verify expected motion state before restoration |
| Pause duration | 60 minutes | 5–1440 minutes, exposed profiles |
| Operating mode | Normal | Normal, Night, Away, Party |
| Apple Home profile | Standard | Compact, Minimal, Standard, Advanced |
| Direct Ring / history | Off | Separate opt-in settings |

Zone settings override inherited global motion behavior; supported individual light services can have their own brightness and white-temperature overrides. Existing zones default to Bright White; newly created UI zones use Preserve Existing Color. Away mode forces motion brightness to 100%, including per-light overrides. Night Only without valid coordinates blocks affected automatic triggers.

## Operating modes

| Mode | Behavior |
| --- | --- |
| Normal | Honors configured Night Only and motion settings |
| Night | Bypasses Night Only; configured brightness retained |
| Away | Bypasses Night Only and uses 100% motion brightness |
| Party | Blocks automatic motion and requests restoration of active overrides |

## Apple Home exposure

| Profile | Zone services |
| --- | --- |
| Compact | Motion Trigger only |
| Minimal | Motion Trigger, Enabled, Pause |
| Standard | Minimal plus Night Only and Override Active |
| Advanced | Standard plus Protect Manual Changes, Test and Restore Now |

Configured Apple Home source switches remain separate. Changing profiles can remove services used by automations. Compact configuration owns hidden controls and clears cached pause state; Minimal uses configured/default hidden global controls and Night Only. Explicit configured values may take precedence over cached state. Before upgrading or changing profiles, copy desired settings into the UI and review automations. Standard and Advanced retain exposed controls subject to configuration reconciliation.

## Restoration behavior

The first override captures original supported light state and expected motion state. Repeated motion extends the restoration deadline within the maximum duration, without replacing the original snapshot. Persisted deadlines survive a restart. If Hue cannot verify current state with manual-change protection enabled, restoration may be deferred and retried. Verified external changes can be protected instead of overwritten. Shared services are owned by only one active zone at a time.

## Identity and legacy configuration

Do not change a zone ID or source ID solely to rename it. The platform alias is `HueMotionRestore`. The legacy top-level `lights` list remains supported; conversion to managed zones retains the legacy trigger identity when the conversion procedure is followed. Only one zone may preserve that identity. The primary zone hosts shared settings state; do not change primary ownership during an active override.

The canonical configuration definition is [config.schema.json](../config.schema.json).

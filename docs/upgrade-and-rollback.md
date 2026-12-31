# Upgrade and rollback

[Documentation home](../README.md) · [Configuration](configuration.md) · [Troubleshooting](troubleshooting.md)

## Before upgrading from v0.8.3

The package and platform names are unchanged. Preserve the Homebridge storage directory, Hue pairing, cached accessories, persist data and existing zone IDs. Do not remove/re-pair the child bridge as a routine upgrade step.

Wait until active lighting overrides have ended. Record the installed version and configuration, including settings that previously existed only in cached Apple Home controls. In particular, 0.9.0 Minimal and Compact profiles use configured values or defaults for hidden global settings. Cached brightness/delay values without explicit configuration can revert to 100%/90 seconds. Night Only also follows configuration/defaults in these profiles. Existing zones without a color mode retain Bright White. Changing exposure profiles may remove HomeKit services used by automations.

Create a protected backup with Homebridge stopped, or use a supported consistent backup method appropriate for your platform. Include config.json, accessories, persist, and motionguard-ring if present. Record package installation and dependency metadata, including the previous version/artifact. Backups contain secrets; store them with restricted permissions and never attach them to issues.

## Upgrade procedure

1. Install the intended published version using Homebridge's plugin manager. For development candidates, use a qualified tarball in the installation's normal plugin location.
2. Retain the existing configuration. Do not regenerate Hue credentials unless necessary.
3. Review settings, especially brightness, delay, Night Only, color mode and the chosen profile. Leave Direct Ring disabled if not needed.
4. Restart the child bridge and check startup, accessory identities and Hue connectivity.
5. Test the existing Apple Home automation and each configured source. Verify all affected lights restore their original supported state.
6. Check logs for errors and record the installed version.

Published v0.8.3 migration is covered by simulated accessory-cache tests; real Apple Home upgrade continuity is still a release qualification item. Do not assume that all profile changes or deletions are reversible automatically.

## Rollback

If an upgrade fails, disable or stop the affected child bridge before replacing files. Restore the lights manually if an active override cannot finish. Reinstall the recorded previous version using the same installation method. If necessary, restore the matching pre-upgrade Homebridge configuration and accessory/persist backup while stopped. Preserve ownership and permissions.

Do not blindly restore an older Ring token after rotation: it may already be invalid. Keep the current valid dedicated token securely or re-enroll if required. Downgrading to a version without direct Ring requires retaining or restoring the prior Apple Home automation path.

Verify startup and accessory identity, then test motion and restoration. Never remove the entire Homebridge storage directory as a troubleshooting shortcut. For a full-host restore, follow your Homebridge platform's backup procedures.

## Native Linux example

Use these paths only if they match your installation. A Homebridge UI-managed installation may have a different plugin directory. Stop the service before a manual package replacement; restart after verifying the installed version. Avoid global installation into an unrelated Node environment.

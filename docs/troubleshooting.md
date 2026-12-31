# Troubleshooting

[Documentation home](../README.md) · [Motion sources](motion-sources.md) · [Upgrade and rollback](upgrade-and-rollback.md)

Start by checking the installed version, the save status and the last child-bridge restart. Test a single source and zone before changing several settings at once.

| Symptom | Check / action |
| --- | --- |
| Hue check failed | Verify private IP, bridge power/network, application key and pinned identity |
| Certificate mismatch | Verify physical bridge identity; securely re-pair only if legitimate |
| No motion activation | Confirm source event, enabled route, assigned enabled zone and selected lights |
| Motion works only at certain times | Review Night Only, coordinates, Pause and Operating Mode |
| Apple Home source does nothing | Check automation targets the correct MotionGuard switch and sets it ON |
| Ring Ready but no motion | Attached subscriptions do not guarantee push delivery; test motion and review logs |
| Ring Setup required | Check the optional supported dependency and separate enrollment |
| Ring auth rejected | Review dedicated credential; do not reuse another plugin's token |
| Restore delayed | Reconnect Hue and inspect deferred restore/retry logs |
| Light not restored | Check manual-change protection, skipped/failed writes and shared-zone ownership |
| Unexpected bright white | Check zone Motion Color Mode; use Preserve Existing Color if desired |
| Incorrect duration/brightness after upgrade | Review explicit settings and hidden-control precedence |
| Missing Apple Home services | Review exposure profile and stable zone/source IDs |

## Diagnose the event path

Read logs in Homebridge UI. On native installations where the log file exists, a useful local command is:

```bash
sudo tail -n 300 /var/lib/homebridge/homebridge.log |
  grep -Ei 'Hue Motion Restore|MotionGuard|recover|restore|override'
```

Alternatively use the logging mechanism for your Homebridge installation. Look for source receipt, zone capture/application, restoration and failure/skip messages. Performance timings describe plugin processing and Hue API writes, not total camera-to-light latency. History counts and successful API writes are not proof of physical activation.

## Recovery

A brief Ring network interruption may recover inside the upstream client without incrementing MotionGuard's recovery counter. A confirmed terminal subscription failure may start bounded recovery with increasing delays. A failed or timed-out teardown suspends replacement; restart only after reviewing configuration and connectivity. Quiet cameras and history mismatches do not initiate recovery.

During Hue loss, restore may be deferred while the original state is retained. Reconnect the bridge, inspect retry behavior and verify physical restoration. If lights remain overridden and immediate normal lighting is needed, restore them manually using Hue; avoid deliberately changing lights during a controlled restoration test.

## Reporting a defect

Include the plugin, Homebridge and Node versions; source provider; sanitized relevant timestamps; expected versus actual behavior; and whether the issue reproduces after a controlled test. Include relevant counters or redacted logs, not raw private files. Remove account/device identifiers, IPs, location, pairing codes, application keys, tokens and raw notification payloads before sharing. Report suspected vulnerabilities privately using [SECURITY.md](../SECURITY.md).

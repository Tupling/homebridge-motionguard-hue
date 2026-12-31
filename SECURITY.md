# Security Policy

## Reporting a vulnerability

Please do **not** open a public GitHub issue for a suspected security vulnerability.

Use GitHub's private vulnerability reporting feature for this repository when available. If private reporting is unavailable, contact Nine 3 Digital, LLC or the maintainer through the GitHub profile linked in this repository and avoid including credentials, Hue application keys, HomeKit setup codes, or private network details in public posts.

## Security model

MotionGuard for Hue is designed to operate locally:

- runtime Hue traffic is HTTPS only;
- the configured Hue TLS certificate fingerprint is pinned;
- Hue Bridge identity is checked;
- the Hue application key is sent only to the configured private/link-local Hue Bridge;
- the runtime plugin opens no additional inbound network listener;
- there is no analytics or intentional telemetry;
- custom-UI light discovery runs through Homebridge's local plugin UI helper.

A Homebridge host, Apple Home environment, router, Hue Bridge, or third-party motion-source plugin can still affect the overall security boundary. Keep those components updated and do not expose Homebridge administration ports directly to the public internet.

## Dependency hygiene

MotionGuard v0.8.2 does not bundle a direct Ring client. The experimental v0.8.0 Direct Ring path was removed after npm audit surfaced high-severity findings in its transitive WebRTC/IP dependency chain.

## Development preview: optional Ring provider

The 0.9.0 development package declares the exact optional Ring client version through NPM. It uses a fixed package import, not executable modules from the private credential directory. Ring cloud traffic is opt-in at runtime. Separate credentials and aggregate diagnostics remain in the existing local private storage. Qualification must cover actual normal package installation and its resolved production tree, not just an isolated client install. No custom installer or automatic credential migration is included.

## Beta resilience controls

Ring refresh tokens are validated before rotation writes. A failed or timed-out teardown suspends recovery; a timeout is never permission to create a second session. History authentication rejection suspends observation, while terminal subscription failure remains visible. Hue event frames and private file writes are bounded at 1 MiB. These controls are regression tested with synthetic credentials and simulated failures; live cloud behavior is a separate qualification gate.

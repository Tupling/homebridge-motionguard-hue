# Security policy

## Report a vulnerability

Do not open a public issue for a suspected vulnerability. Use [GitHub private vulnerability reporting](https://github.com/Tupling/homebridge-motionguard-hue/security) when available, or contact the maintainer through the linked GitHub profile. Provide a minimal sanitized reproduction, affected version and impact. Do not send real credentials, pairing codes, raw camera notifications or complete backups.

## Trust boundaries

MotionGuard is a Homebridge plugin, not a monitored security or life-safety system. The host, administrator UI, Hue Bridge, local network, Apple Home environment and optional Ring cloud/client are part of its trust boundary.

| Data / connection | Handling |
| --- | --- |
| Hue commands | Local private/link-local bridge, API v2 over TLS 1.2+ with pinned certificate fingerprint and bridge ID |
| Hue application key | Homebridge configuration; sent in a request header to the configured bridge |
| Ring refresh token | Separate provider-owned private file below Homebridge storage; not in plugin config.json |
| Ring cloud traffic | Opt-in runtime provider, through pinned optional client |
| History reconciliation | Separate opt-in, read-only motion history comparison; no video downloads |
| Diagnostics | Local status, aggregate counts, timestamps, source/zone identifiers and names; may reveal activity patterns |

The plugin opens no extra runtime inbound listener. The custom UI helper uses Homebridge's UI mechanism. The UI includes remote project branding and documentation links; loading these may contact GitHub. No intentional analytics or telemetry is implemented by MotionGuard; upstream services and dependencies have their own data handling.

## Credential handling

Use trusted local/HTTPS Homebridge administrator access. The interactive Hue pairing utility intentionally displays the new application key; do not capture or share its output. Verify bridge identity before enrollment; do not bypass certificate pinning. Ring enrollment validates token shape, does not overwrite existing files and does not prove account authentication. Never reuse another plugin's Ring token.

On POSIX hosts, provider storage is restricted to the service owner (0700 directory, 0600 files). Private reads and writes are bounded; credential writes use atomic replacement and rotation validates token input before persistence. If persistence fails, the direct provider stops rather than knowingly continuing with invalid stored credentials. Platform-specific filesystem and permission behavior requires separate verification.

Backups and logs may contain sensitive metadata. Restrict access, redact before sharing, and revoke dedicated Ring sessions when retiring them. Do not expose Homebridge or Hue administration services directly to the Internet.

## Dependency and recovery controls

The candidate declares exact optional Ring client and UI helper versions and includes a committed NPM shrinkwrap. CI tests actual package installation and audits the resolved production tree. A fixed package import is used; executable code is not loaded from the private credential directory.

Confirmed terminal subscription failure can initiate bounded recovery. A failed or timed-out teardown does not permit a second session; upstream operations are not forcibly canceled by the timeout. History authentication errors suspend observation; rate limits back off. Hue response and event buffers are bounded and raw error payloads are not intentionally included in logs.

These are design and test controls, not a guarantee against all vulnerabilities, upstream failures or credential disclosure. Review the [release checklist](docs/release-qualification.md) and [certification preflight](docs/certification-preflight.md) for outstanding qualification. Only the published stable release is currently certified; unpublished candidates require separate review.

# Homebridge certification preflight

Reference: https://github.com/homebridge/plugins/blob/latest/CHECKS.md

This is a project-owned preflight, not official certification. Existing stable certification does not attest to the unpublished beta.

- Metadata, dependency registry origins, installation hooks, platform alias and schema required arrays: automated core regression checks.
- Node 22/24/26: existing CI matrix. Homebridge 2.5.1: isolated lifecycle matrix with empty, invalid and unreachable Hue configuration.
- Packed shrinkwrap, optional Ring exports, vulnerability audits and cross-platform installation: existing qualification workflows.
- Stable cache migration: separate published v0.8.3 comparison using simulated Homebridge services.
- Review items: private provider-owned Ring credential file under Homebridge storage; fixed package import; opt-in Ring cloud traffic; interactive Hue pairing intentionally prints the newly created key to the user's terminal, not the runtime Homebridge log. Do not capture that terminal output in shared logs.
- Transitive installation scripts: isolated lifecycle run disables scripts, while integrated qualification exercises normal installation. Review before release.
- Outstanding: official schema validation and review, real-device upgrade, live Ring failure and shutdown, full secret-flow review, and official checks of the published stable version. No prerelease should be promoted to latest.

# Release qualification and publication

Maintainer checklist. This file describes project release gates, not official Homebridge approval. Record exact commit, tarball hash, workflow links, dates and evidence for each release; do not promote based on earlier green commits alone.

## Current evidence baseline

| Gate | Evidence / status |
| --- | --- |
| Core CI, cross-platform dependency installation, stable migration, lifecycle | 18 jobs passed on fc33672 |
| Live runtime | 5522980 beta.1 installed, initial controlled tests passed |
| Physical restoration | Both zones, three lights, previous color and brightness verified |
| Restart recovery | Two active overrides recovered and original deadlines retained; subsequent motion check outstanding |
| Credential controls | Rotation persisted; inspected directory 0700 and token/diagnostic/archive files 0600 |
| Resource baseline | Child bridge ~119 MiB RSS and 0.3% lifetime average CPU in short initial sample |
| Extended reliability | Pending 24–48 hours, collect counters and resource trends |
| Ring/Hue network interruption | Pending |
| Final UI and documentation | Final browser acceptance and review pending |
| Real-device stable upgrade | Pending |
| Security / dependencies | Complete final secret-flow, lifecycle scripts and compatibility review |
| Official certification | Pending published stable checks |

CI links: [core](https://github.com/Tupling/homebridge-motionguard-hue/actions/runs/52906846355), [dependencies](https://github.com/Tupling/homebridge-motionguard-hue/actions/runs/52906846376), [migration](https://github.com/Tupling/homebridge-motionguard-hue/actions/runs/52906847712), [lifecycle](https://github.com/Tupling/homebridge-motionguard-hue/actions/runs/52906846334).

## Go/no-go checklist

- [ ] Candidate commit and package/shrinkwrap version match; clean checkout.
- [ ] All workflows green for exact release commit, including actual packaged installation.
- [ ] Audit production tree; no unresolved high/critical vulnerabilities.
- [ ] Review transitive lifecycle scripts and official certification checklist.
- [ ] Verify physical state restoration, independent routing and post-restart motion.
- [ ] Test Hue interruption during override, restore after reconnection.
- [ ] Test Ring interruption/recovery, distinguish upstream transport from terminal subscription recovery.
- [ ] Observe 24–48 hours of uptime, memory/CPU, history errors and unexplained controlled-event misses; document limits of sample.
- [ ] Verify final UI on desktop and narrow screen, autosave, enrollment status and source selection.
- [ ] Review real Apple Home migration and rollback, with special attention to Minimal profile defaults.
- [ ] Approve release notes, troubleshooting and security documentation.
- [ ] Confirm stable dist-tag remains unchanged before prerelease.

## Release process

1. Freeze functionality; resolve release-blocking defects. Keep installed test baseline identifiable.
2. Prepare RC version in package.json and npm-shrinkwrap.json together; make workflow version checks compatible with the new version.
3. Re-run all qualification jobs against the exact RC and verify the packed artifact. Review publishing workflow including version check and package contents.
4. Publish an explicitly approved GitHub prerelease only when ready. The publish workflow uses npm `next` for prerelease versions and `latest` for stable versions. Verify the registry dist-tags and actual published artifact after publication. Do not assume trusted publishing is configured successfully until tested.
5. For stable, repeat qualification on the final version/commit, approve release and monitor official Homebridge checks. Verify npm, GitHub release and certification status. The certification badge is not advance approval.

If publication fails or a regression is identified, stop promotion; document impact and issue a corrected version rather than overwriting a published version. See [certification preflight](certification-preflight.md).

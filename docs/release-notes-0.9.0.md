# MotionGuard for Hue 0.9.0 — candidate release notes

**Status:** unpublished release candidate development; not a claim of stable release availability or official certification.

## Highlights

- Independent source-to-zone routing for Apple Home, direct Hue motion and optional Direct Ring beta integration.
- Secure dedicated Ring enrollment, fixed pinned optional client, read-only history reconciliation and bounded session recovery.
- Preserve Existing Color motion mode while retaining Bright White defaults for older zones.
- Compact Apple Home exposure profile and clearer configured versus runtime status.
- Responsive Overview, Zones, Sources, Hue Bridge, Settings and Diagnostics interface with automatic local status refresh.
- Dependency shrinkwrap, cross-platform qualification, migration tests against published v0.8.3, real Homebridge lifecycle preflight and failure-injection tests.

## Upgrade notes

Existing package/platform names and stable trigger identity mechanisms remain. Review Minimal/Compact hidden-control precedence before restart. Changing exposure profiles can remove previously exposed controls. Existing Direct Ring preview users should keep their dedicated credential directory; the old isolated executable dependency directory is no longer used by the standard package import. Do not delete the credential directory.

See [Upgrade and rollback](upgrade-and-rollback.md) before installing.

## Qualification and limitations

Physical beta tests confirmed independent Front Door and Garage activation, color/brightness restoration and recovery of two overlapping overrides across Homebridge restart. The automated matrix has passed on the earlier candidate commits. Live Ring and Hue network interruption, extended reliability, final UI acceptance, security review and official certification remain separate release gates. No claim is made that all Hue fixture models or Ring devices have been physically tested.

Advanced Hue gradient/effect metadata is not restored. Ring cloud behavior depends on an upstream client and service availability. History observation is diagnostic, not a fallback trigger. Configuration changes require restart.

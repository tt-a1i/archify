# Automated and PR Review Guidelines

Follow [REVIEWING.md](REVIEWING.md) for the full review procedure, [CONTRIBUTING.md](CONTRIBUTING.md) for contribution requirements, [.agents/skills/archify-review/SKILL.md](.agents/skills/archify-review/SKILL.md) for value/cost/impact judgment, and [.agents/skills/test-value/SKILL.md](.agents/skills/test-value/SKILL.md) for test reviews.

This file summarizes practical severity and trade-off rules for automated reviewers (including Devin Review and CodeRabbit) and contributors.

## Core review judgment

- **Verify real trigger and exposure.** Trace how a user or caller actually reaches the code path and what invariant is broken. Do not report hypothetical failures that existing guards or contracts already block.
- **Weigh harm against implementation, maintenance, and regression cost.** Rare data loss, security/path-boundary escapes, silent wrong outputs, or broken public contracts deserve immediate attention. A minor edge case whose fix requires extracting core shared transactions, introducing a new subsystem, or adding fragile cross-module coupling should be deferred or noted as an optional low-priority observation rather than a required change.
- **Respect explicit scope and prior maintainer decisions.** Surface out-of-scope concerns for a decision instead of demanding broad refactors inside a narrow fix PR. On follow-up pushes, focus on new changes and unresolved defects rather than re-arguing accepted trade-offs.

## Severity calibration

Reserve **Severe / blocking** findings for concrete, user-impacting defects:

- Real data content loss, destructive overwrites, or unrecoverable corruption.
- Security or path-boundary escapes (symlink traversal, arbitrary command/Git/URL injection, unsanitized HTML/SVG/CSS injection).
- Crashes, hangs, leaked child processes that bypass concurrency/timeout limits, or silent semantic regressions.
- Broken public schemas, CLI contracts, packaging integrity, or release-identity mismatches.

Do **not** escalate to Severe when:

- **Contents and permissions are preserved:** e.g., a rollback or atomic write restores original file bytes, permissions/mode, and symlink targets, differing only in optional OS-specific metadata such as extended attributes (`xattr`), `mtime`, or inode identity.
- **Failures already fail closed clearly:** e.g., an error path already returns an error status and clear failure message, differing only by an optional secondary diagnostic wrapper code.
- **Polish or style only:** wording tweaks, optional changelog caveats, or defensive checks for impossible inputs that add noise or maintenance burden without meaningful user benefit.

## Generated artifacts and tests

- **Ignore pure generated diff noise:** do not report style or repetitive findings on checked-in generated files (`examples/*-rendered.html`, `docs/gallery/artifacts/*.html`, `archify/assets/template.html`, `archify/renderers/shared/generated-validators.mjs`). Review their authored sources (`viewer/`, `archify/schemas/`, `archify/renderers/`, `scripts/`) and rely on CI freshness gates.
- **Proportionate tests:** recommend new tests only for a concrete uncovered risk at the cheapest effective layer (unit/contract over browser when possible). Do not demand duplicate coverage when an existing suite already protects the invariant.

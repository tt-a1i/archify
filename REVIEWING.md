# Reviewing Archify changes

Use this guide for initial and revised PR reviews. Judge the user value, implementation and ongoing maintenance cost, and impact on existing behavior. [Contributing](CONTRIBUTING.md#choose-evidence-by-impact) describes contribution and evidence requirements.

## Check readiness before detailed review

Complete this gate before detailed code review, test reconstruction, or delegating those tasks. A limited diff/metadata inspection to classify impact is appropriate:

1. Classify the change as a fix, new capability, or maintenance work, and establish its actual generation impact from changed paths and callers.
2. Apply [Choose the right path](CONTRIBUTING.md#choose-the-right-path). For a new capability or changed default, present the user-visible behavior and tradeoffs to the maintainer before adoption; reuse existing scope agreement. When required agreement is missing, thank the contributor, point to the relevant issue or proposal form, and close or defer within the authorized scope. Purely mechanical documentation corrections may proceed directly.
3. Check the [AI disclosure and accountability requirements](CONTRIBUTING.md#ai-assistance-and-contributor-responsibility), including the contributor's personal review confirmation. Check both the PR body and author replies: an explicit confirmation can supply the substance of an unchecked box. An AI-generated report or green CI alone cannot supply it.
4. Identify the applicable evidence route below and check that required evidence or an agreed scope/exemption is available. Check the PR comment for before/after comparison evidence on visual, rendering, Viewer, or authoring-prompt changes, and an `archify-pr` pack on cross-module architecture, state-machine, or contract changes. Accept inline PR comment screenshots or `archify-pr` static-diagram fallbacks on equal footing with interactive GitHub PR Artifacts; do not block external fork contributors on GitHub PR Artifact write permissions. Do not reconstruct a missing generation comparison on the author's behalf.

Disclosure is context for review, not a quality score. Ask about specific unexplained decisions or unsupported claims; never infer a violation solely from writing style.

If required scope, personal confirmation, or evidence is missing, describe the material gaps together in one actionable response and stop detailed review, testing, and review delegation. Resume when the contributor supplies the missing items; reuse valid existing evidence. Maintainers review and sample submitted evidence rather than routinely reconstructing every contribution's test run. An issue link alone does not establish scope agreement or review readiness.

For existing PRs, reuse earlier maintainer decisions and evidence; request discussion only for unresolved direction, rather than requiring a new issue as paperwork.

## Understand the problem and approach

Record the current target base and candidate head. Read the linked issue or agreed scope and check the current-base behavior where feasible. Separate the reported problem from the proposed implementation.

For a visual fix, identify the observable defect in the original before implementing an alternative. Keep the unchanged original as the control, using the same input, viewport, zoom, and theme. Compare the proposal and, when it differs, the smallest correction to that defect. Record what improves and what becomes worse, including legibility and preserved content. Geometry assertions establish alignment or containment, not visual acceptance; screenshots and pixel differences do not establish preference by themselves.

Identify who benefits and whether the approach is worth maintaining. Consider whether existing capabilities or a smaller change would solve the problem. For a new default, schema field, or acceptance policy, clarify the value and compatibility tradeoff early. Reuse decisions already made in the issue or authorized task.

If required scope agreement is missing, use the readiness procedure above before investing in implementation review. Reuse existing agreements rather than creating another planning exercise.

## Match investigation to impact

Check the author's [impact classification](CONTRIBUTING.md#choose-evidence-by-impact) against the changed paths and callers. Shared helpers, templates, and authoring instructions may affect more modes than the title suggests.

Choose checks that resolve the important uncertainties, including relevant historical failures and authored constraints. Broaden the investigation when findings or coverage gaps warrant it. Repository-only policy changes need consistency checks, not layout screenshots.

Use existing tests, receipts, and browser tools. For behavior comparisons, use fixed inputs on the recorded base and candidate:

- Account for changed and preserved topology, meaningful labels, explicit geometry, and relevant failure behavior.
- For affected visible behavior, inspect the intended differences and unexplained changes under comparable browser conditions. A pixel difference identifies a change; it does not judge its quality.
- When a fix also changes a validator or golden baseline, evaluate that acceptance change explicitly. Fresh generated output proves consistency with the candidate, not compatibility with the base.
- Separate locally reproduced results, author/CI evidence, reused evidence, and unknowns. Keep browser checks and perceptual review distinct.

Evidence should be sufficient for the affected contract. Avoid rebuilding an unchanged artifact or replaying unaffected checks merely to restate existing results.

For generation-comparison pilot PRs, use the [real repository benchmark review procedure](benchmarks/real-repo-generation/README.md#6-submit-and-review-one-report): inspect the paired outcomes and sample the source/session evidence before requesting reruns. A missing real-world benefit is an unverified claim; synthetic repair success does not establish it.

Record the evidence route in the review or linked report: fresh real-repository generation, fixed-JSON replay, Viewer presentation/export replay, or a justified narrower scope/exemption. Include base/candidate identities, evidence links, reuse applicability, and remaining gaps. Fixed-JSON replay can establish renderer behavior on those inputs; it does not establish Agent authoring speed or first-draft quality. The benchmark's three-PR pilot and agreed scope rules remain authoritative; this classification adds no universal full-matrix requirement.

## Give actionable feedback

Lead with whether the approach is worthwhile, then explain findings and a clear disposition:

- **Blocking defect:** trigger, impact, supporting evidence, and the behavior that must be corrected.
- **Required evidence or scope decision:** the unresolved claim, why it matters to acceptance, and the smallest check or decision that would settle it. An unverified risk is not a reproduced defect.
- **Suggestion:** a worthwhile improvement outside the acceptance conditions; personal preference alone does not block.
- **Ready:** the agreed behavior is delivered, relevant evidence is sufficient, and no acceptance blocker remains.

Consolidate scope and compatibility concerns in the first substantive review where possible. Explain any later blocker with newly found evidence, an overlooked acceptance requirement, or a new diff. Record unrelated issues separately instead of growing the PR's scope.

Assess bot findings against the current diff and existing evidence before forwarding them. Explain duplicate or inapplicable findings; use the same standard of evidence as for your own feedback.

## Re-review and finish

Compare against the last reviewed head, resolve outstanding findings, and inspect added changes. Check intervening base changes for effects on the earlier assessment. Expand review when those changes invalidate scope or evidence; do not treat an old pass as proof of new behavior.

Finish when the agreed outcome is delivered, relevant evidence is sufficient, and no acceptance blockers remain. Report non-blocking limitations. A review conclusion does not itself authorize a GitHub approval or merge; follow the authorized action and [final integration requirements](CONTRIBUTING.md#final-integration-and-follow-up).

## Reviewing package changes

Review the tracked Skill sources and build inputs. Keep the root `archify.zip` out of the diff. Check that `zip-freshness` reproduced identical bytes on the candidate SHA and that package smoke verified the downloaded artifact's SHA-256 before extraction. For releases, verify that the workflow built twice from the tag and uploaded the same `archify.zip` it smoke-tested. Follow the [release checklist](CONTRIBUTING.md#release-checklist) for historical tag checks.

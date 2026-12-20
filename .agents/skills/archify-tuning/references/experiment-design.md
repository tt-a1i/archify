# Experiment design

Read this when running independent authors, making speed claims, or comparing screenshots. Keep overhead proportional to the decision; if a protocol step costs more than the decision it informs, challenge it and propose a lighter design to the user.

## Author and engine comparisons

- **Isolate one variable.** Freeze source revision, task, runtime, instructions and starting input. Keep contexts independent between samples (separate sessions or clean runs; do not share prior drafts across arms). Record model and reasoning settings when known, or state that they are unknown.
- **Split engine vs author effects.** Replay identical JSON across engines to prove renderer improvements. Use fresh prompt-to-diagram runs to evaluate authoring guidance or a new model. When both changed, cross-render two drafts across two engines before running a larger matrix.
- **Avoid survivorship bias.** Keep historical failing, slow and multi-repair drafts alongside passing finals—never merge their denominators. Preserve first drafts, every failed attempt and the last verified usable output separately.
- **Respect the dev/unseen boundary.** Once you inspect and tune on a project or topology, move it into the dev set. Do not keep calling a repeatedly tuned corpus "unseen" or "OOD".

## Timing (only when making a speed claim)

- Measure on an idle machine with **serial, alternating order** pairs (`A/B`, `B/A`). Concurrent runs or background test suites distort both CLI and agent timings.
- Report **common-pass pairs, failed/unfinished costs, median and worst tail** separately. Never report a raw summed speedup when one arm failed early on a task the other arm completed slowly.
- Include full authoring time (reading, drafting, repairs, CLI and review) for end-to-end claims, and report pure layout/CLI timing separately from model latency.

## Semantic and visual review

- **Verify facts first.** Check the 2–3 highest-risk edges (allow/deny branches, fallbacks, writes, exclusivity words) directly against executable code—not comments or docstrings alone. Valid line citations do not prove directional or semantic accuracy.
- **Inspect actual screenshots.** Match viewport (`1440×900` initial plus scrolled views where scrolling applies), theme, style, motion and zoom. Check absolute readability first (can a reader follow entry → main path → exceptions without clipping, wall escapes or false junctions?), then compare changed pairs side by side.
- **Use blind comparison selectively.** Reserve blind swapped-order dual review for high-stakes visual tradeoffs. Do not compare raw blind numeric scores across different rounds—baseline scores drift substantially between judging sessions even on identical images.
- **Separate layout-only replays.** When repository evidence is stripped for offline layout replay (`--strip-evidence`), label the result as layout-only and never count it as provenance or factual acceptance.

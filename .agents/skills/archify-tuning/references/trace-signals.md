# Trace signals and counterexample format

Read `<round>/<type>.trace.txt` alongside the actual first draft, final artifact and screenshots. Treat these signals as diagnostic hypotheses, not automatic verdicts—confirm against source facts and the failing input before changing code or guidance.

| Signal | Likely cause | Check |
|---|---|---|
| Final candidate drops nodes, edges, lanes or membership | Semantic loss or source-backed correction | Compare first vs final against executable source; separate factual cleanup from deleting real content to pass |
| Automatic draft fails crossing, corridor, through-node or label checks | Placement/spacing defect or overly rigid acceptance rule | Inspect node placement, ports and lane spacing before touching global routing; check whether a legal route exists |
| Repeated repair churn after first green pass | Unclear stop condition or noisy optional hints | Check whether edits fixed a real factual/visual harm or just oscillated; ensure green delivery can stop cleanly |
| Oscillating widths, gaps or `meta.viewBox` edits | Missing target feedback or conflicting constraints | Verify whether the rule's target is feasible alongside other constraints before blaming the author |
| Citations pass mechanically, yet edge meaning is wrong | Comment/docstring citation or opposite branch cited | Inspect executable call sites for allow/deny/fallback edges; never equate citation pass rate with factual accuracy |
| Local metric improves (e.g. `-1` crossing or higher area fill) while diagram looks worse | Goodhart proxy or lexicographic filter forcing giant detours | Inspect full diagram at `1440×900`; check whether a hard pre-filter excluded cleaner short candidates |
| Low-hit layout strategy never wins on passing finals | Survivorship bias in the replay corpus | Check historical failing/adversarial fixtures before deleting; prefer deferring over deleting a unique rescue |
| Renderer timeout / solver budget tail grows silently across PRs | Multiplicative retries or fallback budgets on unsolvable graphs | Replay known historical slow/failing drafts with per-diagram timing, not only passing finals |
| Two or more clean runs stumble on the same doc ambiguity | Authoring guidance gap or contradiction | Fix the minimal fact/example gap rather than appending long procedural rules |

## Recording rejected approaches (compact counterexample index)

Keep durable negative lessons short and falsifiable in `$ARCHIFY_TUNING_HOME/FAILURE-INDEX.md` (and link directly to a regression test whenever one already encodes the invariant). Record only four fields per entry:

1. **Trigger**: exact condition or topology where the problem appeared.
2. **Minimal counterexample**: smallest input or test path that reproduces the harm.
3. **Rejected move**: what looked promising and why it failed.
4. **When to retry**: what change in engine architecture or model capability would justify revisiting it (never treat a past failure as a permanent ban).

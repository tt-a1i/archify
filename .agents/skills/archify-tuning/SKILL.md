---
name: archify-tuning
description: Improve Archify diagram accuracy, visual quality and complete authoring speed with fewer repairs. Use for generation experiments or evaluating changes to layout, routing, diagnostics, authoring instructions and acceptance rules against actual diagrams and agent traces.
metadata:
  internal: true
---

# Archify Tuning

Users describe a system and an agent authors the diagram. Optimize that complete journey in strict priority order:

1. **Accurate**: relationships, directions, conditions, ownership and failure outcomes match executable source paths.
2. **Readable and attractive**: a clear entry and reading path, distinguishable connections, legible text and balanced composition.
3. **Efficient**: short complete delivery time, few failed repairs and little repeated work.

> **Challenge this skill, its tests and its rules.** Treat tests, validators, scripts, prior lessons and this Skill itself as **challengeable working baselines, not dogma**. If source code or measured evidence convinces you that any rule, gate, step or assumption here is unreasonable, outdated for a newer model, or more complex than the value it delivers, **do not follow it blindly**: tell the user directly what looks wrong, present the concrete evidence and propose a simpler or better alternative.

## Product invariants and adjustable rules

- **Protect source facts and explicit user geometry.** Never shrink text below legibility, drop elements or rewrite authored pins/contracts to pass a check. First drafts can still be factually wrong: keep originals and record source-backed corrections separately.
- **Separate mechanical pass from factual and visual quality.** Passing `finalize` or citation checks only proves syntax and line existence, not that an arrow's condition or direction matches the code, nor that a desktop reader can follow the chart.
- **Optimize for reading, not proxy metrics.** Avoid viewport clipping, exterior wall escapes, full-perimeter lassos, false junctions and meaningless card-width jitter. Allow reachable scrolling, necessary wrapping or an occasional harmless local crossing when avoiding it worsens the whole graph.
- **Stop after green when no concrete harm remains.** Preserve the first draft, every failure and the last verified usable artifact. Keep editing only for a specific factual or visual harm; if a revision regresses, revert to the last usable output.

## Setup

- **Tuning home**: `$ARCHIFY_TUNING_HOME`, default `~/.local/share/archify-tuning`. It holds `HANDOVER.md`, `FAILURE-INDEX.md`, `bench/`, `rounds/` and `replays/` outside the repository (drafts carry source-project content and must never be committed).
- **Resume lightly**: read the latest concise handover (`HANDOVER.md` or active round checkpoint) and relevant open counterexamples (`FAILURE-INDEX.md`). Do not read an entire multi-month `journal.md` into context unless investigating a specific historical event.
- **Freeze revisions**: record exact source, base and candidate revisions. Use separate durable worktrees or frozen snapshots; refresh remotes only when comparing against latest or verifying integration.

## Four-step tuning loop

1. **Bound one reader question.** Pick one familiar real task and one known-adversarial or contrasting case (include historical slow/failing inputs, not only passing finals). Freeze source revision, prompt, runtime, model settings, viewport (`1440×900` desktop baseline) and a stop budget. Write down 2–3 falsifiable facts that must not flip. Hold one variable fixed at a time: fix Archify when evaluating a new model; fix author conditions when evaluating Archify.
2. **Separate fixed-input replay from fresh draws.** Use unchanged JSON across engines to isolate renderer changes; use fresh isolated draws to test guidance or a new model. First verify the 2–3 highest-risk edges (allow/deny, fallback, write conditions, qualifiers like `only`/`all`/`always`) against executable call sites, then trace main and exception paths on actual screenshots. For timing or visual protocols, read [Experiment design](references/experiment-design.md).
3. **Subtract one thing before adding one fix.** On a copy, test turning off or deferring one legacy micro-procedure, soft gate or expensive candidate first. If accuracy, readability and unique rescue cases hold, remove or simplify it instead of layering more rules. When a real regression or gap remains, attribute it to one responsible layer using [Trace signals](references/trace-signals.md) (author understanding, evidence, placement, routing, gate or delivery), preserve previously legal layouts, and make the smallest structural fix. Stop when there is no new causal evidence.
4. **Verify transfer and hand over in one line.** Add an unseen project or topology only when claiming generalization, or a different model tier when claiming broad model support; once inspected and tuned against, move a case into the dev set. Record one concise handover line: *revision, input class, verified gain, tradeoff and what evidence would refute it*. Follow [CONTRIBUTING.md](../../../CONTRIBUTING.md) for integration; this skill grants no push, PR, merge, release or live-install authority.

### When to stop

- Stop at the budget limit and record remaining uncertainty; extend only for a concrete new hypothesis and bounded test.
- Stop or pivot when fixes repeat without new causal evidence, rely on case-specific geometry tweaks, improve one edge while harming the whole diagram, or add complexity disproportionate to the gain.

## Tools

Use only the tools needed for the current claim (run with no arguments for usage; Node 22.13+ and Chrome/Chromium via `ARCHIFY_CHROME` for screenshots):

| Need | Command |
|---|---|
| Offline fixed-input diff (layout-only when `--strip-evidence`) | `node .agents/skills/archify-tuning/scripts/replay.mjs --base <base>/archify [--bench <dir>] [--strip-evidence]` |
| Full cross-version corpus replay (optional `--repo-root` & browser) | `node scripts/replay-corpus.mjs` |
| Prepare explicit author prompts (`--types` required) | `node .agents/skills/archify-tuning/scripts/round.mjs <project-path> --types <t1,t2> [--question "<question>"]` |
| Collect traces & first drafts (`--trace-export` optional) | `node .agents/skills/archify-tuning/scripts/collect.mjs <round> [--trace-export <file.json>] --dump` |
| Side-by-side desktop PNGs for changed/flipped renders | `node .agents/skills/archify-tuning/scripts/shots.mjs <replay-dir> --height 900` |

Always report delivered outcomes, failed/unfinished tasks and stripped checks separately. A failing run ending faster is not a speed gain.

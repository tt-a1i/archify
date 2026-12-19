# Lifecycle Renderer

Render `diagram_type: "lifecycle"` JSON files into the standard Archify HTML
template.

```bash
node archify/renderers/lifecycle/render-lifecycle.mjs input.lifecycle.json output.html
```

The renderer validates input against `archify/schemas/lifecycle.schema.json`
with the bundled standalone validator. No dependency installation is required.
If `output.html` is omitted, the renderer uses the required `meta.output` value
from the JSON file.

## Input

Start with [deployment-release.lifecycle.json](../../examples/deployment-release.lifecycle.json) for a complete input.
The JSON below is a **structural skeleton**. The empty arrays are placeholders
and this snippet will fail validation as written. Define every state named by `mainPath` and connect each consecutive pair in `transitions`.

```json
{
  "schema_version": 3,
  "diagram_type": "lifecycle",
  "meta": { "title": "Deployment Release Lifecycle", "output": "deployment-release.html" },
  "mainPath": ["queued", "building", "verifying", "ready", "live"],
  "states": [],
  "transitions": [],
  "cards": []
}
```

- `mainPath` is the happy path from the initial state. Every consecutive pair
  needs a transition; the first such transition is drawn as the main row.
- `states[]` carry meaning only: `id`, `type`, `label`, optional `sublabel`,
  `tag`, `step`, `icon`, `brand`, `group` and `sources`.
- `transitions[]` carry `from`, `to`, optional `id`, `label`, `note` and
  `variant`. There are no routing or label-position controls.
- `groups[]` is optional and carries `id` and `label`. A state whose `group`
  names a declared id shows that label as its reader context line instead of
  the generic lifecycle context, so a diagram can still name the group a state
  belongs to. A `group` that no entry declares is a structure error.

## Layout

The geometry follows from the structure alone:

| Element | Placement |
|---------|-----------|
| Main path | One left-to-right row. Each gap fits its transition label. The first state receives the UML initial marker. |
| Loops and skips | A transition between two non-consecutive main-path states (or back to an earlier one, or a self-transition) is an arc above the row. Shorter arcs nest inside longer ones; ports order so an outer riser never crosses an inner arc. |
| Other states | One row per distance from the main path. A state starts under the states it connects to in the row above; overlapping states pack side by side. |
| Between rows | Orthogonal routes through a shared gap. Horizontal runs take separate tracks, chosen to minimise crossings; near-vertical routes snap straight or widen to a readable jog. A crowded return from the last row to the initial state can use the outside margin when its route and label fit there. |
| Shared exits | A target with exactly one group of identical label, note and variant from at least two main-path phases shares an exit: consecutive phases receive a dashed composite frame, as in a UML superstate; non-consecutive phases share a bus with junction dots. Other exits keep separate connectors and their own labels. If several groups qualify for the same target, all exits stay separate. |
| Same lower row | Neighbours connect side to side, parallel transitions fanning out around the shared edge (at most five per pair of states). Dense parallel labels and notes increase their lane spacing and the height of that lower row to keep clear; other pairs loop under the row. |
| Labels | Above main-path arrows, on arc and loop runs, otherwise beside the segment next to the lower state. Every label keeps clear of other routes, states and labels; if one cannot, lower-row and route spacing grow and layout repeats, for at most five rounds. Main-path gaps stop growing before their minimum row width exceeds the text readability budget; gaps still fit their transition text. |

Every route carries a crossover halo, so an unavoidable crossing (for example,
two overlapping loops) stays legible. Lines are orthogonal with rounded corners.
Keep a distinct note on its original transition. Do not remove or copy notes to
make different exits qualify for sharing. The final width and label-clearance
checks still apply after layout retries.

If a diagram exceeds the desktop text budget or a caption cannot fit, the
renderer can wrap triggers and notes at word boundaries, keeping each on its
original transition. The alternate layout reserves the measured height of
each caption and can route labelled neighbours under their row. Read mode
keeps the trigger next to its arrow when it hides the note. Full detail,
focus and export retain the complete text.

When opposite endpoint orders force multiple crossings, up to two connectors
per row can pass through open gaps and approach their state from below.
These routes must nest with existing loops and clear the other strokes,
markers and labels. An unsuccessful layout leaves the original diagnostics
intact.

## Legend and state marks

State color follows `states[].type`: active and start are cyan, waiting amber,
decision purple, success green, failure rose, neutral and external slate. The
first main-path state carries the initial marker; a state with no outgoing
transition gets a double border as a final state. The default legend derives
kinds from the rendered states, always lists the initial marker, and adds a
non-interactive `final` entry when a final state exists. Supported
`meta.legend.entries` keys, in stable order, are `start`, `active`, `waiting`,
`decision`, `success`, `failure`, `neutral`, and `external`.

The icon and optional `step` sit left of the text. The brand mark stays in
the upper right corner. The `waiting`, `decision`, `success`, `failure` and
`external` types have default icons. The `start`, `active` and `neutral` types
show a stop icon only when final. Use `icon` to override the default or
`icon: "none"` to hide it. State cards use 12px titles and 10px details. The
renderer measures the text before placing the ports. Long details on
three-row cards can wrap at word boundaries. The v3 input limits still
use a 220px reference width.

## Validation

Schema violations exit non-zero with path-prefixed messages. The renderer also
rejects duplicate state ids, unknown or repeated `mainPath` states, a
`mainPath` step without a transition, unknown transition endpoints, state text
that cannot fit the widest state, a canvas wider than its smallest text allows
on a desktop (`lifecycle/too-wide`), and a label that cannot be placed after the
spacing rounds (`lifecycle/label-unplaced`), and more than five parallel
transitions between two neighbouring states
(`lifecycle/crowded-side-transitions`). Each failure is a typed diagnostic
with supported fixes.

The final artifact check applies the shared composition gates (orthogonal
segments, crossings, corridors, label clearance and route rhythm). Routes of one
shared-exit bus declare `data-composition-junction`; they may share only that
horizontal bus, the identical first tick from the same source port, and, when
they end at the same state, the merged drop into it. Internal vertical runs
remain subject to the corridor check.

## Design rules

- Treat the main path as the story: about six phases at most.
- Put interruptions, waits and exits off the main path; the renderer places them.
- Give an exit shared by several phases one label, such as “cancel”.
- If the same attempt resumes, draw a transition back to an active state.
  A “retry” card alone leaves the failure terminal.
- If retry creates a new attempt ID, give the old attempt’s `failed` state no
  outgoing transitions. Even `failed` → `queued` removes its final border.
  Branch before `failed` to a separate terminal handoff outcome, or use a
  Workflow with separate attempt lanes to show both attempts in full.
- Use `success` for completion, `failure` for failure exits, `waiting` for
  pauses, and `decision` for quality gates.

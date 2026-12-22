# Architecture layout repair

## Lines near borders and labels far from their lines

Trace the line from its source to the arrowhead at the size your readers will see.
If you can follow it and tell which label belongs to it, keep the drawing.
These warnings leave both quality profiles unchanged. They never require a retry
or authorize edits to frozen input.

Read `diagnostics[]` in `validate --json`, `deliver --json` or `finalize --json`.
If the compact summary omits a warning, open the full receipt at `evidence.receipt`.

- `architecture/outline-run` means a line follows a card or frame within 24 px
  for more than 12 px. The message names the closest edge. `evidence.runs`
  lists the sides, gaps and lengths, closest first. Rounded corners and the straight
  segments leaving or entering their own cards don't count. A line directly
  on a frame still goes through the existing border check.
- `architecture/label-drift` means the edge of a manually positioned label is
  more than 24 px from the nearest point on its line, including bends. In an editable draft,
  check that moving the label closer won't put it on top of a card or another line.

## Passing Architecture with crossovers

Use `affectedRoutes` and any `hints` to find the crossing. Trace each line from its source to its arrowhead at the intended reading size. If both paths read clearly, keep the passing result. A recommendation alone never authorizes editing a frozen input.

If the crossing obscures a connection in an editable draft, save the passing candidate. Use the placement guidance below for **one edit to unfixed node positions and sizes only**. Preserve every node, relationship, endpoint, label, source, boundary, route control and declaration order.

Rerun the complete `finalize` with a fresh `--out-dir <folder>/review-2`. Compare the same paths at the same size. If the run fails, the path reads worse, crossings increase, or crossings tie with more `routesOverSuggestedBends`, restore the saved candidate and finalize it with `--out-dir <folder>/review-3`. Stop after this comparison. A fresh directory preserves [earlier evidence](delivery-contract.md#a-new-candidate-at-an-existing-output-path), while successful delivery replaces the HTML and its delivery receipt.

## Choose the repair scope

For a [failed gate](delivery-contract.md#failed-finalize-and-candidate-repair) or [explicit visual review](delivery-contract.md#perceptual-review), follow the corresponding repair limit. Preserve required content and user-fixed geometry. Only in these cases may you also adjust generated route controls, including removing stale overrides after a move.

Keep an isolated repair local when the surrounding paths read clearly. If a main chain is blocked, several routes tangle, or a local fix moves the defect onto another route, reflow the connected scene in one edit. `directCorridorBlockers` identifies nodes between aligned endpoints. Check which path answers the reader’s question before moving a group. In auto mode a supplied `pos` anchors that component while the others can still move.

## One coherent repair

1. Trace the affected relationships and their endpoints in the JSON. Before choosing coordinates, write the reader’s main path as an ordered list of existing edges, then identify shared state and real feedback cycles. Every neighboring pair in that main path must have the relationship being explained; place other components on branches beside their actual owner. Use `validate architecture <candidate.json> --layout-json --repo-root <root>` once if the compact receipt and screenshot do not reveal the needed route or label geometry; omit `--repo-root` only for a design without repository evidence. Do not guess repeated waypoint coordinates.
2. Place those connected main-path neighbors in reading order. Put shared state between its readers/writers, on an adjacent row if necessary, so one writer does not need a line across the whole execution area. Arrange a feedback cycle in its actual edge order around an open rectangle, with other consumers beside their owner. For example, if the edges are `client → API → dispatcher → worker → collector → runner → dispatcher`, put the first four on the upper row, collector below worker, and runner below dispatcher: the return then uses the lower row and a short upward edge. This illustrates adjacency, not a graph or set of coordinates to copy; use only relationships present in the candidate. Preserve every edge and its actual direction.
3. Keep automatic endpoints for the new placement. When several peers exchange requests and replies with one component, try putting each busy pair on a different side of that component. Keep any relay beyond its local endpoint and leave room for parallel arrows and their labels. When route adjustments are in scope, try a relative offset for crowded labels on the outer track and trace each label back to its arrow. An absolute label position or an explicit straight route can prevent automatic port spreading. Constrain a side only when a branch or return needs a specific corridor; check that corridor against every affected relationship, including storage branches. If that local constraint introduces another conflict, return to the connected placement instead of cycling through side combinations. Only use detailed `via` or label coordinates for a remaining measured defect. Keep external actors outside the resolved boundary rectangle, including its padding; not listing a node in `wraps` does not visually exclude it. Keep an internal relationship and its label inside the shared boundary unless crossing it conveys a real fact; do not imply an external hop merely to avoid another route.
4. When `composition/label-gap` reports a measured minimum, enlarge that clear gap or move the connected group onto another readable row. Keep the full label beside its own route; placing it in distant empty space does not repair the relationship. Compact unused gaps while preserving measured label space and the previous text size. Keep the main interaction and all required nodes readable in the default desktop view; do not trade crossings for a large blank canvas, tiny text, or a chain that doubles back without a semantic reason.

After a repair, rerun the complete `finalize`. Use a fresh `--out-dir` if the path already has browser evidence. For an escalated visual review, run `visual-check` on the successful result in that same directory and inspect the desktop captures. Trace the main path, each secondary chain and every affected arrow and label. Report any unresolved gap.

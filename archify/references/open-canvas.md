# Open Canvas Authoring (`canvas`)

Use `canvas` when geometric position carries irreplaceable visual meaning that fixed structured layouts cannot express: radial ecosystems, concentric security rings, layered isometric/exploded stacks, conceptual diagrams, or free-form visual posters.

Do **not** use `canvas` as an escape hatch for native diagram layout errors, or when you need repository source evidence (`--repo-root`), automatic routing, `draft`/`build`, `compare`, Story, or Excalidraw export. Default to the 10 native diagram types for ordinary topologies, workflows, sequences, data flows, lifecycles, ERDs, class diagrams, trees, timelines, and waterfalls.

## Commands

```bash
node bin/archify.mjs validate canvas candidate.json --json
node bin/archify.mjs finalize canvas candidate.json diagram.html --quality showcase --json
node bin/archify.mjs check diagram.html --require-provenance --json
node bin/archify.mjs browser-check diagram.html --require-provenance --json
node bin/archify.mjs export-svg canvas candidate.json diagram --theme both
```

Unsupported options for `canvas` (rejected explicitly): `--with-layout`, `--layout-json`, `--layout-format`, `--repo-root`, `export-excalidraw`, `story`, `draft`, and `build`.

## JSON Envelope (`schemas/canvas.schema.json`)

```json
{
  "schema_version": 1,
  "diagram_type": "canvas",
  "meta": {
    "title": "Zero-Trust Event Mesh",
    "subtitle": "Optional concise subtitle",
    "locale": "en",
    "output": "diagram.html",
    "visual_preset": "classic",
    "quality_profile": "showcase"
  },
  "svg": "<svg viewBox='0 0 960 600'>...</svg>",
  "cards": [
    {
      "title": "Delivery Semantics",
      "dot": "emerald",
      "items": ["Consumers process events idempotently."]
    }
  ]
}
```

Tip: use single-quoted attributes inside `svg` (or write `diagram.svg` and pack it with `node -e`) to avoid manual JSON quote escaping.

## Minimal Semantic Contract

Author at least these 3 attributes so Focus, Reach, Route Probe, Node Finder, and Node Outline work automatically:

1. **Semantic node** (direct child of root `<svg>`):
   `<g data-node-id="api" data-node-label="API Gateway">`
   - `data-node-id`: conservative ASCII identifier (`^[A-Za-z][A-Za-z0-9_-]*$`).
   - `data-node-label`: required for multi-text or icon-only nodes; inferred automatically when the node has a single direct `<text>` child.
   - Optional: `data-node-sublabel`, `data-node-context` (Outline grouping), `data-node-kind`, `data-node-tag`, `data-node-detail`.
   - Inside `<g data-node-id>`, arbitrary nested `<g>`, transforms, gradients, and custom shapes are allowed.
2. **Semantic edge** (direct child of root `<svg>`):
   `<path data-edge-from="api" data-edge-to="db" d="..."/>` (also supports `<line>` and `<polyline>`).
   - Both `from` and `to` must reference declared `data-node-id`s.
   - Optional: `data-edge-label`, `data-edge-id` (non-numeric stable ID; required when pairing a separate label fragment with a path fragment; always place the drawable path before the label fragment).
   - The Host deterministically assigns numeric `data-edge-key` (`"0"`, `"1"`, ...), `id="node-*"`, ARIA attributes, `<title>`, and `<desc>`.
3. **Optional geometry hints**:
   - `data-label-boundary=""` on a shape (`<rect>`, `<circle>`, `<ellipse>`, `<polygon>`, `<path>`) inside a node asserts that the node's text stays inside that shape. Omit it for external/radial callout labels.
   - `data-decoration="true"` on non-semantic background grids, rings, or glows excludes them from obstacle checks (forbidden on nodes, edges, or `<text>`).

## Security & Budget Rules

- **Allowed elements**: `svg` (single root with finite positive `viewBox`), `g`, `defs`, `path` (`M/L/H/V/C/S/Q/T/A/Z`), `rect`, `circle`, `ellipse`, `line`, `polyline`, `polygon`, `text`, `tspan`, `title`, `desc`, `linearGradient`, `radialGradient`, `stop`, `marker`, `clipPath`.
- **Forbidden**: `<script>`, `<style>`, inline `style="..."`, `<foreignObject>`, `<a>`, `<image>`, `<use>`, `<symbol>`, `<animate*>`, `<set>`, `<filter>`, `<mask>`, nested `<svg>`, `on*`, `href`/`xlink:href`, `xml:base`, `javascript:`/`vbscript:`/`data:` URIs, DTD/entities, CDATA, processing instructions, XML/HTML comments, and unclosed/mismatched tags.
- **Theme-safe styling**: use built-in Archify classes (`.c-frontend`, `.c-backend`, `.c-database`, `.c-cloud`, `.c-security`, `.c-messagebus`, `.c-external`, `.c-mask`, `.t-primary`, `.t-muted`, `.a-default`, `.a-emphasis`, `.a-security`, `.a-dashed`) or whitelisted `var(--token)` paints (e.g., `var(--text)`, `var(--mask)`, `var(--panel)`, `var(--arrow)`, `var(--backend-stroke)`). Always place an opaque `var(--mask)` fill layer behind translucent `.c-*` fills so both Light and Dark themes meet WCAG contrast!
- **Budgets**: SVG <= 1 MiB, elements <= 10,000, nesting depth <= 32, path commands <= 10,000 per path / 100,000 total, text <= 50,000 chars, semantic nodes <= 500, logical edges <= 2,000, viewBox extent `16..16000` with aspect ratio <= 20:1.
- **Canvas safe margins**: keep at least `12–16` SVG units of inner padding around all four `viewBox` edges (the Host reserves a dedicated bottom rail below the `<svg>` stage for the floating navigation dock so controls never overlap canvas artwork).

## Real-Browser Geometry Gate & Repair Guide

`finalize canvas` runs Chromium across 4 Light + 2 Dark viewports (`1440x900`, `1600x1000`, `1920x1080`, `2048x1320`; Dark checked at `1440x900` and `2048x1320`) and blocks on:

| Diagnostic Code | Meaning | How to Fix |
|---|---|---|
| `canvas/text-too-small` | Real CTM projected font < `10px` (showcase) or `6px` (standard) | Increase `font-size` (aim for `>= 13px` on a `960x600` canvas) or narrow `viewBox` width. |
| `canvas/label-outside-shape` | Text extends > `2` SVG units outside `data-label-boundary` | Enlarge the enclosing shape, shorten the text, or split into two `<tspan>` lines. |
| `canvas/text-clipped` | Text exceeds `viewBox` or ancestor `<clipPath>` | Expand `viewBox` / `<clipPath>` or pull the label inward. |
| `canvas/text-overlap` | Two rendered text lines intersect | Increase vertical line spacing (`dy` / `y`) or separate neighboring labels. |
| `canvas/text-obscured` | An edge crosses exposed text or a later opaque shape covers text | Reroute the edge or add an opaque `fill='var(--mask)'` pill before the `<text>`. |
| `canvas/low-contrast` | WCAG contrast < `4.5:1` (normal) or `3:1` (large) in Light or Dark | Use `class='t-primary'` / `fill='var(--text)'` over `fill='var(--mask)'` or adjust backdrop opacity. |

## Viewer Capabilities & Boundaries

- **Full support**: Focus/Reach, Route Probe, Node Finder, Node Outline, Camera/Radar, Light/Dark themes, 8 visual presets (palette & fonts without mutating free geometry), bottom `cards`, and SVG/PNG export.
- **Direct Edit (`Shift+E`)**: Runs in layout-locked mode; simple single-line direct `<text>` node titles are editable while free geometry stays protected.
- **Excalidraw export**: Explicitly disabled for `canvas` (use SVG or PNG instead).

## Starter Patterns

- **Radial / Concentric**: see `examples/radial.canvas.json`.
- **Layered Isometric Stack**: draw 3 stacked parallelogram `<polygon>` slabs inside root-direct `<g data-node-id="layer-1|2|3">` with `<path data-edge-from="layer-1" data-edge-to="layer-2" .../>` vertical connectors and external side callouts (omit `data-label-boundary` on side labels).
- **Conceptual / Mental Model**: combine `<radialGradient>` atmospheric halos (`data-decoration="true"`), custom cubic Bézier (`C`) flow ribbons, and semantic `<g data-node-id>` focal anchors with `fill="var(--mask)"` text pills.

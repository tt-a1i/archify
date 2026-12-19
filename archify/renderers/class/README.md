# Class and Interface Renderer

Render `diagram_type: "class"` JSON files into the standard Archify HTML template.

```bash
node archify/renderers/class/render-class.mjs input.class.json output.html
```

The renderer validates input against `archify/schemas/class.schema.json` with the
bundled standalone validator. No dependency installation is required. If
`output.html` is omitted, it uses `meta.output` or falls back to `class.html` in
the current working directory. `--layout-json` prints the placed types and
routes instead of writing HTML.

## Input

Start with [payment-processors.class.json](../../examples/payment-processors.class.json) for a complete input.
The JSON below is a **structural skeleton**. The empty arrays are placeholders
and this snippet will fail validation as written. Add at least one type to `types`.

```json
{
  "schema_version": 1,
  "diagram_type": "class",
  "meta": { "title": "Payment module types", "output": "payment-types.html" },
  "types": [],
  "relationships": [],
  "cards": []
}
```

A type carries its name in `label`, its `kind`, and optional `sublabel`,
`attributes`, `methods`, and `sources`. Positions can be automatic.
Authors choose the members the explanation needs; a type may show none.

| `kind` | Header | Colour family |
| --- | --- | --- |
| `class` | name only | backend |
| `abstract` | `«abstract»`, italic name | backend |
| `interface` | `«interface»` | frontend |
| `enum` | `«enumeration»`; `attributes` are the constants | messagebus |
| `record` | `«record»` | database |

An attribute is `{ name, type?, visibility?, static? }` and draws as
`+ name: Type`. A method is `{ name, parameters?, returns?, visibility?,
static?, abstract? }` and draws as `+ name(parameters): Returns`. Visibility
uses the UML glyphs `+` public, `#` protected, `~` package, `-` private; a
static member is underlined and an abstract method is italic. Interface
attributes describe property contracts (for example, TypeScript's
`interface Person { name: string }`); they do not imply stored implementation
state. Interfaces may also declare static constants.

## Relationships

Every relationship reads `from` -> `to`, and `kind` owns the whole notation, so
an implementation can never look like a call arrow:

| `kind` | Meaning | Line | Marker |
| --- | --- | --- | --- |
| `dependency` | `from` uses `to` | dashed | open arrow at `to` |
| `association` | `from` holds a reference to `to` | solid | open arrow at `to` |
| `inheritance` | `from` extends `to` | solid | hollow triangle at `to` |
| `realization` | `from` implements interface `to` | dashed | hollow triangle at `to` |
| `composition` | `from` owns `to` and its lifetime | solid | filled diamond at `from` |
| `aggregation` | `from` groups `to` without owning it | solid | hollow diamond at `from` |

Semantic checks: a realization runs from a non-interface to an interface
(`class/realization-target`); inheritance never crosses the interface boundary
(`class/inheritance-kind`); inheritance cannot form a cycle
(`class/inheritance-cycle`); a relationship cannot connect a type to itself.
Unknown relationship endpoints report exact spelling candidates and offer
`source-confirmed-reference` bundles when the declared types match uniquely and the edits pass verification.

## Layout

For a first draft, omit `row`, `col` and `pos` on every type. Leave the canvas,
relationship routes, sides and labels unpinned. The renderer measures the
cards, keeps related types close and tries to put supertypes above their
children. `validate class input.json --layout-json` reports the chosen cells
and effective `layout` without modifying the input. To pin positions, assign
a `row` and `col` or an absolute `pos` to every type. When copying the cells,
copy the reported `layout` too. Automatic placement can raise `typeMaxW` and
reduce `gapY` to fit long signatures.

`layout.mode: "grid"` (the default) places types by `row`/`col` on the banded
grid shared with the ERD renderer: each column takes its widest type and each
row its tallest. Types are centred in their row band so a relationship between
two types of one row is a straight line. A half-step `col` (e.g. `1.5`) centres
a type between two columns without sizing either, which is how a supertype sits
symmetrically over two subtypes; it occupies both neighbouring cells. `layout.gapX`/`gapY` (default 128/84)
leave room for markers and labels; `layout.typeW` (180) is the minimum and
`layout.typeMaxW` (300) the maximum automatic width.

To replay those cells with automatic sizing, set `ARCHIFY_CLASS_REPLAY` to
the report's top-level `replay` value on each validation or render. For
example, use `ARCHIFY_CLASS_REPLAY=auto` when the report says `"replay": "auto"`.
Keep this setting outside the JSON. Both `auto` and `compact` treat `gapX`
as a minimum and widen individual gaps for labels. `compact` also restores
compact port ordering. `fixed-gap` keeps an explicitly supplied `gapX`.
All three remeasure headers for marker space. Keep the `:wrap` suffix when
present (for example, `auto:wrap`) to restore wrapped relationship labels.
Without the setting, authored cells keep their usual spacing, headers and labels.

Members are never truncated. A type without `width` grows to its widest member
up to `typeMaxW`; longer members wrap. A wrapped method is set like formatter
output: `name(` ends the first line, parameters hang one step deeper (breaking
after commas), and `): Return` closes it. Visibility glyphs and type
annotations are set in the muted ink so member names carry the row. An authored `width` is
authoritative, and only a title that does not fit it is an error
(`class/title-text-capacity`).

Generalizations are routed vertically whenever the two types are not side by
side, so supertypes stand above their subtypes. Two or more automatic
generalizations of one kind into one supertype, from subtypes placed below it
with at least 40px of gap, draw as one hierarchy bus: a single triangle and
trunk, a horizontal bus halfway down the gap, and a drop to each subtype. The
bus is drawn from the supertype outward so a dashed realization bus keeps one
dash phase. Its `data-motion-path` carries the source-to-target route so Viewer
tokens and flow overlays follow the relationship's semantic direction. A bus
that would cross another type falls back to ordinary routes.

主干还会与完整场景中的其他关系共同检查：同一个主干组可以共享端口和线段。
主干候选若与其他组或普通关系争用标记空间、重叠走廊或形成内部交叉，
整组关系回退到现有路由器，以独立端口和走廊重新规划；无冲突的
其他主干保留。每轮回退后重新检查剩余主干，且只删除冲突组，不反复恢复尝试。
类型位置、关系种类和方向、显式 `via`、端口、路由及标签位置保持作者的控制。
此检查决定是否保留自动主干，不承诺固定路线周围满足全部自动间距或任意布局都能成功。
固定路线之间的冲突和无法绕开的复杂交叉仍遵循现有路由约束，不会修改作者指定的几何。

All other relationships use the shared orthogonal router
(`../architecture/routing.mjs`) and the shared Clean Flow, crossing, corridor,
rhythm, and label-clearance gates.

Labels sit on the segment with the most room: above a horizontal run, beside a
vertical one. `labelAt`, `labelDx`/`labelDy`, and `labelSegment` override it.

`via: []` 与省略 `via` 等价，在主干选择和回退路由前统一按无路径点处理。
非空 `via` 仍是显式几何；其他路由与标签控制不变，原始 JSON 不会被改写。

## Reader and export

An automatic canvas declares `data-reader-fit="intrinsic-height"` and a 7.5px
reader text floor, like the ERD, so a tall model scrolls instead of shrinking
members past legibility. The legend lists the relationship kinds present, drawn
in their own notation; hovering or focusing an entry dims the other kinds. Every
type is a focusable node whose passport shows its kind and `sublabel`; supplied
`sources` appear as repository evidence. The notation lives in the SVG's own
`<style>` and markers, so SVG/PNG export keeps it.

## Tested size

`examples/payment-processors.class.json` (11 types, 10 relationships, long
signatures) renders in about 0.2s and passes the showcase gates at a 7.5px
projected text minimum in a 1440px desktop reader. Wider models need more rows
rather than more columns to stay above that floor.

# Workflow browser spike

Exploratory implementation for [#1450](https://github.com/tt-a1i/archify/issues/1450).
This is Workflow-only; it does not define a stable SDK or publish an npm package.

From this directory:

```sh
npm ci
npm run build
npm run preview
npm test
```

`archify` is a local `file:../../archify` dependency. The production bundle uses
its browser ESM entry directly. Node is needed for building and testing, not for
running the generated application. `npm test` requires a Chrome/Chromium/Edge
executable; set `ARCHIFY_CHROME` when automatic discovery does not find it.

```js
import { compileWorkflow } from 'archify/renderers/workflow/workflow-compiler-browser.mjs';

const result = compileWorkflow({ workflow: JSON.parse(editorText), qualityProfile: undefined });
const diagnostics = result.diagnostics || result.receipt.diagnostics;
// One compile supplies validation, layout, raw SVG and receipt together.
if (result.ok) {
  const rawSvg = result.svg;
  // Use an SVG image, with an output adapter if needed; never insert into the parent DOM.
}
// Display result.notices independently; Git evidence is never verified here.
```

The browser entry accepts parsed JSON, not a filename. The caller owns JSON
syntax errors and unexpected internal exceptions. Classified input failures
return `ok: false`, structured `diagnostics`, a receipt, and no SVG. Success
warnings live in `receipt.diagnostics`, preserving the existing compiler result
shape. `sourceEvidence` is intentionally not accepted at this browser boundary.

Any authored node `brand` is rejected explicitly. `meta.repository` or nonempty
`nodes[*].sources` produces `browser/git-evidence-unverified` in `notices`,
without changing Workflow acceptance. Viewer settings are not applied to the
preview. Engineering Profile validation remains Architecture-only; Workflow
still receives all generated-schema constraints.

`preview.mjs` supplies the XML namespace and a small light stylesheet for an
image. It does not change raw compiler output or reproduce the full Viewer
theme/export pipeline. `main.mjs` uses a Blob URL and `<img>`, a 150 ms debounce,
document IDs/generations, and clears old previews on edits, failures and document
changes. There is no `innerHTML`, network access or runtime code generation.

The standalone test page uses a restrictive CSP and needs no `unsafe-inline` or
`unsafe-eval`. Its image policy allows `blob:`. The actual MaCaEditor CSP must
be checked separately; this example does not change it or prove compatibility
with an unavailable host policy. The Vite development server needs its own
development CSP; use the production build for the acceptance checks.

Catalogs have one source: `archify/locales/manifest.json` and its listed JSON
files. After changing those sources, run `pnpm --dir archify run
generate:browser-locales`. `pnpm run test:generated` checks freshness.

Keep `archify/NOTICE`, `LICENSE`, `LICENSE-MIT` and `THIRD_PARTY_NOTICES.md` with
redistributed code, and provide an application-accessible notices view. Review
the actual distribution's additional font/icon/dependency obligations before
shipping it. File-reading notices remain in CLI output adapters and are not
embedded in every preview SVG. This spike neither publishes a package nor
installs a live Archify Skill.

`npm test` writes screenshots and machine-readable results to
`../../out/workflow-browser/`; these run-specific outputs are not source inputs.
The [historical report](https://github.com/mikoto2000/archify/blob/97ad206a6baa4f6a621abbb9f4ffb2cfe2c7ba25/experiments/workflow-browser/REPORT.md)
and [historical evidence](https://github.com/mikoto2000/archify/tree/97ad206a6baa4f6a621abbb9f4ffb2cfe2c7ba25/experiments/workflow-browser/evidence)
remain available at the original immutable commit, including failed checks and
their limitations. They describe that revision, not the current checkout.
See [PR #1560](https://github.com/tt-a1i/archify/pull/1560) for current validation,
the review map and outstanding acceptance work.

The [native MaCaEditor validation snapshot](native-validation.json) and
[WebView2 screenshot](native-preview.png) record the specific revisions and
conditions in that receipt. They are evidence, not inputs to this demo or a
claim of signed/release-package acceptance.

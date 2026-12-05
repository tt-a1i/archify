# Workflow browser spike

Exploratory implementation for [#1450](https://github.com/tt-a1i/archify/issues/1450).
This is Workflow-only; it does not define a stable SDK or publish an npm package.

## Run the standalone demo

Use Node 22 for building and testing. From this directory:

```sh
pnpm install --frozen-lockfile
pnpm run build
pnpm test
pnpm run preview --port 4173 --strictPort
```

Open [the local demo](http://127.0.0.1:4173) and edit the preloaded Workflow JSON.
`pnpm run preview` keeps running; stop it when finished.

`archify` is a local `link:../../archify` dependency. The production bundle uses
its browser ESM entry directly. Node is needed for building and testing, not for
running the generated application. `pnpm test` requires a Chrome/Chromium/Edge
executable; set `ARCHIFY_CHROME` when automatic discovery does not find it.

## Browser API

```js
import { compileWorkflow, createBrowserWorkflowCompiler }
  from 'archify/renderers/workflow/workflow-compiler-browser.mjs';

const workflow = JSON.parse(editorText); // The host handles syntax errors.
const legacy = compileWorkflow({ workflow }); // Existing default: false.
const compile = createBrowserWorkflowCompiler({ useDiagnosticMessageIndex: true });
const result = compile({ workflow });
const diagnostics = result.diagnostics ?? result.receipt.diagnostics;
const notices = result.notices ?? [];
// One compile supplies validation, layout, raw SVG and receipt together.
if (result.ok) {
  const rawSvg = result.svg;
  // Use an SVG image, with an output adapter if needed; never insert into the parent DOM.
}
// Display notices independently; Git evidence is never verified here.
```

The browser entry accepts parsed JSON, not a filename. The caller owns JSON
syntax errors and internal exceptions outside validation. Classified input failures
return `ok: false`, structured `diagnostics`, a receipt, and no SVG. Success
warnings live in `receipt.diagnostics`, preserving the existing compiler result
shape. `sourceEvidence` is intentionally not accepted at this browser boundary.

The existing entry and factory both default to `false` for
`useDiagnosticMessageIndex`; `true` selects the existing detailed lookup policy used by Node
when `ARCHIFY_DIAGNOSTIC_FORMAT=json` is set before import. This is experimental,
not a stable SDK contract. The demo opts into `true`. The policy can affect
retry/candidate/repair decisions that consume diagnostics; it is not only a
presentation setting. Compared results require the same input, quality,
effective translation catalog/context, source-evidence conditions, supported
features and lookup policy.

Node retains externally registered locale catalogs; browser contexts are
document-local and do not read Node registrations. Schema validation precedes
document translation initialization. Unexpected exceptions from the two input
validation calls retain the legacy `workflow/input-contract` failure result;
the compiler does not catch host parsing or unrelated rendering exceptions.

Any authored node `brand` is rejected explicitly. `meta.repository` or nonempty
`nodes[*].sources` produces `browser/git-evidence-unverified` in `notices`,
without changing Workflow acceptance. Viewer settings are not applied to the
preview. Engineering Profile validation remains Architecture-only; Workflow
still receives all generated-schema constraints.

## Present the result

[`preview.mjs`](preview.mjs) supplies the XML namespace and a small light
stylesheet for an image. It does not change raw compiler output or reproduce
the full Viewer theme/export pipeline. The complete DOM integration in
[`main.mjs`](main.mjs) uses Blob URLs and `<img>`, revokes stale URLs and handles
image-load failures. It debounces edits by 150 ms and tracks document IDs and
generations to clear stale previews on edits, failures and document changes.
It never inserts SVG into the parent DOM. Compilation makes no network requests
and performs no runtime code generation.

## CSP and native MaCaEditor validation

The standalone production page has its own restrictive CSP without
`unsafe-inline` or `unsafe-eval`; its image policy permits `blob:`. The Vite
development server needs its own development policy, so use the production
build for acceptance checks.

A separate [native MaCaEditor probe](native-validation.json) exercised production
Vite assets in the real Tauri application on Windows WebView2 158.0.4370.45,
using a Rust debug build. The recorded probe passed offline diagnostics,
invalid-input recovery, document switching and hostile-input checks. It retained
the host's configured CSP and capabilities and recorded no external requests,
page errors or CSP violations.

The host policy already permits inline styles and Wasm evaluation; it is
separate from the standalone demo's policy. The receipt records different hashes
for configured and observed-response CSP, so it does not establish byte-identical
effective policies. The latest run uses Archify product source `bcd81cc3`,
MaCaEditor build source `e8d7d60f` (based on `a8e8317d`) and test driver `f737c304`.
It also exercises detailed/ordinary/legacy policy switching, invalid locales
and unread `sourceEvidence` getters. The [final validation](FINAL_VALIDATION.md)
distinguishes these native results from standalone Chrome, records timing and
bundle conditions, and links the machine-readable evidence.

The native warm compile medians are 3.3/22.5/115.3 ms for 3/20/100 nodes; the
100-node case still blocks the main thread. Worker execution remains follow-up
work. Signed/release packaging, other OS/WebViews and complete CLI-themed visual
equivalence remain unverified.

## Generated catalogs and redistribution

Catalogs have one source: `archify/locales/manifest.json` and its listed JSON
files. After changing those sources, run
`pnpm --dir archify run generate:browser-locales` from the repository root.
`pnpm run test:generated` checks freshness.

Keep `archify/NOTICE`, `LICENSE`, `LICENSE-MIT` and `THIRD_PARTY_NOTICES.md` with
redistributed code, and provide an application-accessible notices view. Review
the actual distribution's additional font/icon/dependency obligations before
shipping it. File-reading notices remain in CLI output adapters and are not
embedded in every preview SVG. This spike neither publishes a package nor
installs a live Archify Skill.

## Validation records

The versioned [historical local comparison](VALIDATION.md) preserves all 25 detailed
result rows (29 paired Node phases), command gates, existing failure analysis
and remaining gaps for `506ec6d1` → `bed1ae1f`. It records 119 executions,
including blocked prerequisites, rather than 119 successful tests. This
historical record retains its original provenance. The final validation above
records the newer compatibility fixes and final-product reruns separately.

`pnpm test` writes screenshots and machine-readable results to
`../../out/workflow-browser/`; these run-specific outputs are not source inputs.
The [historical report](https://github.com/mikoto2000/archify/blob/97ad206a6baa4f6a621abbb9f4ffb2cfe2c7ba25/experiments/workflow-browser/REPORT.md)
and [historical evidence](https://github.com/mikoto2000/archify/tree/97ad206a6baa4f6a621abbb9f4ffb2cfe2c7ba25/experiments/workflow-browser/evidence)
remain available at the original immutable commit, including failed checks and
their limitations. They describe that revision, not the current checkout.
See [PR #1560](https://github.com/tt-a1i/archify/pull/1560) for current validation,
the review map and outstanding acceptance work.

The native [preview](native-preview.png) and [diagnostic](native-diagnostic.png)
screenshots are subsequent captures of the same tested binary, clipped at capture
to omit its local-path footer. They are evidence, not inputs to this demo or a
claim of signed/release-package acceptance.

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

To reproduce the offline edit cycle, start with the three-node input from
`fixture()` in [main.mjs](main.mjs). Load the production page, switch the
browser offline, then enter `{` and inspect the syntax diagnostic. Restore the
JSON, set `edges[0].to` to a missing node and inspect the diagnostic at
`/edges/0/to`. Restore the original endpoint. The previous preview clears on
failure, and the corrected document displays an image and an empty error list.

The native probe used the MaCaEditor test integration at `f737c304` on Windows.
Point its local Archify dependency at this checkout. From the prepared MaCaEditor
checkout, run `.\scripts\test-archify-webview2.ps1 -Offline` in PowerShell to
build production assets and run the native driver in a Tauri debug wrapper.
Add `-BuildOnly` to retain a binary for a separate timing run. Keep the host CSP and capabilities
when exercising the edit cycle. The standalone preview uses lightweight styling.
Signed packages, other hosts and full Viewer theme parity are outside this probe.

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

`pnpm test` writes screenshots and machine-readable results to
`../../out/workflow-browser/`. See [PR #1560](https://github.com/tt-a1i/archify/pull/1560)
for the validation evidence, including native capture details and comparison conditions.

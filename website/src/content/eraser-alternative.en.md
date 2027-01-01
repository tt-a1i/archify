# A free, open source Eraser.io alternative for developers

Choose **Archify** if the question at review time is “Which line of code explains this arrow?” Run a local scan, ask your coding agent to draw the path and share a standalone HTML diagram with links to the evidence. Archify is free under **Apache-2.0**. Your agent or model provider may charge separately.

<span id="verdict" class="section-anchor" aria-hidden="true"></span>

## When to keep Eraser.io

Keep **Eraser.io** when engineers need to edit a diagram together in a live multiplayer SaaS workspace. A design team can draft a proposed service in [DiagramGPT](https://www.eraser.io/diagramgpt), save it in Eraser and refine it alongside the cloud document before any implementation exists.

For ongoing maintenance, hosted [Eraserbot](https://docs.eraser.io/eraserbot) can monitor selected files in a connected repository and propose diagram updates on pull requests. Choose it when you want Eraser to manage that integration.

<span id="comparison" class="section-anchor" aria-hidden="true"></span>

## Eraser.io and Archify in a design review

| Decision | Eraser.io | Archify |
| --- | --- | --- |
| Where do we start? | Prompt DiagramGPT or open a shared canvas | Scan a checkout with `code-analysis prepare` or give an agent a design brief |
| What do we review? | A shared document with a diagram and discussion | A versioned JSON source and interactive HTML with `file:line` references |
| Who updates it? | Coauthors in the workspace or a hosted Eraserbot monitor | The repository owner can regenerate the diagram and add `archify-action` drift checks in CI |
| How do we collaborate? | Edit the same document in real time | Send an offline file for review or export `.excalidraw` for a whiteboard session |

<span id="workflow" class="section-anchor" aria-hidden="true"></span>

## Trace a request through a private repository

After [installing Archify](start.html), run this from a TypeScript checkout with the installed CLI. The local static analysis step uses **zero uploads and zero LLM tokens**. The 8 language adapters are `ts` (JavaScript/TypeScript), `py`, `java`, `kotlin`, `go`, `rust`, `c` and `cpp`.

```bash
archify code-analysis prepare . --language ts --out ./out/analysis
```

**Agent authoring is a separate step.** A remote model can receive analysis results and source excerpts that the agent reads. For private work, check the agent’s permissions and use an approved internal or local model before sending this prompt.

> Read ./out/analysis and trace a checkout request from the HTTP handler to the payment client. Draw an Archify architecture diagram. Attach a file and line number to each call, flag any inferred edges and save the JSON and standalone HTML.

Check the edge into the payment client against the [source at that commit](codebase-architecture-diagram.html). An import alone does not establish that a payment occurred.

<span id="editing" class="section-anchor" aria-hidden="true"></span>

## Edit and share the review offline

Open the HTML and press **Shift+E** for offline Direct Edit. Seven diagram families are `movable`. Three allow `labels` only (sequence, timeline, waterfall). The Viewer can restore a browser draft when `localStorage` is available. Press **Save** (`Ctrl`/`⌘` + `S`) before **Done** (and confirm the save succeeded) to persist the edited standalone HTML directly; note that **Save** does not rewrite the typed source JSON, so apply durable edits to the typed source before rebuilding.

Export an editable `.excalidraw` file from the Viewer or with `archify export-excalidraw`. Editable Story slides (`.pptx`) require the CLI command `archify story pptx`. See the [offline export guide](offline-edit-excalidraw-pptx.html).

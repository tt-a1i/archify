# A free, open source Lucidchart alternative for developers

With **Archify**, one engineer can generate a code-backed HTML diagram and send it to every reviewer without buying seats. The **Apache-2.0** license carries no per-user fee. Readers open the file offline in a browser without an Archify account. Budget separately for any paid coding agent or model.

<span id="verdict" class="section-anchor" aria-hidden="true"></span>

## Who owns the diagram?

Keep **Lucidchart** for enterprise org charts that HR maintains, process maps that operations teams update by dragging shapes from stencil libraries, and documents that colleagues edit together. Use **Archify** for service boundaries that engineers verify against source on each release.

A team can use both. Keep the reporting structure in Lucidchart and attach an Archify diagram to the release showing which services the team changed.

<span id="comparison" class="section-anchor" aria-hidden="true"></span>

## Live embeds or a release snapshot?

| Reader’s task | Lucidchart | Archify |
| --- | --- | --- |
| Follow the current design | Enable Auto Update for a [Confluence Cloud embed](https://help.lucid.co/hc/en-us/articles/16957562248596-Integrate-Lucid-with-Confluence-Cloud) or embed the document in Jira | Publish a new HTML artifact when the design changes |
| Edit inside Microsoft 365 (M365) | Collaborate live in an embedded [Microsoft Teams tab](https://lucid.co/marketplace/448b06cd/microsoft-teams) | Share a file or generate editable Story slides with the CLI |
| Draw an org chart | Use employee shapes and reporting lines on a shared canvas | Use a tree for a simple hierarchy when you only need a snapshot |
| Audit a dependency | Open the team’s maintained diagram | Follow a `file:line` link to the commit under review |

Live updates depend on the integration and workspace settings. An exported file stays tied to the version you sent.

<span id="workflow" class="section-anchor" aria-hidden="true"></span>

## Replace a hand-maintained service map

1. [Install Archify](start.html) and run `archify code-analysis prepare . --language py --out ./out/analysis` in a Python checkout. The zero-upload static scan supports 8 language adapters.
2. Decide which evidence the agent can share with its configured model. Use an approved local model if source must stay on the machine.
3. Give the agent a focused request and [check the source links](codebase-architecture-diagram.html) before sharing the HTML.

> Draw an Archify architecture diagram of the order service from ./out/analysis. Show the database and queue separately. Cite the write and enqueue calls at this commit. Mark the transaction boundary only if the source proves it.

<span id="handoff" class="section-anchor" aria-hidden="true"></span>

## What can reviewers change offline?

Press **Shift+E** in the HTML Viewer for offline Direct Edit. Move nodes on 7 `movable` families, including architecture. For sequence, timeline and waterfall, the 3 `labels`-only families, the layout stays fixed. The Viewer restores browser drafts when `localStorage` is available. Press **Save** (`Ctrl`/`⌘` + `S`) before **Done** to persist the edited standalone HTML directly while leaving the typed source unchanged.

For a workshop, export `.excalidraw` in the Viewer or run `archify export-excalidraw`. For an editable `.pptx` deck, use the CLI-only `archify story pptx` command. Neither file stays connected to a live Lucidchart document.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/archify-lockup-dark.svg" />
    <img src="docs/assets/archify-lockup-light.svg" alt="Archify" width="440" height="121" />
  </picture>
</p>
<h3 align="center">Interactive &amp; editable diagramming for AI agents — turn ideas, docs, or codebases into validated HTML visuals with offline <code>Shift+E</code> Direct Edit.</h3>

<p align="center"><img src="docs/assets/archify-readme-hero.png" alt="Archify — interactive and editable diagrams" width="960" /></p>

<p align="center"><strong>Official channels：</strong> <a href="https://archify.si">archify.si</a> · <a href="https://github.com/tt-a1i/archify">GitHub</a><br/>Archify is free and open source. Third-party online services and paid plans are operated by their respective providers and do not represent Archify. <a href="#official-services">Service details →</a></p>

<p align="center">Describe an idea, doc, or repository to Claude Code, Codex, Cursor, or Devin, and Archify generates a validated, standalone interactive &amp; editable HTML diagram you can refine offline with <code>Shift+E</code> Direct Edit (7 movable types; <code>sequence</code>, <code>timeline</code> &amp; <code>waterfall</code> stay in <code>labels</code> mode; save edited standalone HTML via <code>Ctrl</code>/<code>⌘</code>+<code>S</code>) — plus one-page explainers for deep dives, travel itineraries, and learning maps.</p>

<p align="center"><strong>10 diagram types · Offline Shift+E Direct Edit · 8 presets (4 hand-drawn) · .excalidraw &amp; CLI-only .pptx export · 8-language Diagnosis (incl. Kotlin) · archify-action CI drift guard · 10 Viewer locales · One-page answers</strong></p>

<p align="center"><strong>Try in browser (zero install):</strong> <a href="https://archify.si/mermaid-editor"><strong>Open the Free Online Mermaid Converter →</strong></a> — paste a Mermaid diagram (<code>flowchart</code>, <code>sequenceDiagram</code>, <code>stateDiagram-v2</code>, <code>erDiagram</code>, <code>classDiagram</code>, <code>timeline</code>) and convert it to clean, editable HTML, deterministic SVG + <code>.excalidraw</code> right in your browser (no sign-up, zero upload).</p>

<p align="center"><strong>Local stdio MCP Server:</strong> Run <code>node &lt;skill-dir&gt;/bin/archify.mjs mcp</code> (8 deterministic tools: <code>archify_get_template</code>, <code>archify_validate</code>, <code>archify_render</code>, <code>archify_finalize</code>, <code>archify_export_excalidraw</code>, <code>archify_code_analysis</code>, <code>archify_story_pptx</code>, <code>archify_compare</code>) — <a href="docs/mcp.md">docs/mcp.md</a> · <a href="https://archify.si/mcp">archify.si/mcp</a> (<code>@tt-a1i/archify-mcp</code> is planned, not yet published on npm).</p>

<p align="center">See what the community is creating—and imagine what you could make next.</p>

<p align="center">
  <a href="https://archify.si/gallery"><strong>Live demos</strong></a> &nbsp;·&nbsp;
  <a href="#start"><strong>Get started</strong></a> &nbsp;·&nbsp;
  <a href="https://archify.si/guide"><strong>Scenario guide</strong></a> &nbsp;·&nbsp;
  <a href="#community"><strong>Community</strong></a> &nbsp;·&nbsp;
  <a href="./README_ZH.md"><strong>简体中文</strong></a> &nbsp;·&nbsp;
  <a href="./README_JA.md"><strong>日本語</strong></a> &nbsp;·&nbsp;
  <a href="./README_KO.md"><strong>한국어</strong></a>
</p>

<p align="center">
  <a href="https://trendshift.io/repositories/31352?utm_source=repository-badge&amp;utm_medium=badge&amp;utm_campaign=badge-repository-31352" target="_blank" rel="noopener noreferrer"><img src="https://trendshift.io/api/badge/repositories/31352" alt="tt-a1i/archify | Trendshift" width="250" height="55" /></a>
</p>

<p align="center">
  <a href="https://github.com/tt-a1i/archify/stargazers"><img src="https://img.shields.io/github/stars/tt-a1i/archify?style=flat-square&amp;color=E5B650&amp;logo=github&amp;label=Stars" alt="GitHub stars" /></a>
  <a href="https://skills.sh/tt-a1i/archify/archify"><img src="https://img.shields.io/badge/installs-200K%2B-0EA5E9?style=flat-square" alt="200K+ installs on skills.sh" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-22c55e?style=flat-square" alt="Apache License 2.0" /></a>
  <a href="#installation-options"><img src="https://img.shields.io/badge/works_with-Claude_Code_%7C_Codex_%7C_Cursor_%7C_OpenCode_%7C_Copilot-7C3AED?style=flat-square" alt="Works with Claude Code, Codex, Cursor, OpenCode, and GitHub Copilot" /></a>
  <a href="CHANGELOG.md#350--2026-12-27"><img src="https://img.shields.io/badge/version-3.5.0-0891b2?style=flat-square" alt="Stable version 3.5.0" /></a>
</p>

<p align="center">
  <a href="https://archify.si/"><img src="https://img.shields.io/badge/Website-0891B2?style=for-the-badge" alt="Archify website" /></a>
  <a href="https://discord.gg/6xWMjgCeUq"><img src="https://img.shields.io/badge/Discord-5865F2?style=for-the-badge&amp;logo=discord&amp;logoColor=white" alt="Join Archify on Discord" /></a>
  <a href="#community"><img src="https://img.shields.io/badge/WeChat-07C160?style=for-the-badge&amp;logo=wechat&amp;logoColor=white" alt="Archify WeChat group" /></a>
  <a href="#community"><img src="https://img.shields.io/badge/QQ-1688D8?style=for-the-badge&amp;logo=qq&amp;logoColor=white" alt="Archify QQ group" /></a>
  <a href="https://x.com/t20000622yy"><img src="https://img.shields.io/badge/Creator_on_X-181717?style=for-the-badge&amp;logo=x&amp;logoColor=white" alt="Follow the creator on X" /></a>
  <a href="#support-archify"><img src="https://img.shields.io/badge/Support-E2500E?style=for-the-badge" alt="Support Archify" /></a>
</p>

<p align="center"><a href="#sponsors"><strong>❤️ Partners & sponsors: Devin · Modelflare · OpenLux · Yuzuapi</strong></a></p>

## See Archify in action

<!-- archify-launch-video -->

https://github.com/user-attachments/assets/6a0d6637-e3af-43af-a733-4b4b53da0542

**One sentence. Your repo, mapped.** Watch the 60-second tour: map a whole repository, put the findings on your architecture diagram, walk through a real PR, and export it as video. [Try the interactive examples ↗](https://archify.si/gallery) · [Inspect a demo PR walkthrough ↗](https://github.com/tt-a1i/pr-lens-demo/pull/5)

<a id="sponsors"></a>

## ❤️ Sponsors

<table>
<tr>
<td align="center" valign="top">
  <a href="https://devin.ai"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/sponsors/Devin_Primary_Logo_Light.svg" />
    <img src="docs/assets/sponsors/Devin_Primary_Logo.svg" alt="Devin" width="320" />
  </picture></a><br/>
  Much of Archify's development and automated PR review runs on Devin, so we feature it here on our own initiative to help more developers discover it.<br/><br/>
  <strong><a href="https://devin.ai">Visit Devin →</a></strong>
</td>
</tr>
</table>

<table>
<tr>
<td colspan="2" align="center" valign="middle"><a href="https://modelflare.dev/sign-up?utm_source=github&amp;utm_campaign=archify"><img src="docs/assets/sponsors/modelflare-banner-en.png" alt="Modelflare" width="660" /></a><br/><strong><a href="https://modelflare.dev/sign-up?utm_source=github&amp;utm_campaign=archify">Modelflare: Leading AI models at lower cost, without compromising performance</a></strong><br/><br/>Modelflare is a reliable AI gateway operated by Havenbyte LLC, a U.S.-registered company. Access 80+ models through one platform, including GPT, Claude, Gemini, Grok, and image and video generation models. We welcome business partnerships and enterprise inquiries worldwide.<br/><br/><strong>Cache hit-rate guarantee:</strong> Select OpenAI Price Priority, Stable, and Premium groups offer daily cache hit-rate guarantees of 65%, 75%, or 85%, depending on the group. If eligible requests fall short of the target, Modelflare credits the difference. Once settled, the credit appears in your usage dashboard.<br/><br/><strong>Special rates:</strong> A single US$20 top-up unlocks the GPT special-rate group with a 0.015× price multiplier. A single US$50 top-up unlocks the Claude special-rate group with a 0.1× price multiplier. Sign up through this exclusive link to receive US$0.25 in credits.<br/><br/><a href="https://modelflare.dev/sign-up?utm_source=github&amp;utm_campaign=archify">Get started with Modelflare →</a></td>
</tr>
<tr>
<td align="center" width="240"><a href="https://www.openlux.ai/register?channel=c_qdvanbpc"><img src="docs/assets/sponsors/openlux-logo.png" alt="OpenLux" width="200" /></a><br/><strong><a href="https://www.openlux.ai/register?channel=c_qdvanbpc">OpenLux</a></strong></td>
<td>Thank you to OpenLux for sponsoring this project! OpenLux is an all-in-one AI platform for businesses, bringing together leading AI models from major providers worldwide. With fast, reliable service and responsive technical support, OpenLux offers base pricing for Claude, OpenAI, and Gemini models as low as 8.82%, 4%, and 8% of official rates, respectively.<br/><br/>Exclusive offer for Archify users: Sign up through our referral link and enjoy up to 7.5% off credit top-ups!<br/><br/><a href="https://www.openlux.ai/register?channel=c_qdvanbpc">Get started with OpenLux →</a></td>
</tr>
<tr>
<td align="center" width="240"><a href="https://yuzuapi.com/auth.html?ref=TB69UI5JJ0CF"><picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/sponsors/yuzuapi-logo-dark.svg" />
  <img src="docs/assets/sponsors/yuzuapi-logo-light.svg" alt="Yuzuapi 柚子API" width="200" />
</picture></a><br/><strong><a href="https://yuzuapi.com/auth.html?ref=TB69UI5JJ0CF">Yuzuapi</a></strong></td>
<td>Yuzu API: an API relay built for developers, with enterprise-grade reliability and support you can trace back to every request. Claude models start at 0.2x the official price, and Codex models at 0.1x. We show 24-hour connectivity for every model, and our troubleshooting guide helps you get set up smoothly. Pay-as-you-go billing with dependable after-sales support. Sign up through Archify to get an exclusive $0.5 trial credit.<br/><br/><a href="https://yuzuapi.com/auth.html?ref=TB69UI5JJ0CF">Get started with Yuzuapi →</a></td>
</tr>
</table>

> Want to sponsor Archify? [Contact us by email.](mailto:2801884530@qq.com)

<a id="start"></a>

### Install, then describe your idea

Works with Cursor, Claude Code, Codex CLI, and OpenCode. See installation options below for additional integrations.

**With an AI agent.** Paste this:

```text
Install Archify for me by reading https://raw.githubusercontent.com/tt-a1i/archify/main/llms.txt
```

Send this to your agent:

```text
Use Archify to diagram a web request: Browser calls the API,
the API checks Redis, and a cache miss queries PostgreSQL and fills the cache.
```

Then continue: “Add authentication”, “Highlight the cache-miss path”, or “Switch to the light theme”.

**No repository is required:** start with a description, or ask your agent to read a repository for a source-backed architecture diagram.

[Choose your agent](https://archify.si/start?agent=cursor&type=architecture) · [Installation details and update checks](#quick-start) · [Create and check diagrams with your agent](https://archify.si/agent-diagrams) · [Compare Mermaid, draw.io, D2 and Archify](https://archify.si/compare) · [Cache-miss sequence example](https://archify.si/cases/cache-miss-flow)

## Ask a question, get a one-page answer

Not every answer is one diagram. Ask your agent to answer as a page and Archify builds an **explainer**: the conclusion first, then one panel per question, with tables, steps, charts, code and validated diagrams.

[![An explainer page: the answer first, then steps beside the sequence diagram they walk through](docs/assets/explainer-tls-en.png)](https://archify.si/cases/explainer/tls-first-visit.html)

- **Conclusion first.** The answer and its reasons lead; every panel takes one question.
- **Diagrams that explain.** Steps sit beside the diagram they walk through and light its parts as you read. Click any node to open the full interactive view.
- **Easy to check.** Claims cite numbered sources; repository excerpts are pinned to a commit and open in a source card.
- **Easy to share.** One HTML file with four styles and light or dark themes. Export a PNG, WebP or JPG long image, or print to PDF. Ask about any panel to get a follow-up your agent can use to revise just that panel.

```text
Use Archify to answer as one page: our API's P99 went from 80 ms to 600 ms
while the mean barely moved. What is the likely cause, and how should we investigate?
```

The default `offer` mode answers in chat first and may suggest an Explainer once per conversation for a complex flow, a diagnosis, a comparison or a report. Ask for an Explainer or a page to create it directly.

To change the default, tell your agent or add a line to its global rules file (such as `~/.codex/AGENTS.md` or `~/.claude/CLAUDE.md`). Use `[archify explainer: on-demand]` to silence offers, `[archify explainer: proactive]` to make pages automatically for eligible complex answers, or `[archify explainer: always-on]` to add a compact page to each eligible reply that reaches a conclusion. Remove the line to restore `offer`.

Live examples: [First HTTPS visit](https://archify.si/cases/explainer/tls-first-visit.html) · [P99 latency (Chinese)](https://archify.si/cases/explainer/p99-tail-latency.html) · [How Archify finalize works, from the source (Chinese)](https://archify.si/cases/explainer/finalize-delivery.html) · [First rental checklist (Chinese)](https://archify.si/cases/explainer/first-rental.html)

## Show what matters

| Explain an agent workflow | Follow a cache miss | Explore service relationships |
|---|---|---|
| [![Agent workflow tracing everything the planner drives](docs/assets/archify-demo-reach.png)](https://archify.si/gallery/artifacts/agent-tool-call.workflow.html?theme=dark&present=1#focus=planner&reach=downstream) | [![Cache-miss sequence showing the Web App to Postgres route](docs/assets/archify-demo-route.png)](https://archify.si/gallery/artifacts/cache-miss.sequence.html?theme=dark&present=1#route=web~db) | [![Production architecture comparing backend and database roles](docs/assets/archify-demo-lens.png)](https://archify.si/gallery/artifacts/production-deployment.architecture.html?theme=dark&present=1#lens=backend~database) |
| Trace everything downstream of one step. | Highlight the path from web app to database. | Focus on authored backend and database connections. |

The [Proof Lab](https://archify.si/gallery) includes 16 scenarios, their JSON sources and receipts for 144 checks.

### Understand a real repository

<sub>CODE → DIAGRAM · A source-backed system map</sub>

[![MCO runtime architecture generated from the public mco-org/mco repository](docs/assets/mco-runtime-share-card.png)](https://archify.si/cases/mco-runtime.architecture.html?theme=dark&present=1)

Archify traced [`mco-org/mco`](https://github.com/mco-org/mco) at `9f1a1cf` and produced this checked map. **[Open it ↗](https://archify.si/cases/mco-runtime.architecture.html?theme=dark&present=1)** · [read the MCO case](https://archify.si/cases/mco-runtime) · [Dify plugin sandbox case](https://archify.si/cases/dify-plugin-sandbox) · [trace reach ↗](https://archify.si/cases/mco-runtime.architecture.html?theme=dark#focus=router&reach=downstream) · [typed source](docs/cases/mco-runtime.architecture.json)

### Diagnose a repository

<sub>CODE ANALYSIS · Built into the Skill</sub>

| Dependency star map | 3D model of the same run |
|---|---|
| [![Atlas star map: modules around a ring, file dependencies drawn across it, findings and coupling in the side panel](docs/assets/code-analysis-views/atlas.png)](archify/modules/code-analysis/docs/USAGE.md) | [![Atlas 3D: the most-depended-on module as the trunk, other modules branching at the height of their dependency layer](docs/assets/code-analysis-views/atlas-3d.png)](archify/modules/code-analysis/docs/USAGE.md) |

**Architecture Diagnosis** reads a repository and shows how it actually hangs together: dependency cycles, tightly coupled modules, complexity hotspots and layer-rule breaks, each linked to the source behind it, with a fix task you can hand back to your agent. Pair it with an architecture diagram and every component shows its issue count. Prepare an offline HTML report for JS/TS, Python, Java, Kotlin, Go, Rust, C or C++. Kotlin covers dependencies, complexity and lexical calls. See the [language matrix](archify/modules/code-analysis/docs/LANGUAGE-REFERENCE.md#capability-matrix) for question support, duplicate detection and external tools.

```text
Use archify Code Analysis on this repository: show module coupling, dependency cycles and hotspots.
```

[Code Analysis guide](archify/modules/code-analysis/docs/USAGE.md)

### Walk through it as a story, or a pull request

<sub>STORY · PR WALKTHROUGH</sub>

- **Story decks & video.** Add a guided walkthrough with a timeline and captions. Combine diagrams on a Stage page and step through them in presenter mode. **Export → Story video** records 1080p WebM or MP4 at 60 fps by default. The CLI accepts integer frame rates for `story video` (`--fps 1..120`) and exports editable PowerPoint decks with `archify story pptx` (`.pptx`). [Story authoring](archify/references/story-authoring.md)
- **PR walkthrough & CI drift guard.** Ask your agent to mark changes from a PR or branch in a local diagram pack. With your approval, it can attach light and dark SVGs to a GitHub PR or a single-theme SVG per view to a GitLab MR. The `archify-pr` Skill can offer a walkthrough for material changes. For automated CI checks, the [`archify-action` GitHub Action](integrations/github-action/action.yml) supports `fail-on-drift` and sticky PR comments. [PR review](archify/references/pr-review.md)

```text
Use archify to add a guided story to this diagram and export it as a video.
```

### Easy to extend. More ways to make it yours.

<sub>COMMUNITY STORIES · Selected examples shared by users</sub>

**Keep building after the diagram is generated.** Archify is open source and its output is standalone HTML. Ask your agent to adapt it, connect useful links, or add interactions for your own workflow. Community creations already span team collaboration, travel planning, legal citation checks, contract review, and incident retrospectives. These are just a few examples.

One user started with a hand-drawn multi-agent architecture, turned it into an interactive diagram, then added a Kimi execution pool through conversation. Others asked their agent to read a project and brought the resulting architecture into Feishu or DingTalk for team discussion.

Another user turned a Shanghai CityWalk guide into a four-day itinerary: switch between days, inspect a stop, and jump to Amap, Xiaohongshu, or Dianping. The author also added arrival check-ins and stop notes, turning the itinerary into a small tool to use during the trip. These extensions were added by the community author for this particular artifact.

**[▶ Explore the interactive Shanghai CityWalk](https://archify.si/cases/community/shanghai-citywalk.html)**

[![A community-created four-day Shanghai CityWalk itinerary](docs/assets/community/shanghai-citywalk.png)](https://archify.si/cases/community/shanghai-citywalk.html)

**[▶ Try the interactive version](https://archify.si/cases/community/shanghai-citywalk.html)** · Switch between D1–D4 and click a place to explore.

<sub>Community artifact · Shanghai CityWalk · Four days of routes and place links</sub>

### Download it. Open it. Explore it.

The output is a self-contained HTML file. Download it and open it in your browser to use the node details and path exploration included in that artifact. No Archify installation is needed to view it. Send the HTML to someone else and the interactions go with it; external websites and map links need a network connection.

**[Explore the Shanghai CityWalk ↗](https://archify.si/cases/community/shanghai-citywalk.html)** · **[Download HTML ↓](https://github.com/tt-a1i/archify/raw/refs/heads/main/docs/cases/community/shanghai-citywalk.html)**

<sub>Try switching between D1–D4, opening a place card, or following a map link. Times and place information reflect the author's original itinerary.</sub>

## Community and recognition

- **#1 on GitHub Trending's weekly, all-language repository list.** [Ranking screenshot published by the creator on September 1, 2026](https://x.com/t20000622yy/status/2094656813576880285), with all languages and “This week” selected.
- **Featured and interviewed by QbitAI.** [Project feature](https://www.qbitai.com/2026/09/482469.html) · [The developer's story](https://www.qbitai.com/2026/09/488519.html).
- **Shared with developer communities.** [midudev's post](https://x.com/midudev/status/2094425974406320207).

<sub>A selection of public coverage, community shares, and historical milestones. Follow the links for dates and sources.</sub>

## Preview

<details>
<summary>Themes, exports, and share cards</summary>

Same diagram, two themes, one click to switch:

| Dark | Light |
|---|---|
| ![Dark theme](docs/assets/archify-dark.png) | ![Light theme](docs/assets/archify-light.png) |

The Export menu copies PNG to the clipboard and downloads static or motion formats:

![Export menu](docs/assets/archify-menu.png)

After tracing a route, **Export → Route Share Card** downloads that authored path as a 1200×630 PNG with the full diagram retained for context.

![Route Share Card showing the exact Users to API Server path with the full architecture retained as context](docs/assets/archify-route-share-card.png)

After tracing authored `Upstream` or `Downstream` reach, **Export → Reach Share Card** captures that exact reading without claiming runtime impact.

![MCO downstream Reach Share Card showing authored relationships from Command Router](docs/assets/mco-runtime-reach-share-card.png)

Open [`examples/web-app.html`](examples/web-app.html) locally to try the complete viewer.

</details>

## Quick start

**Current stable version:** `v3.5.0`. See [Changelog](CHANGELOG.md#350--2026-12-27).

### 1. Install

**With an AI agent**

Paste this to your agent:

```text
Install Archify for me by reading https://raw.githubusercontent.com/tt-a1i/archify/main/llms.txt
```

Or install without prompts. Pass one agent, or repeat `--agent` for every switcher target (`cursor`, `codex`, `claude-code`, `opencode`, `github-copilot`, `devin`). `--copy` copies the skill instead of symlinking:

Cursor only:

```bash
npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent cursor --global --copy --yes
```

Or, only if you want all listed agents (on native Windows, install Devin separately without `--global`):

```bash
npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent cursor --agent codex --agent claude-code --agent opencode --agent github-copilot --agent devin --global --copy --yes
```

The default install includes the `archify-pr` companion. It stays silent for docs, lockfiles, formatting and other small changes and offers a diagram only for material diffs while you prepare a PR. Add `[archify pr: on-demand]` to your agent's global rules file to disable those offers. To keep only `/archify`, remove the companion with `npx -y skills@latest remove archify-pr --agent cursor --global --yes` (omit `--global` for a project-only install). If you already have only `/archify`, add the companion with `npx -y skills@latest add https://archify.si --skill archify-pr --agent cursor --global --copy --yes`.

<details>
<summary>More installation options and update-check details</summary>

To try without installing:

```bash
npx skills use tt-a1i/archify@archify --agent codex
```

[DSH community opt-in](integrations/deepseek-harness/README.md): `dsh plugin --profile web add @tt-a1i/archify-dsh@1.3.0`

The [agent switcher](https://archify.si/start?agent=cursor&type=architecture) covers `cursor`, `codex`, `claude-code`, `opencode`, `github-copilot`, and `devin`.

Archify may GET the fixed stable manifest solely to show an optional reminder; it never downloads or installs updates. Successful checks wait about 24 hours (±20%); active use retries failures after 6, then 24 hours. The server sees normal HTTP metadata (IP and time), but receives no version, Agent, project data, prompts, account/device ID, or ETag. You decide whether and when to update. Set `ARCHIFY_UPDATE_CHECK_DISABLED=1` to disable networking and reminder-state writes. A slow check can finish in the background and show its reminder on the next delivery. When an update is known, delivered pages show a dismissible notice in the top bar on wide diagrams when space allows, and in the footer otherwise. The notice works offline and makes zero network requests. It includes a one-click copy button for an Agent update prompt and a release notes link. Pass `--no-update-notice` or set `ARCHIFY_UPDATE_NOTICE_DISABLED=1` to keep pages unchanged.

</details>

### Stay updated

- **Get release notifications:** select **Watch → Custom → Releases** at the top of this GitHub repository. Starring the project does not subscribe you to release notifications.
- **See what changed:** [Release notes](https://github.com/tt-a1i/archify/releases).
- **Use a feed reader:** [Subscribe to the release feed](https://github.com/tt-a1i/archify/releases.atom).

Installations with the update checker also check for newer stable releases during diagram delivery and can show a reminder. Older installations without the checker need a manual update to gain this feature. You choose whether and when to upgrade; Archify never installs updates automatically.

### 2. Start from a description — no repository required

```text
Use Archify to draw: Browser -> API -> Redis cache -> PostgreSQL fallback.
```

For source evidence, open a repository and ask:

```text
Analyze this repository, then use archify to create a high-level runtime architecture diagram.
Show 8–12 core components, one primary path, external dependencies, and trust boundaries.
Put supporting detail in cards instead of adding more edges.
```

For a [repository diagram](archify/references/repository-authoring.md), `draft` collects committed source excerpts in `EVIDENCE.md`. The agent checks the evidence, then runs `build --session <file> --patch patch.json` to compile the diagram and run delivery checks.

Archify’s built-in **Architecture Diagnosis** maps repository dependencies as a radial star map and a rotatable 3D model. It also shows issue counts on each component of your architecture diagram, with links to the source behind findings such as dependency cycles and dependencies missing from the diagram. When Archify finds eligible source files for a repository-backed architecture diagram, it can offer Diagnosis in the delivery summary. Some diagrams also have a **Code Analysis** button with details. Analysis starts only with your approval. See the [Code Analysis guide](archify/modules/code-analysis/docs/USAGE.md).

```text
Use archify Code Analysis on this repository: show module coupling, dependency cycles and hotspots.
```

### 3. Refine in chat

Continue with focused requests such as `add Redis`, `move auth to the left`, or `highlight the rollback path`. Archify keeps the typed source available for targeted iteration.

## Try it in DeepSeek Harness

<p align="center"><a href="integrations/deepseek-harness/README.md"><img src="docs/assets/archify-dsh-lockup.svg" alt="Archify × DSH" width="440" /></a></p>

Archify also runs in [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (DSH) through **`@tt-a1i/archify-dsh`**, a community plugin. Version 1.3.0 bundles both the Archify 3.5.0 and companion `archify-pr` Skills, so one command adds diagrams, PR walkthroughs, one-page answers and Code Analysis to your dsh sessions:

```bash
dsh plugin --profile web add @tt-a1i/archify-dsh@1.3.0
```

Then ask: `Use the archify skill to map this repository's runtime architecture.`

<p align="center"><a href="integrations/deepseek-harness/README.md#install"><img src="https://img.shields.io/badge/Try_Archify_%C3%97_DSH-Install_guide_%E2%86%92-0856F5?style=for-the-badge" alt="Try Archify × DSH: install guide" /></a></p>

<sub>Community integration for the developer-preview `@deepseek-ai/dsh@0.4.0-rc.2`. Adapter Node: `^22.19.0 || >=24.0.0`; DSH host Node: `^24.22.3 || >=26.13.1` (Node 22 passed the release gate). Not an official DeepSeek product. See the [install guide](integrations/deepseek-harness/README.md) for compatibility, upgrades and removal.</sub>

## Choose the right diagram

<details>
<summary>Ten diagram types, architecture comparisons, and examples</summary>


| Type | Best for | Include in your prompt |
|---|---|---|
| **Architecture** | Components, services, storage, boundaries | Scope, core components, primary path |
| **Workflow** | CI/CD, approvals, tool calls, runbooks | Participants, order, branches, exceptions |
| **Sequence** | API calls, cache fallback, auth, async traces | Callers, callees, returns, timing |
| **Data Flow** | Pipelines, lineage, PII, consumers | Sources, transforms, stores, boundaries |
| **Lifecycle** | States, retries, waits, terminal outcomes | States, events, retry and cancellation paths |
| **ERD** | Database schemas: tables, columns, keys, cardinality | Tables, every column with its type, primary/foreign/unique keys, relationship cardinality |
| **Class** | Classes, interfaces, selected members, type relationships | Types, key members, inheritance and implementations, composition, dependencies |
| **Tree** | Single-parent hierarchies: repositories, modules, capability breakdowns | Root, levels, what each branch contains |
| **Timeline** | When things happened: incident reviews, release histories | Timestamps with time zone, events, source lanes, whether times are observed or illustrative |
| **Waterfall** | Where the time went in one request or agent run | Spans, start times and durations, nesting, whether timings are measured or illustrative |

Architecture's optional `deployment-ownership` profile fails closed when authored owners, region placement, private database scope, or named crossings are missing; it is never implicit and does not inspect live infrastructure. See the [checked deployment proof](https://archify.si/gallery#proof-deployment-ownership).

For design or PR review, Architecture Delta compares validated Before / Delta / After snapshots with a machine receipt. Select an authored change or play one finite, viewer-only Review; it infers no impact, risk, or merge safety.

`node archify/bin/archify.mjs compare architecture base.json head.json architecture-delta.html --json`

[![Architecture Delta showing added, removed, changed, and moved authored facts](docs/assets/architecture-delta-proof.jpg)](examples/checkout-platform-delta.html)

Not sure which one fits? Use the [interactive scenario guide](https://archify.si/guide), or ask the zero-dependency CLI:

```bash
node archify/bin/archify.mjs guide "Show an API request with Redis cache miss"
node archify/bin/archify.mjs guide "Map Kafka topics, consumer groups, replay, and DLQ" --json
```

Workflow keeps the happy path clear across lanes:

![Workflow example](docs/assets/archify-workflow.png)

Sequence explains one interaction over time:

![Sequence example](docs/assets/archify-sequence.png)

Data Flow makes movement and sensitivity boundaries explicit:

![Data Flow example](docs/assets/archify-dataflow.png)

Lifecycle separates progress, waits, retries, and terminal outcomes:

![Lifecycle example](docs/assets/archify-lifecycle.png)

New in 3.1: ERD, Class, Tree, Timeline and Waterfall.

ERD keeps tables, every column and key, and relationship cardinality together:

![ERD example: an order management schema with customer, order, payment, inventory, product and order item tables grouped by domain](docs/assets/archify-erd.png)

Class shows contracts, selected members, and which types depend on or implement them:

![Class example: OrderService depends on the PaymentGateway interface, implemented by card and wallet gateways](docs/assets/archify-class.png)

Tree shows single-parent containment, such as a capability breakdown:

![Tree example: a payment platform broken down into orders, payments and operations capabilities](docs/assets/archify-tree.png)

Timeline places events on one proportional clock, with a lane per source:

![Timeline example: an illustrative payment incident with release, monitoring and response events on one clock](docs/assets/archify-timeline.png)

Waterfall shows where the time went across nested and overlapping spans:

![Waterfall example: illustrative timing of a checkout request where inventory lookup and discount calculation run concurrently](docs/assets/archify-waterfall.png)

Explore these examples: [`ERD`](https://archify.si/gallery/artifacts/orders.erd.html) · [`Class`](https://archify.si/gallery/artifacts/payments.class.html) · [`Tree`](https://archify.si/gallery/artifacts/payment-platform.tree.html) · [`Timeline`](https://archify.si/gallery/artifacts/payment-incident.timeline.html) · [`Waterfall`](https://archify.si/gallery/artifacts/checkout-request.waterfall.html). The Timeline and Waterfall examples use illustrative data; treat timestamps or durations as real only when they come from logs or traces.

Architecture examples: [`web-app`](examples/web-app.html) · [`Archify pipeline`](examples/archify-repo.html) · [`grid placement`](examples/archify-repo-grid.html) · [`desktop agent`](examples/maka-architecture.html)

</details>

## Why Archify

| Understand the structure | Walk through the story |
|---|---|
| Map components, workflows, and relationships from code or a description. | Explore nodes, follow paths, and share any view as a link. |
| **Extend it your way** | **Share the result** |
| Keep an editable source and build on the open-source code or generated HTML with your own interactions and use cases. | Share a self-contained HTML file or export images, video, and share cards. |

<details>
<summary>The engineering behind the experience</summary>


- **Layout judgment, with automatic placement when you want it** — the agent chooses hierarchy, spacing, routes, and emphasis. Architecture diagrams can opt into `layout.mode: "auto"`, which places components from their relationships and keeps any positions and routes you author fixed, and shared automatic endpoints spread deterministically instead of piling arrows on one midpoint.
- **Typed JSON IR** — every renderer-backed mode has a schema and reproducible source.
- **Showcase validation** — checks cover schema, layout, HTML/SVG, routing and label clearance.
- **Failures come with a repair receipt** — `validate --json` and `deliver --json` return stable rule codes, the exact subject, measured evidence, and only supported repair controls instead of a Node stack or an unstructured retry guess.
- **Last-good live preview** — an optional desktop loop watches one JSON file, refreshes only after the latest candidate passes every gate, and keeps the previous verified diagram visible when a save is incomplete or invalid.
- **Truthful interaction** — focus, upstream/downstream reach, exact routes, role comparison, and stories reuse authored nodes and relationships instead of inventing topology or claiming runtime impact.
- **Source evidence** — the accessible label of a source-backed node includes the source count. Focus the node to see Git-verified paths and any pinned line ranges in Passport.
- **Portable by default** — the result is one HTML file; full-diagram exports omit temporary controls and selections.

Archify is not a general-purpose drawing editor or a Mermaid theme. It turns technical intent into a communication artifact.

</details>

## How it works

<details>
<summary>Generation, validation, preview, and delivery details</summary>

| Step | What happens |
|---|---|
| **Generate** | The agent creates typed JSON IR from your description. |
| **Validate** | Bundled validators and layout rules check the source; failures identify the exact local repair in machine-readable JSON. |
| **Preview (optional)** | A loopback-only desktop session watches one source and reloads only verified revisions; failures keep the last-good artifact. |
| **Deliver** | `deliver` writes the checked HTML and receipt. Native `finalize` then runs a strict provenance check and browser check on the delivered file. |
| **Iterate** | The agent updates the source while unrelated structure stays stable. |

Useful repository commands:

```bash
cd archify
node bin/archify.mjs doctor
node bin/archify.mjs demo /tmp/archify-demo
node bin/archify.mjs guide "Show CI/CD checks, approval, deploy, and rollback"
node bin/archify.mjs validate workflow examples/agent-tool-call.workflow.json --quality showcase --json
node bin/archify.mjs preview workflow examples/agent-tool-call.workflow.json /tmp/workflow.html --quality showcase
node bin/archify.mjs deliver workflow examples/agent-tool-call.workflow.json /tmp/workflow.html --quality showcase --open --json
```

`preview` is an explicit loopback-only desktop mode: it watches one JSON file on a random `127.0.0.1` port, keeps the last verified output through failures, stops with Ctrl-C, and adds no generated-HTML runtime. Use `--no-open` for tests or manual URL opening.

`deliver --open` is an opt-in one-shot handoff after commit. Opener failure preserves success; JSON remains on stdout and the absolute fallback path goes to stderr.

On failure, `validate --json` and `deliver --json` emit one JSON object. For an editable draft, use the affected subject's `supportedFixes`. If the same issue survives two focused repairs, inspect the measurements or contract, retry once with that evidence and report any remaining gap. [Repair limits](archify/references/delivery-contract.md#failed-finalize-and-candidate-repair) apply per issue. Visual review is separate.

Settings:

```json
{
  "meta": {
    "locale": "en",
    "visual_preset": "signal-flow"
  }
}
```

`meta.locale` localizes page title, Legend, states/errors, a11y, HTML/SVG `lang`—never authored content. `en`, `zh-CN`, `zh-TW`, `es`, `ko`, `ar`, `ru`, `th`, `ja`, and `pt-BR` are bundled and need only `meta.locale`; `meta.translations` (canonical message key → translated string) overrides individual keys and keeps the rest of the language. Other languages supply their catalog there (see `archify/examples/locales/`), or the renderer falls back to English and discloses it.

Omit `meta.animation`. The Viewer starts in Still unless the reader has saved a Live preference. Legacy `trace` and `none` values are accepted but do not control startup motion.

</details>

## Explore and share the output

Set `meta.visual_preset` for the initial style or press `S` to cycle through **8 visual presets**. Choose `classic` (default), `signal-flow`, `blueprint` or `editorial`, or try a hand-drawn or illustrated style with `sketch`, `pastel`, `playbook` or `notebook`. Architecture, Workflow, Sequence, Dataflow and Lifecycle also support **49 visible semantic icons** (plus `none`).

For a quick adjustment in standalone HTML, press **Shift+E** to enter optional [Direct Edit](archify/references/viewer-runtime.md#presets-and-direct-edit). Edit text and styling or move nodes. Sequence, Timeline and Waterfall keep positions locked. Press **Save** (`Ctrl`/`⌘` + `S`) before clicking **Done** to persist the edited standalone HTML (overwriting in `archify preview`, saving directly in supported browsers, or downloading the edited `.html`). Clicking **Done** keeps changes only in the current session without overwriting disk files, and browser-local `localStorage` drafts can be recovered when storage is writable. The typed source stays unchanged.

Use **Export → Excalidraw** or the `export-excalidraw` CLI to save an editable `.excalidraw` file offline.

| Action | Control |
|---|---|
| Open the factual Diagram Guide | <kbd>?</kbd> |
| Find and focus a semantic node | <kbd>/</kbd> |
| Trace upstream/downstream authored reach | Focus a node → `Upstream` / `Downstream` |
| Probe a directed route and inspect its journey | <kbd>R</kbd> or `PATH` |
| Compare one or two semantic roles | <kbd>L</kbd> or `LENS` |
| Open the live overview radar | <kbd>M</kbd> or `MAP` |
| Enter Presentation Stage | <kbd>F</kbd> |
| Play a guided story or export video / editable slides (diagrams with a story) | Motion control → `Story` · Export → `Story video` · CLI `archify story pptx` |
| Direct Edit with alignment guides and Save HTML (`Ctrl`/`⌘` + `S`) | Viewer toolbar → `Edit` or <kbd>Shift+E</kbd> |
| Choose visual preset (`S` cycles all 8) / toggle theme / open Export (`.excalidraw`, SVG, PNG, WebP, JPEG, WebM/MP4) | <kbd>S</kbd> / <kbd>T</kbd> / <kbd>E</kbd> |
| Zoom or reset | <kbd>+</kbd> / <kbd>-</kbd> / <kbd>0</kbd> |

Stable links can restore `#focus=<id>`, `#focus=<id>&reach=upstream|downstream`, `#relation=<id>`, `#route=<source>~<target>`, and `#lens=<kind>~<kind>`. Live repeats connection flow until paused; semantic previews remain bounded. Motion respects `prefers-reduced-motion` and never enters canonical exports.

The complete generation and viewer contract lives in [`archify/SKILL.md`](archify/SKILL.md).

## Installation options

For manual upload, download the `archify.zip` asset from the latest stable Archify release on [GitHub Releases](https://github.com/tt-a1i/archify/releases).

| Surface | Install location or method | Capability |
|---|---|---|
| **Claude Code** | `~/.claude/skills/` or `.claude/skills/` | Full renderer + validation workflow |
| **Codex CLI** | `~/.agents/skills/` or `.agents/skills/` | Full renderer + validation workflow |
| **opencode** | `~/.config/opencode/skills/`, `.opencode/skills/`, or `.agents/skills/` | Full renderer + validation workflow |
| **Claude.ai** | Upload `archify.zip` under Settings → Capabilities → Skills | Depends on Node.js access in the sandbox |
| **Project Knowledge** | Upload `archify.zip` to the project | Prompt-driven architecture fallback |
| **Hermes Agent** | Opt-in: `hermes skills install skills-sh/tt-a1i/archify/archify -y` | Community Skill-only integration; Node `>=18`; not a Nous official product. No telemetry. It is not a switcher target. [Details](integrations/hermes-agent/README.md). |
| **DeepSeek Harness** | Opt-in: `dsh plugin --profile web add @tt-a1i/archify-dsh@1.3.0`. Invoke: `Use the archify skill to map this repository's runtime architecture.` Remove: `dsh plugin --profile web remove @tt-a1i/archify-dsh`. | Community integration for developer-preview `@deepseek-ai/dsh@0.4.0-rc.2`; adapter Node `^22.19.0 \|\| >=24.0.0`, host Node `^24.22.3 \|\| >=26.13.1` (Node 22 passed the release gate); not an official DeepSeek product. No telemetry. Shell files need exact workspace paths, not Web Produced Files. [Details](integrations/deepseek-harness/README.md). |

## Reference and scope

- [Schema reference](archify/schemas/README.md) · [Skill](archify/SKILL.md) · [Examples](archify/examples/) · [Authoring defaults](archify/references/authoring-defaults.md)
- [Changelog](CHANGELOG.md)
- [Roadmap](ROADMAP.md)
- [Generated Proof Lab](https://archify.si/gallery)

Built-in lossless automatic Mermaid parsing inside the Skill CLI, hosted sharing, and a full WYSIWYG drawing suite are outside the current scope. For instant client-side conversion of 6 Mermaid diagram types (`flowchart`, `sequenceDiagram`, `stateDiagram-v2`, `erDiagram`, `classDiagram`, `timeline`), use the zero-upload browser tool at [archify.si/mermaid-editor](https://archify.si/mermaid-editor). For post-generation adjustments, opt-in **Offline Direct Edit** supports magnetic alignment guides, multi-select, styling controls and direct **Save** (`Ctrl`/`⌘` + `S`) of edited standalone HTML (plus recoverable browser-local `localStorage` drafts). Architecture diagrams can opt into automatic placement with `layout.mode: "auto"`. Other diagram types follow their own renderer rules. For example, Tree computes node positions from the parent relationships you define.

## Community

👋 **Welcome to the Archify Community!**

Connect with other users and developers, share ideas, request features, report bugs, discuss development, and help make Archify better together.

- <img src="docs/assets/community/discord.svg" alt="" width="18" /> [Discord](https://discord.gg/6xWMjgCeUq)
- <img src="docs/assets/community/wechat.svg" alt="" width="18" /> WeChat: scan the QR code below. WeChat group codes expire periodically; if this one has expired, ask for the current code through Discord or QQ.
- <img src="docs/assets/community/qq.svg" alt="" width="18" /> QQ group: `1121948602`

<table>
<tr>
  <td align="center"><strong><img src="docs/assets/community/wechat.svg" alt="" width="18" /> WeChat</strong><br/><img src="docs/assets/community/wechat-qr.png" alt="Archify Official WeChat group QR code" width="300" height="300" /></td>
  <td align="center"><strong><img src="docs/assets/community/qq.svg" alt="" width="18" /> QQ</strong><br/><img src="docs/assets/community/qq-qr.png" alt="Archify Official QQ group QR code" width="300" height="300" /></td>
</tr>
</table>

<a id="official-services"></a>

## Official channels and third-party services

- **Open-source project:** Current source and packages built from it are available under the [Apache License 2.0](LICENSE); previously published releases retain their original licenses.
- **Package disambiguation:** `@tt-a1i/archify` and `@tt-a1i/archify-mcp` are not yet published on npm, and no Homebrew formula is published yet. The unrelated npm package `archify@0.0.4` is **not** this project.
- **Official website:** [archify.si](https://archify.si) currently provides project information, examples, and installation guidance.
- **Third-party services:** Pricing, data handling, and support are determined by the respective provider. A similar name or domain does not establish an official affiliation.

## License

[Apache-2.0](LICENSE) — free to use, modify, and distribute.

Historical MIT grants remain in effect; see [NOTICE](NOTICE) and [LICENSE-MIT](LICENSE-MIT). Third-party components retain their own licenses. The software license does not change ownership of your authored content or grant general permission to use Archify trademarks.

## Contributing

Building a standalone package on Archify? [Submit it to the community catalog](community/README.md#submitting-a-package); the guide includes a collapsible example and complete Chinese steps.

Issues, pull requests, and real-world diagrams are welcome. Start with the [contribution guide](CONTRIBUTING.md), use the reproducible bug form for failures, or submit a validated diagram through the [community showcase form](https://github.com/tt-a1i/archify/issues/new?template=showcase.yml). To clone this repository without downloading historical binaries, run `git clone --filter=blob:none https://github.com/tt-a1i/archify.git`.&nbsp;·&nbsp;[LINUX&nbsp;DO](https://linux.do)

## Support Archify

If Archify has been useful to you, you can support its continued development. Thank you for helping keep the project going ❤️

<details>
<summary>Support via WeChat Pay</summary>

Scan the QR code below with WeChat, or save it and open it in WeChat to scan.

<p align="center"><img src="docs/assets/support/wechat-pay.png" alt="WeChat Pay QR code to support the Archify maintainer" width="240" /></p>

</details>

<details>
<summary>Support via Alipay</summary>

Scan the QR code below with Alipay, or save it and open it in Alipay to scan.

<p align="center"><img src="docs/assets/support/alipay.png" alt="Alipay QR code to support the Archify maintainer (name redacted)" width="240" /></p>

</details>

Using Archify, sharing it, reporting bugs, and contributing improvements are also ways to help.

[Code Analysis: setup and usage](archify/modules/code-analysis/docs/USAGE.md).

## Contributors

Thanks to everyone who helped build Archify. [Go follow them.](https://github.com/tt-a1i/archify/graphs/contributors) ❤️ · [Search & browse contributor cards on archify.si ↗](https://archify.si/contributors)

<p align="center"><a href="https://github.com/tt-a1i/archify/graphs/contributors"><img alt="Archify contributors" src="https://raw.githubusercontent.com/tt-a1i/archify/contributors/contributors.svg" width="1000" /></a></p>

## Star History

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/tt-a1i/archify/star-history/assets/star-history-dark.svg" /><img alt="Star History" src="https://raw.githubusercontent.com/tt-a1i/archify/star-history/assets/star-history-light.svg" /></picture></p>

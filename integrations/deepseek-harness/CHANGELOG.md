# DSH adapter changelog

For current publication status, see the [repository integration README](https://github.com/tt-a1i/archify/tree/main/integrations/deepseek-harness).

## 1.3.0 — 2027-01-02

- Synchronizes the DSH bundle (originally requested in [#2009](https://github.com/tt-a1i/archify/issues/2009) for 3.4.0 and refreshed here before publication): Archify 3.5.0 pinned to immutable `v3.5.0` tag commit `e34325a0509413d9e69b4c7a51ad7d79e6f28ab8` (Architecture macro-grid & Workflow studio visual craft, Direct HTML Save in Viewer Direct Edit, browser core & layout report v2, zero-dependency MCP server, GitHub PR Artifacts V1 & lightweight Delta, Sequence self-messages, Timeline calendar dates, Code Analysis external rules, and the `#1996` `pr/story-svg.mjs` symlink-escape fix). Every bundled Skill file is byte-identical to that commit except two `package.json` manifests, whose `scripts` and `devDependencies` are removed. The file set and that cleaning come from the adapter commit's clean-Skill stager, which also cleans `modules/code-analysis/package.json` and leaves out the Python extractor's build sources. Adapter MIT licensing remains distinct from the bundled Skill's Apache-2.0 licensing and third-party notices.
- Bundles the companion `archify-pr` Skill (`v3.5.0`, Apache-2.0, 4 files: `LICENSE`, `SKILL.md`, `bin/archify-pr.mjs`, `references/pr-workflow.md`) alongside `archify` under `skills/archify-pr/`, preserving executable mode on `bin/archify-pr.mjs` so it resolves the sibling `skills/archify/bin/archify.mjs` without a separate install or `ARCHIFY_BIN`.
- Adds a square Archify SVG icon (`icon.svg`) declared via `package.json` `"icon": "./icon.svg"` for DSH plugin metadata display ([#2208](https://github.com/tt-a1i/archify/issues/2208)).
- Retains `includeDefaultRoots: true` (see [#906](https://github.com/tt-a1i/archify/issues/906) and [#1336](https://github.com/tt-a1i/archify/issues/1336)); `cordis.patch.yml` is unchanged.
- Targets the exact npm CLI host `@deepseek-ai/dsh@0.4.0-rc.2` after official npm tarball touchpoint review (`0.3.0-rc.4` → `0.4.0-rc.2`, plus brief `0.4.1-alpha.2` check). No blanket 0.4.x or Desktop/Electron support claim, and no claim for sessions on a non-local execution host; historical 1.0.0–1.2.0 evidence and the earlier unpublished 1.3.0 / `0.3.0-rc.4` candidate runs do not certify this tarball.
- Acceptance verifies discovery, loading, resource-base containment, shadowing precedence/restore, clean uninstall, and same-profile upgrades from 0.1.0, 1.0.0, 1.1.0, and 1.2.0 for both `archify` and `archify-pr`, plus isolated-`HOME` `archify-pr` `--review-guide` and `pr preflight --json` smoke checks against a disposable Git branch diff.
- Published tarball SHA256 `7a09f8cb627ca4f143a57cd77ef6599ac498aef50c353b64eb9afc71e58479c7` from adapter tag `archify-dsh-v1.3.0` (`ae5a08064fc1a9f3623b7226f7bb68d8787c57c8`, 624 files). The three-platform tag gate and npm Trusted Publishing run (`53302941383`, Sigstore log index `4701647188`) passed across Ubuntu, macOS, and Windows.

## 1.2.0 — 2026-11-23

- Bundles Archify 3.3.0 pinned to immutable `v3.3.0` tag commit `af3aaf3c36762f2afb62a4a09533f6c7273b07e5` (Code Analysis & Architecture Diagnosis, Story walkthroughs and 1080p video, PR change walkthroughs, automatic architecture placement, cross-diagram drilldown, Russian locale, lighter Skill package without pre-rendered example HTML, and unified colophon). Adapter MIT licensing remains distinct from the bundled Skill's Apache-2.0 licensing and third-party notices.
- Retains `includeDefaultRoots: true` (see [#906](https://github.com/tt-a1i/archify/issues/906) and [#1336](https://github.com/tt-a1i/archify/issues/1336)).
- Targets the exact npm CLI host `@deepseek-ai/dsh@0.2.2-rc.5` after official-source touchpoint review (`dsh-v0.2.1-rc.2` → `dsh-v0.2.2-rc.5`). No blanket 0.2.x or Desktop/Electron support claim; historical 1.0.0 and 1.1.0 evidence does not certify 1.2.0.
- Acceptance covers clean installation and same-profile upgrades from 0.1.0, 1.0.0, and 1.1.0, and checks older same-name personal/project `archify` copies against the effective loaded body/path. Plugin upgrade does not override higher-precedence Skill copies.
- Published tarball SHA256 `6dbe684f5723d7ea07b1d66a0d3b1d4f810f4c58b889d3f2db1ea41d1f4d342a` from adapter tag `archify-dsh-v1.2.0`. The three-platform tag gate and npm Trusted Publishing run (`45095276646`) passed and the public install examples were verified against that release.

## 1.1.0 — 2026-11-08

- Publishes the independent DSH sync requested in [#1153](https://github.com/tt-a1i/archify/issues/1153): Archify 3.2.0 pinned to `edf158c4e7a1d18d20cc329840f864289634c090`, including the post-tag Apache-2.0 and third-party notice fixes. Adapter MIT licensing remains distinct from the bundled Skill's licensing.
- Ships the `includeDefaultRoots: true` fix for [#906](https://github.com/tt-a1i/archify/issues/906), preserving personal/project Skills when this is the only live filesystem provider.
- Accepts the exact npm CLI host `@deepseek-ai/dsh@0.2.1-rc.2`. No blanket 0.2.x or Desktop/Electron support claim; historical 1.0.0 evidence does not certify 1.1.0.
- Acceptance covers clean installation and same-profile upgrades from both 0.1.0 and 1.0.0, and checks older same-name personal/project `archify` copies against the effective loaded body/path. Plugin upgrade does not override higher-precedence Skill copies.
- Published tarball SHA256 `e65d77e4d7ca34562d33f22480b0b4eae2b1e51ef13cd542c2618b228830b20d` from adapter tag `archify-dsh-v1.1.0`. The three-platform tag gate and the public install examples were verified against that tarball.

## 1.0.0

- First stable adapter contract for the exact tested host `@deepseek-ai/dsh@0.1.2-rc.1`; the host remains a developer preview. Other host versions are not covered by this release claim.
- Bundles Archify 3.0.1 from stable commit `7158026e852f3aa6578c741e673b46d7878c92c1`, including the installation fix after the Archify v3.0.1 tag. Archify and adapter versions are independent.
- Preserves the Skill-only activation contract: one `archify-plugin` provider, no native tools, dependencies, install hooks, telemetry, or automatic updates.
- The release gate covers clean installation and published plugin 0.1.0 → 1.0.0 upgrade, discovery/loading, workspace rendering, and uninstall on Linux, macOS, and Windows. Full example-rewriting smoke runs outside the pnpm store.
- Archify 3.x changes the Viewer and authoring/delivery flow; existing schema-v1 input remains supported. See [Archify 3.0 upgrade notes](https://github.com/tt-a1i/archify/blob/v3.0.1/CHANGELOG.md#upgrading-from-2x). Existing HTML keeps its embedded Viewer.
- The prepared 0.2.0 adapter was never published; 1.0.0 supersedes that candidate.

## 0.1.0 — 2026-08-14

Initial experimental community bundle: Archify 2.14.0 with `@deepseek-ai/dsh@0.1.0-rc.6`. The published version and its `archify-dsh-v0.1.0` tag remain immutable.

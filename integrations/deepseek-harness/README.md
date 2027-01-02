# `@tt-a1i/archify-dsh`

Community DeepSeek Harness integration for [Archify](https://github.com/tt-a1i/archify). This is **not** an official DeepSeek product and does not imply DeepSeek endorsement.

The currently published npm package is **v1.3.0**. It bundles Archify Skill **3.5.0** and its companion **`archify-pr`** Skill, and supports the exact developer-preview **`@deepseek-ai/dsh@0.4.0-rc.2`**. The adapter declares Node.js **`^22.19.0 || >=24.0.0`**, while the accepted host declares **`^24.22.3 || >=26.13.1`** (the three-platform Node 22 release gate does not alter the host requirement). The 1.3 adapter contract covers this exact DSH host version; it does not make the host stable or guarantee compatibility with other DSH versions.

Version 1.3.0 was published on 2027-01-02: [npm package](https://www.npmjs.com/package/@tt-a1i/archify-dsh/v/1.3.0) · [release and verified tarball](https://github.com/tt-a1i/archify/releases/tag/archify-dsh-v1.3.0). It bundles **Archify 3.5.0** and the companion **`archify-pr`** Skill pinned to stable `main` commit `e34325a0509413d9e69b4c7a51ad7d79e6f28ab8` (the `v3.5.0` tag) and targets the exact developer-preview **`@deepseek-ai/dsh@0.4.0-rc.2`**. Every bundled `archify` file is byte-identical to that commit except two `package.json` manifests, whose `scripts` and `devDependencies` are removed; all 4 `archify-pr` files (`LICENSE` [Apache-2.0], `SKILL.md`, `bin/archify-pr.mjs`, `references/pr-workflow.md`) are byte-identical with executable mode preserved on `bin/archify-pr.mjs`, and `archify-pr` automatically resolves sibling `skills/archify/bin/archify.mjs` without a separate install. The `archify` file set and that cleaning come from this adapter commit's clean-Skill stager, which also cleans `modules/code-analysis/package.json` and leaves out the Python extractor's build sources. Archify 3.5.0 includes the `#1996` fix for `pr/story-svg.mjs` that was missing from the earlier unpublished 3.4.0 candidate. The bundle also declares a square Archify `icon.svg` via `package.json` (`"icon": "./icon.svg"`) for DSH plugin metadata display ([#2208](https://github.com/tt-a1i/archify/issues/2208)). Desktop and non-local execution-host coverage is described in the [host migration review](#host-migration-review).

Version 1.2.0 was published on 2026-11-23: [npm package](https://www.npmjs.com/package/@tt-a1i/archify-dsh/v/1.2.0) · [release and verified tarball](https://github.com/tt-a1i/archify/releases/tag/archify-dsh-v1.2.0). It is a Skill-only bundle: it inserts one filesystem Skill provider named `archify-plugin` and exposes **Archify 3.3.0**, pinned to stable `main` commit `af3aaf3c36762f2afb62a4a09533f6c7273b07e5` (the `v3.3.0` tag). It adds Code Analysis & Architecture Diagnosis, Story walkthroughs and 1080p video, PR change walkthroughs, automatic architecture placement, cross-diagram drilldown, Russian locale, a lighter Skill package without pre-rendered example HTML, and the unified colophon, while retaining `includeDefaultRoots: true`. The adapter remains MIT-licensed; the bundled Skill is Apache-2.0 and retains historical MIT grants and third-party notices. Inspect `LICENSE`, `LICENSE-MIT`, `NOTICE` and `THIRD_PARTY_NOTICES.md` in the actual bundled Skill, not just the outer package's license field.

Version 1.1.0 was published on 2026-11-08: [npm package](https://www.npmjs.com/package/@tt-a1i/archify-dsh/v/1.1.0) · [release and verified tarball](https://github.com/tt-a1i/archify/releases/tag/archify-dsh-v1.1.0). It is a Skill-only bundle: it inserts one filesystem Skill provider named `archify-plugin` and exposes **Archify 3.2.0**, pinned to stable `main` commit `edf158c4e7a1d18d20cc329840f864289634c090`. This snapshot includes the Apache-2.0 transition (`9c306ee89`) and the standalone third-party notice fix (`edf158c4e`) that landed after the `v3.2.0` tag; it is not a byte-for-byte copy of that tag. Both bundled version manifests declare 3.2.0. It adds the ERD, Class, Tree, Timeline and Waterfall types from 3.1 and the one-page explainer from 3.2, and it is the first adapter release that sets `includeDefaultRoots: true`. The adapter remains MIT-licensed; the bundled Skill is Apache-2.0 and retains historical MIT grants and third-party notices. Inspect `LICENSE`, `LICENSE-MIT`, `NOTICE` and `THIRD_PARTY_NOTICES.md` in the actual bundled Skill, not just the outer package's license field.

Version 1.0.0 (2026-10-04) bundled **Archify 3.0.1**, pinned to `main` commit `7158026e852f3aa6578c741e673b46d7878c92c1`, and supported `@deepseek-ai/dsh@0.1.2-rc.1`. It included the Skill installation fix from [#704](https://github.com/tt-a1i/archify/pull/704) after the `v3.0.1` tag, and it set `includeDefaultRoots: false`, which 1.1.0 fixes. Its [release record](https://github.com/tt-a1i/archify/releases/tag/archify-dsh-v1.0.0) remains the reference for that host.

`release.json` records the released package's immutable Skill source commit, Skill version, and target DSH acceptance version; historical release pins remain in their tags. Packaging uses the canonical clean-Skill stager against that commit, preserving license notices and excluding development files. Adapter version 0.1.0 and its `archify-dsh-v0.1.0` tag remain unchanged; reproduce that old release by checking out its tag first.

The adapter registers no native render/validate/deliver tools, custom Web client, Produced Files chips, telemetry, credentials handling, background services, or install hooks. The bundled Skill includes an optional, notification-only stable Archify update checker; it never upgrades the plugin. Authored remote brand assets may also use the Skill's bounded network path. The adapter itself makes no network requests.

## Which Archify actually loads?

On a supported host, personal and project Skill sources outrank the bundled snapshot. An existing same-name `archify` (or `archify-pr` in 1.3.0+) can therefore shadow the bundle, even after the plugin has upgraded successfully. Upgrading the plugin does **not** necessarily upgrade the effective Skill. The acceptance matrix must check the actual loaded body and source path for older personal and project copies, then check that removing only the disposable test copy restores the bundled body. A version in the installed package alone is insufficient evidence.

When diagnosing a real installation, inspect the effective `archify` source path and version before changing anything. Updating or removing a personal/project copy is a separate user-controlled action; do not delete live Skills automatically to make the bundle win.

## Default Skill roots

Published **1.1.0** sets `includeDefaultRoots: true`, retaining the host's default personal and project roots alongside the packaged Archify root. The provider name and bundle directory are unchanged. Published **1.0.0** set `includeDefaultRoots: false`; when its `archify-plugin` provider was the profile's only live filesystem Skill source, personal and project Skills disappeared while Archify remained available. That was reported on macOS Desktop `0.2.0-rc.2` in [#906](https://github.com/tt-a1i/archify/issues/906) and is fixed by 1.1.0.

The same `true` has a cost where the host's own `skill-filesystem` row is already live. Both providers then scan the same four default roots in the same registry layer, so the host logs one shadowing warning per personal or project Skill on every uncached catalog read even though only one copy exists on disk, and both providers keep a watcher on each of those roots. The warning reads `skill "<name>" from <source> ignored because a higher-priority skill already exists`. On the `web` template the global `archify-plugin` provider also carries the default roots into every preset scope, including presets whose own `skill-filesystem` sets `includeDefaultRoots: false`. That tradeoff is reported in [#1336](https://github.com/tt-a1i/archify/issues/1336) and reproduced against the pinned `0.2.1-rc.2` host with four fixture Skills: four warnings on the first read and four again after one invalidation. There is no patch-side switch for it; the provider flag is all-or-nothing, so removing the duplication needs a host-side change.

The acceptance script seeds distinct Skills in both DSH and shared-agent personal/project roots and checks their actual loaded bodies and paths after clean installation and same-profile upgrade. It repeats those checks with the base filesystem provider disabled, so the Archify provider must preserve the roots by itself. The immutable 0.1.0 and 1.0.0 upgrade baselines retain their original `false` expectation; 1.1.0 and 1.2.0 require `true`.

The 1.2.0 automated checks target the exact npm CLI host in its tagged `release.json` (`0.2.2-rc.5`), retaining `includeDefaultRoots: true` from 1.1.0. Neither 1.1.0 (`0.2.1-rc.2`) nor 1.2.0 establishes macOS Desktop `0.2.0-rc.2` acceptance or explains why the reporter's original provider was inactive. That native Desktop verification remains pending, and no support range is claimed for all `0.2.x` hosts.

## Patch execution boundary

The `cordis.patch.yml` file is configuration consumed by the DSH host. Its `bundledSkillDir` value uses the host loader's `!!js` expression to resolve the installed package's `skills` directory when the entry is activated. This expression runs in the DSH host process, outside the agent sandbox; it is not an inert YAML value and should be treated as host-loaded code.

The current expression is intentionally limited to Node's built-in `path` and `module` helpers for package resolution. It does not fetch data, read credentials, spawn processes, or register another permission path. The normal `lib/index.js` resolver documents the same package-root logic, but the filesystem provider is mounted directly by the patch, so that module is not the activation hook for this bundle. Keep the published install exact-pinned and review any patch change as host-process code.

## Install

Use the prebuilt npm package with an exact version. Do not install from Git source.

```bash
dsh plugin --profile web add @tt-a1i/archify-dsh@1.3.0
```

## Upgrade

The 1.3.0 release gate covers a clean installation and upgrading the previous plugin releases 0.1.0, 1.0.0, 1.1.0, and 1.2.0 to 1.3.0 in the same isolated profile on `@deepseek-ai/dsh@0.4.0-rc.2`. Older hosts are not 1.3 targets: update the host separately before upgrading the plugin. The adapter declares Node `^22.19.0 || >=24.0.0`, while the host declares `^24.22.3 || >=26.13.1`; the three-platform release gate runs on Node 22 without altering the host requirement. See the [adapter changelog](CHANGELOG.md) for the bundled Archify and `archify-pr` changes.

Run the same exact-version install command above in each profile that uses Archify. Updating DSH itself or the Archify repository does not update an already installed plugin.

For newer-host investigations, see the [host migration review and evidence matrix](#host-migration-review). The CLI checks recorded there do not extend the published support contract to Desktop or other DSH versions.

Do **not** use `dsh plugin add tt-a1i/archify`: the repository root is not a DSH package and has no bundle metadata (see [#341](https://github.com/tt-a1i/archify/issues/341)). For an npm download problem, a locally downloaded, integrity-verified `.tgz` can be passed to `dsh plugin --profile web add /absolute/path/to/package.tgz`.

## Host activation configuration

The bundle's `cordis.patch.yml` contains a `!!js` expression that DSH evaluates during host activation. Its current purpose is limited to resolving the installed `@tt-a1i/archify-dsh` package from the profile `baseUrl` and locating its packaged `skills` directory. The expression does not itself make network requests or handle credentials, but it is evaluated host-process code rather than entirely declarative data. Review the patch when upgrading, and keep the exact-version install guidance above.

## Release maintenance

Every Archify release records a sync or deferral decision in the [DSH synchronization checklist](../../CONTRIBUTING.md#release-checklist-dsh-synchronization). Plugin and Archify versions are independent.

On a release branch, bump `package.json`, update `release.json` with the full source commit and matching Skill/DSH versions, and prepare `PACKAGE_README.md`, which is staged as the npm package’s `README.md`. This repository README tracks publication status separately. The pack command reads adapter files and release metadata from the current adapter Git HEAD blob: commit those changes before packing; working-tree edits are not package inputs. Run:

```bash
node --test integrations/deepseek-harness/test/*.test.mjs
scripts/build-zip.sh /tmp/archify-dsh.zip
node integrations/deepseek-harness/scripts/distribution-acceptance.mjs --archive /tmp/archify-dsh.zip
node integrations/deepseek-harness/scripts/pack.mjs --out /tmp/archify-dsh.tgz --json
```

Distribution acceptance requires official Node 22 with bundled zlib `1.3.1-e00f703` and pnpm 10. Supply the candidate via `--archive` or `ARCHIFY_PACKAGE_ARCHIVE`.

Publishing runs in CI without a long-lived npm token or an OTP: after the three-platform gate passes, the `publish` job in [`.github/workflows/dsh.yml`](../../.github/workflows/dsh.yml) publishes the tagged tarball with npm Trusted Publishing (OIDC) and records the GitHub Release. One-time setup is required on npmjs.com: open the package's **Trusted Publishing** settings and add a GitHub Actions publisher for repository `tt-a1i/archify` and workflow `dsh.yml`. Until that binding exists the job fails closed and nothing is published.

Run it from a Git checkout that has the pinned commits reachable through local refs (CI uses a shallow checkout plus `git fetch --no-tags --depth=1 origin <sourceCommit>:refs/tags/dsh-pinned-source 7158026e852f3aa6578c741e673b46d7878c92c1:refs/tags/dsh-pinned-shadow`), not an exported source archive: packaging needs the source commit in `release.json`, and the shadowing fixture reads `archify/SKILL.md` from historical commit `7158026e852f3aa6578c741e673b46d7878c92c1`. If either object is missing from a shallow checkout, fetch those commits before acceptance; the script does not silently substitute the current Skill or fetch a moving branch.

Acceptance installs the real pinned DSH runtime and tarball in temporary profiles, checks discovery and loading, runs `doctor` and `demo` through the installed CLI, and checks uninstall. It also installs each integrity-pinned published baseline (0.1.0, 1.0.0, 1.1.0, and 1.2.0) in a separate temporary profile, upgrades that same profile to the release under test, checks both Skill identities and loading, exercises the upgraded CLI, and verifies removal preserves the base profile. The full source-version package smoke runs on a temporary copy of the installed Skill because it rewrites bundled examples; the copy preserves pnpm store hard links in the actual installation. Release CI runs this on Linux, macOS, and Windows. Publish only the tested tarball as a new version; tag the corresponding adapter commit as `archify-dsh-v<version>`. After each publication is publicly verified, update the public install examples and community metadata to the verified version. Rebuilding a released adapter uses its tag and recorded Skill commit, not a moving branch.

## Host migration review

<details>
<summary>Review procedure, 0.2/0.3 host findings, and support-evidence matrix</summary>

Use this review within the [central DSH release checklist](../../CONTRIBUTING.md#release-checklist-dsh-synchronization), without creating another release pipeline. Keep three identities separate: the **adapter version**, the **bundled Archify version / immutable source**, and the **exact DSH host**. The first review below is for the 1.3.0 release candidate; the oldest concerns 1.0.0 / 3.0.1. The 1.1.0 and 1.2.0 host acceptances and the 1.3.0 candidate runs are recorded in the evidence matrix. `release.json.dshVersion` pins this repository's acceptance runtime; it is not a host-enforced minimum version or a promise about later hosts.

For each new target:

1. Record the actual npm package or Desktop binary source, exact version and immutable source commit, Node/OS, profile and command owner. Read the repository rules and existing acceptance results before changing anything. Use only authorized disposable profiles; leave live installations and unrelated configuration alone.
2. Compare the adapter's consumed surface against both exact official host revisions: bundle metadata, patch parsing/activation and `baseUrl`, filesystem provider configuration and Skill loading, and manifest/dependency compatibility checks. Separate Host, Web Client and standalone Skill CLI APIs. A migration card applies only if this adapter uses that surface; record missing version edges rather than treating a zero-hit scan as a complete audit.
3. Baseline the existing package contracts. For an approved implementation change, rerun affected checks and real isolated installation, discovery/load, installed CLI smoke, same-profile upgrade and uninstall. Keep dependency cohorts coherent. Do not run a community verifier or its install lifecycle scripts implicitly, widen peer ranges, grant version exemptions, or disable security scanning to obtain a pass.
4. Attach the tested artifact digest, source/host coordinates, date and results to the release record. Explicitly distinguish reused results from new-head checks and missing native-platform coverage. Change the support statement only after the proposed scope has its own acceptance evidence; publication remains a separate action.

### Review recorded on 2027-01-02 (`0.3.0-rc.4` → `0.4.0-rc.2`, with `0.4.1-alpha.2` check)

Official npm tarballs compared for the refreshed 1.3.0 release candidate (neither registry manifest carries `gitHead`):

| Host | Official npm dist-tag & integrity |
| --- | --- |
| `0.3.0-rc.4` | `sha512-oFCpk2UMNSwwVECCq7HIbOD7zwg7z9CXkaDKXhUd00AdsE7fG6WFd4P32AN+qmO+uwvloK5QqHMReu1823p37Q==` |
| `0.4.0-rc.2` | `latest` / `next`, `sha512-n5YMXGD3N7V6EtogLmrHo7zGZvLMU6NbLnDn5yFBEaZAyGocSGbWIiLa/Yr0mksP9BAbniGJtEMszHIwIQPNyg==` (`engines.node`: `^24.22.3 \|\| >=26.13.1`, unchanged from `0.3.0-rc.4`) |
| `0.4.1-alpha.2` | `alpha`, `sha512-ho4yIgprByZQ8WphFfnkErdYuWQ5NVXTEVyJGSuOzAIkzuuMFdohXhTpX6TUgR5OzTQE7SUDMHP3ayDu6wV/VQ==` |

| Actual touchpoint | Finding across those tarballs | Consequence for this adapter |
| --- | --- | --- |
| `@deepseek-ai/dsh-app-boot` (`plugin-compatibility.d.ts`, `profile.js`, `requiredStartupEntryIds`) | `plugin-compatibility.d.ts` is unchanged. `profile.js` guards `PROFILE_TEMPLATES` lookups with `Object.hasOwn`, `readProfilePatches` adds `telemetrySelection` (`DSH_TELEMETRY_MODE`), and `requiredStartupEntryIds` adds `"credentials"`. Single-string `dsh.bundle.patch` handling is unchanged. | Adapter declares zero `@deepseek-ai/dsh*` peer dependencies and zero dependencies, so compatibility checks and bundle binding remain unaffected. |
| `@deepseek-ai/dsh-app-boot` (`package-meta.d.ts`, `readPluginMeta` / `iconOf`) | `package-meta.d.ts` is identical between `0.3.0-rc.4` and `0.4.0-rc.2`. `readPluginMeta` (called by `dsh-plugin-manager`) reads `package.json` `icon` with priority over `<specifier>/icon`; it requires a relative regular file inside the manifest directory, SVG/PNG/JPEG/WebP, ≤ 256 KiB, and returns a base64 data URL. | Declares `"icon": "./icon.svg"` with a 400×400 square SVG derived from `docs/assets/archify-mark.svg` (695 bytes, well under 256 KiB) for plugin metadata display ([#2208](https://github.com/tt-a1i/archify/issues/2208)). |
| `@deepseek-ai/cordis-plugin-loader` (`~1.2.1` → `~1.3.0`) & `@deepseek-ai/cordis-plugin-include` (`~1.2.1` → `~1.3.0`) | `cordis-plugin-include` `lib/index.js` is byte-identical (only `patch.d.ts` union order changed). `cordis-plugin-loader` adds `extraExtensions`/`ignoreCase` to relative-import rewriting and `normalizeServiceName` in `isolate`. | `!!js` expression evaluation context (`baseUrl` / `createRequire`) and single root `insert` patch composition are unchanged. |
| `@deepseek-ai/dsh-skill-filesystem` & `@deepseek-ai/dsh-skill` | `Config` schema (`providerName`, `includeDefaultRoots`, `bundledSkillDir`) and `BUNDLED_SKILL_RANK` (`600`) are unchanged. `onlyMachine` switched from `ctx.get("toolExecHosts")?.allowHostSwitch === false` to `options.hostIsOnlyMachine === true`. | Local-host discovery and loading remain unchanged. Non-local execution-host paths remain untested and outside the 1.3.0 support claim. |
| `@deepseek-ai/dsh` CLI (`args.d.ts`, dependencies) | CLI flags (`dsh plugin --profile <name> add/remove`, `--dump-config`, `--patch`) are unchanged. Dependency set adds `dsh-progress-updates` and removes `dsh-agent-tool-presentation`, `dsh-tool-workflow`, `dsh-workflow-ptc`, and `dsh-experimental-ralph-bundle`. | Acceptance scripts require no CLI flag changes. |
| `0.4.1-alpha.2` preview | Adds `dsh-tool-cua`, bumps Cordis stack to `~4.3.1-alpha.3` / `~1.3.1-alpha.3` / `~3.21.1-alpha.3`, refines `bundlePluginConflict` (passing `row` + `{layer, name}`), adds `isGroupRow` and shutdown helpers (`unlessShuttingDown`, `settle`), and switches loader fiber checks to `!fiber.isDisposed` / `fiber.settle()`. `dsh-skill-filesystem` `lib/index.js` is byte-identical to `0.4.0-rc.2`. | No anticipated breakage for the zero-dependency single-provider Skill bundle; alpha is not a release target. |

### Review recorded on 2026-12-20 (`0.2.2-rc.5` → `0.3.0-rc.4`)

Official DeepSeek Harness tags compared for the 1.3.0 release candidate:

| Host | Official source commit |
| --- | --- |
| `0.2.2-rc.5` | [`9c2670d3bce5275e0d1610272958121af87787bb`](https://github.com/deepseek-ai/deepseek-harness/tree/9c2670d3bce5275e0d1610272958121af87787bb) |
| `0.3.0-rc.4` | [`22a53e17f6b4c38096bfa655da76c46f2f9887b3`](https://github.com/deepseek-ai/deepseek-harness/tree/22a53e17f6b4c38096bfa655da76c46f2f9887b3) |

| Actual touchpoint | Finding across those sources | Consequence for this adapter |
| --- | --- | --- |
| `packages/boot/app-boot/src/plugin-compatibility.ts` | Byte-identical (`2e4ca5736a`). In both versions `loadProfileDirectory` runs it on each profile bundle's own manifest. | The adapter keeps zero `@deepseek-ai/dsh*` peer dependencies, so the checker has nothing to reject. |
| `vendor/loader/src/config/utils.ts` | `evaluate` and `interpolate` are unchanged. `isJsExpr` now requires a string `__jsExpr`, and a new `validateOptions` checks entry option types (`id`, `name`, `group`, `disabled`, `inject`, `intercept`, `isolate`). | `!!js` expression context (`baseUrl` / `createRequire`) is unchanged. The inserted entry sets only string `id` and `name` plus `config`. |
| `vendor/include/src/index.ts` | Replaces `js-yaml` (JSON schema plus a `!!js` type) with the `yaml` package (YAML 1.2 core schema plus a `!!js` custom tag) and reports parse errors with positions. | `cordis.patch.yml` uses plain and quoted strings, one boolean and one plain `!!js` scalar; real installation and Skill loading confirm it still parses and evaluates. |
| `vendor/include/src/patch.ts` | Rewritten to track which file or patch owns each entry; `applyPatches` now returns the patched data with that index. A top-level `insert` without `id` still appends to the root entry list. | Patch application for the single root `insert` is unchanged in effect. |
| `packages/boot/app-boot/src/profile.ts` | Still accepts a single `dsh.bundle.patch` string. As in `0.2.2-rc.5`, `loadProfileDirectory` checks each bundle's platform and DSH compatibility and records an unreadable or rejected bundle in `skippedBundles` instead of throwing. New: bundle-plugin binding by package name. A name is bound to the first bundle that both inserts a row of it and declares it as a dependency, and a root-tree request for a bound name resolves from that bundle's directory. `@deepseek-ai/dsh-base@0.3.0-rc.4` inserts `skill-filesystem` and depends on `@deepseek-ai/dsh-skill-filesystem@0.3.0-rc.4`, so it holds that name. | The adapter's row therefore loads the same `dsh-skill-filesystem` copy as the base row, from the `dsh-base` directory. The adapter declares no dependencies, so it binds no name and cannot raise a binding conflict. Because a skipped bundle does not fail startup, acceptance must load the Skill rather than rely on a successful install. |
| `packages/skill/skill-filesystem/src/index.ts`, new `src/discover.ts` | `Config` and its `@deepseek-ai/schemastery` schema for `providerName`, `includeDefaultRoots` and `bundledSkillDir` are unchanged, and `BUNDLED_SKILL_RANK` in `packages/skill/skill` is still `600`. Root scanning is reimplemented as `scanSkillRoots`, shared by the local host and execution hosts. `list()` gains a non-local execution-host path in which project roots are read on that host. If the model can switch hosts, custom, user and bundled roots are still read on the local host. If `toolExecHosts.allowHostSwitch === false`, that host's home roots replace the local custom, user, and bundled roots. | Local-host sessions keep the same roots and ranks; the acceptance and Desktop-command runs confirm discovery and loading. On a switchable execution host, Archify would be listed with a local `resourceBase` whose `bin/archify.mjs` may not exist where the shell runs; on a non-switchable one it is not listed. Neither execution-host path was exercised, so 1.3.0 makes no execution-host claim. |

Desktop coverage is partial. The Desktop `0.3.0-rc.4` bundled `dsh` command was exercised with a disposable `DSH_HOME` and profiles (see the evidence matrix). The Electron UI, the Desktop-owned `desktop` profile, plugin changes inside that profile, and the Desktop updater were not exercised, and the Desktop ownership note in the evidence section below still applies.

### Review recorded on 2026-11-23 (`0.2.1-rc.2` → `0.2.2-rc.5`)

Official DeepSeek Harness tags compared for the 1.2.0 release:

| Host | Official source commit |
| --- | --- |
| `0.2.1-rc.2` | [`687f282e8625c6b8d11ff58211a90524be2e4317`](https://github.com/deepseek-ai/deepseek-harness/tree/687f282e8625c6b8d11ff58211a90524be2e4317) |
| `0.2.2-rc.5` | [`9c2670d3bce5275e0d1610272958121af87787bb`](https://github.com/deepseek-ai/deepseek-harness/tree/9c2670d3bce5275e0d1610272958121af87787bb) |

| Actual touchpoint | Finding across those sources | Consequence for this adapter |
| --- | --- | --- |
| `packages/boot/app-boot/src/plugin-compatibility.ts` | Byte-identical (`2e4ca5736a`). | No peer compatibility change; adapter keeps zero `@deepseek-ai/dsh*` peer dependencies. |
| `vendor/loader/src/config/utils.ts` | Byte-identical (`8e28be0c4c`). | `!!js` expression context (`baseUrl` / `createRequire`) is unchanged. |
| `packages/boot/app-boot/src/profile.ts` | Moves shipped templates into `@deepseek-ai/dsh-official-bundles`, reads `optionalDependencies`, and adds optional `assertBundlePlatform(bundle.platforms, process.platform)`. | Single `dsh.bundle.patch` string and `cordis.patch.yml` loading are unchanged; adapter omits `platforms` and stays cross-platform. |
| `packages/skill/skill-filesystem/src/index.ts` | Adds `AbortSignal` checks and catches individual root discovery errors without aborting remaining roots. | `providerName`, `includeDefaultRoots`, and `bundledSkillDir` options are unchanged; the [#1336](https://github.com/tt-a1i/archify/issues/1336) double-scan tradeoff remains. |
| `vendor/include/src/index.ts` | Adds atomic temp-file/rename config writes and stable anonymous entry IDs. | Patch application (`applyPatches`) remains compatible. |

### Review recorded on 2026-10-05

The comparison uses official DeepSeek Harness tags resolved to these commits, not a moving `latest`:

| Host | Official source commit |
| --- | --- |
| `0.1.2-rc.1` | [`a66e4702047846cdaa10c66c9d3df3951f5ea70d`](https://github.com/deepseek-ai/deepseek-harness/tree/a66e4702047846cdaa10c66c9d3df3951f5ea70d) |
| `0.2.0-rc.2` | [`639ed015397290b3745d163aafe02ffee4aa3f84`](https://github.com/deepseek-ai/deepseek-harness/tree/639ed015397290b3745d163aafe02ffee4aa3f84) |
| `0.2.1-alpha.1` | [`5badb15009ae1756c3afe0ae0cef1faafc290ccc`](https://github.com/deepseek-ai/deepseek-harness/tree/5badb15009ae1756c3afe0ae0cef1faafc290ccc) |

| Actual touchpoint | Finding across those sources | Consequence for this adapter |
| --- | --- | --- |
| `package.json` → `dsh.bundle.patch` | The host still accepts a single patch-file string; newer hosts also support a list. See [profile bundle loading](https://github.com/deepseek-ai/deepseek-harness/blob/639ed015397290b3745d163aafe02ffee4aa3f84/packages/boot/app-boot/src/profile.ts). | The existing one-file declaration needs no conversion. |
| `cordis.patch.yml` → `!!js` / profile `baseUrl` | The [include YAML schema](https://github.com/deepseek-ai/deepseek-harness/blob/639ed015397290b3745d163aafe02ffee4aa3f84/vendor/include/src/index.ts) preserves expression nodes; [loader interpolation](https://github.com/deepseek-ai/deepseek-harness/blob/639ed015397290b3745d163aafe02ffee4aa3f84/vendor/loader/src/config/utils.ts) still evaluates against the context. | Keep package resolution via `createRequire(baseUrl).resolve(...)`. The expression remains host-process code. `lib/index.js` is not the bundle's activation hook. Config dump alone is insufficient; the existing probes actually load the Skill. |
| `@deepseek-ai/dsh-skill-filesystem` | `inject: ['skills']`, provider registration, `providerName`, `includeDefaultRoots` and `bundledSkillDir` remain available. Newer [provider code](https://github.com/deepseek-ai/deepseek-harness/blob/639ed015397290b3745d163aafe02ffee4aa3f84/packages/skill/skill-filesystem/src/index.ts) resolves the loaded Skill file's real path; the provider source is unchanged between the two reviewed 0.2 tags. | One `archify-plugin` provider with packaged resources still loads in the recorded CLI tests. Watcher disposal and Windows hot replacement require separate native evidence. |
| Manifest / DSH peer enforcement | The two 0.2 tags have the same [compatibility checker](https://github.com/deepseek-ai/deepseek-harness/blob/639ed015397290b3745d163aafe02ffee4aa3f84/packages/boot/app-boot/src/plugin-compatibility.ts). It checks declared `@deepseek-ai/dsh` / `@deepseek-ai/dsh-*` peers with `includePrerelease: true`; the published adapter has no dependency or peer fields. | There is no DSH peer mismatch to reject here. A successful check does not certify support; no manifest change is justified by this review. |

The actual official npm `@deepseek-ai/dsh-app-boot` checker was also exercised with synthetic peer declarations (no exemptions). These are boundary examples, **not recommended ranges**:

| DSH peer declaration | `0.2.0-rc.2` | `0.2.1-alpha.1` |
| --- | --- | --- |
| None, as published | No incompatible peer reported | No incompatible peer reported |
| `0.1.2-rc.1` or `^0.1.2-rc.1` | Rejected | Rejected |
| `^0.2.0` | Rejected | Accepted |
| `^0.2.0-rc.1` | Accepted | Accepted |
| `>=0.1.0 <0.2.0` | Accepted | Rejected |

In particular, prerelease inclusion does not lower `^0.2.0`'s stable lower bound, while the literal upper bound `<0.2.0` admits `0.2.0-rc.2`. Do not infer a safe support range from its spelling or from one passing install. That review left the then-published manifest and the `0.1.2-rc.1` contract unchanged; the 1.1.0 release moved declared support to `0.2.1-rc.2`, and 1.2.0 moves declared support to `0.2.2-rc.5`.

The adapter has no Web Client, custom Remote service, session-fork hook, toolview renderer, schedule bundle or host native-command integration. Changes to those APIs in the reviewed community cards do not call for adapter changes. The bundled Skill's Node CLI and platform opener are a separate execution surface; they still need native-platform smoke when that surface or its claimed coverage changes.

### Evidence matrix and outstanding work

The first row is the current **1.3.0** release. The next row is the previous **1.2.0** release. The following two rows are local macOS contributor runs on the 1.3.0 candidate before tagging (`f13d38387` dual-skill and `6852e7801` single-skill). The next three rows are earlier contributor runs on the superseded 1.3.0 / 3.4.0 / `0.3.0-rc.4` candidate; none of them replace the three-platform tag gate. The remaining rows are historical 1.1.0 and 1.0.0 evidence (1.0.0 tarball SHA256 `d009c4709000915e254d709b8f023b20d2cced142cd086e56f03d96baf370b50`, adapter tag commit `594f6087358610bd16e64e5602976020871b6bff`); they are not re-certified by this documentation revision.

| Exact host / carrier | Environment and procedure | Evidence / status |
| --- | --- | --- |
| Published **1.3.0** tarball (`archify` + `archify-pr`), SHA256 `7a09f8cb627ca4f143a57cd77ef6599ac498aef50c353b64eb9afc71e58479c7`, adapter tag commit `ae5a08064fc1a9f3623b7226f7bb68d8787c57c8` (624 files, incl. `icon.svg` and 4 `skills/archify-pr/` files), Archify 3.5.0 (`e34325a0…`) | Three-platform tag gate on `@deepseek-ai/dsh@0.4.0-rc.2`, Node 22.23.5 (Linux, macOS, Windows): adapter staging regressions and real tarball install, discovery/full load, resource bases, `doctor`/`demo`, isolated-`HOME`/`USERPROFILE` `archify-pr --review-guide` and `pr preflight --json`, package smoke, shadowing precedence & restore for both Skills, uninstall/base profile, and same-profile upgrades from 0.1.0, 1.0.0, 1.1.0, and 1.2.0, plus npm Trusted Publishing (OIDC provenance, Sigstore log index `4701647188`). No running Desktop updater or non-local execution host. | Current support baseline: [three-platform tag gate & npm publish](https://github.com/tt-a1i/archify/actions/runs/53302941383), [release record dated 2027-01-02](https://github.com/tt-a1i/archify/releases/tag/archify-dsh-v1.3.0). |
| Published **1.2.0** tarball, SHA256 `6dbe684f5723d7ea07b1d66a0d3b1d4f810f4c58b889d3f2db1ea41d1f4d342a`, adapter tag commit `428ca6765`, Archify 3.3.0 | Three-platform tag gate on `@deepseek-ai/dsh@0.2.2-rc.5`, Node 22: adapter staging regressions and the real tarball install, discovery/full load, `doctor`/`demo`, package smoke, uninstall, and same-profile upgrades from 0.1.0, 1.0.0, and 1.1.0, plus npm Trusted Publishing (OIDC provenance). The same script also passed on macOS under Node 22.23.3. No running Desktop updater. | Previous support baseline: [three-platform tag gate & npm publish](https://github.com/tt-a1i/archify/actions/runs/45095276646), [release record dated 2026-11-23](https://github.com/tt-a1i/archify/releases/tag/archify-dsh-v1.2.0). |
| Pre-tag candidate **1.3.0** tarball (`archify` + `archify-pr`), SHA256 `7a09f8cb627ca4f143a57cd77ef6599ac498aef50c353b64eb9afc71e58479c7`, adapter commit `f13d383877c4594f071c27196a572ea664837a2c` (624 files, incl. `icon.svg` and 4 `skills/archify-pr/` files), Archify 3.5.0 (`e34325a0…`). Host `@deepseek-ai/dsh@0.4.0-rc.2` from npm, integrity `sha512-n5YMXGD3N7V6EtogLmrHo7zGZvLMU6NbLnDn5yFBEaZAyGocSGbWIiLa/Yr0mksP9BAbniGJtEMszHIwIQPNyg==`. | `distribution-acceptance.mjs` on macOS arm64 with official Node `v22.23.5` (zlib `1.3.1-e00f703`, SHASUMS256 verified) and `pnpm v10.34.11`. Disposable `DSH_HOME`, `DSH_AGENTS_HOME`, and profiles (`archify-dsh-acceptance`, `archify-dsh-upgrade-<version>`). All 58 stages passed: pack, tarball inspect, DSH runtime install, plugin install, profile identity, compose, default/isolated Skill roots, discovery/full load for both `archify` and `archify-pr`, resource bases, `doctor`/`demo`, isolated-`HOME`/`USERPROFILE` `archify-pr --review-guide` and `pr preflight --json` against a disposable Git branch diff, `package-smoke`, shadowing precedence & restore for both `archify` and `archify-pr`, uninstall/base-profile (0 remaining bundled Skills), same-profile upgrades from 0.1.0, 1.0.0, 1.1.0, and 1.2.0 (incl. `archify-pr` verification post-upgrade), and zero-regression (`archify.zip` 616 files, Skills CLI). | Local macOS run on 2027-01-02 on commit `f13d38387`; byte-identical tarball published via tag gate `53302941383` above. |
| Earlier candidate **1.3.0** tarball (`archify` only), SHA256 `630c290d0a2df8c9be8c572428731dd60996a0d2052c78d7d8732d5eacc27329`, adapter commit `6852e780186fde26f67b83ea2f8e5d16a49ca46d` (620 files, incl. `icon.svg`), Archify 3.5.0 (`e34325a0…`). Host `@deepseek-ai/dsh@0.4.0-rc.2` from npm, integrity `sha512-n5YMXGD3N7V6EtogLmrHo7zGZvLMU6NbLnDn5yFBEaZAyGocSGbWIiLa/Yr0mksP9BAbniGJtEMszHIwIQPNyg==`. | `distribution-acceptance.mjs` on macOS arm64 with official Node `v22.23.5` (zlib `1.3.1-e00f703`, SHASUMS256 verified) and `pnpm v10.34.11`. Disposable `DSH_HOME`, `DSH_AGENTS_HOME`, and profiles (`archify-dsh-acceptance`, `archify-dsh-upgrade-<version>`). All 54 stages passed: pack, tarball inspect, DSH runtime install, plugin install, profile identity, compose, default/isolated Skill roots, discovery/full load, resource base, `doctor`/`demo`, `package-smoke` (3.5.0 incl. explainer, story, Code Analysis TS/Java), shadowing precedence & restore, uninstall, base profile, same-profile upgrades from 0.1.0, 1.0.0, 1.1.0, and 1.2.0, and zero-regression (`archify.zip` 616 files, Skills CLI). | Local macOS run on 2027-01-02 on commit `6852e7801` (superseded by the `archify` + `archify-pr` candidate above). |
| Earlier candidate **1.3.0** tarball, SHA256 `aeff14b57e8a31f5895fd909c1a8e88c772d85cd35972a05f2db9ba0004acfb3`, adapter commit `85e8b1e32` (later commits on the preparation branch change only this README; re-packing gives the same digest), Archify 3.4.0. Host `@deepseek-ai/dsh@0.3.0-rc.4` from npm, integrity `sha512-oFCpk2UMNSwwVECCq7HIbOD7zwg7z9CXkaDKXhUd00AdsE7fG6WFd4P32AN+qmO+uwvloK5QqHMReu1823p37Q==`; the registry entry has no `gitHead`, so it is matched to tag `dsh-v0.3.0-rc.4` by version only. | `distribution-acceptance.mjs` on macOS 27.3 arm64 with official Node 22.23.2 (zlib `1.3.1-e00f703`) and pnpm 10.34.10. Disposable `DSH_HOME` and profiles (`archify-dsh-acceptance`, `archify-dsh-upgrade-<version>`); plugin changes by `dsh plugin add` of the local tarball or the integrity-pinned npm baseline; each probe host is sent `SIGTERM` before the next plugin change, and no long-running host is involved. All 54 stages passed: real tarball install, discovery/full load, default and isolated Skill roots, `doctor`/`demo`, package smoke, shadowing, uninstall, and same-profile upgrades from 0.1.0, 1.0.0, 1.1.0 and 1.2.0. | Contributor run on 2026-12-20; receipt in the [1.3.0 preparation PR](https://github.com/tt-a1i/archify/pull/2047). Superseded by the 3.5.0 / `0.4.0-rc.2` candidate above. |
| Desktop **0.3.0-rc.4** bundled `dsh` command on macOS 27.3 arm64: `/usr/local/bin/dsh` → `/Applications/DeepSeek Harness.app/Contents/Resources/runtime/cli/bin/dsh`, which runs the app's Electron binary with `ELECTRON_RUN_AS_NODE=1` on `@deepseek-ai/dsh-desktop-host/lib/cli.js`; `runtime.json` `payloadDigest` `881e53b87b49907241c81feff6912edec74171550dfdbe765e9caac95c681244` | Same candidate tarball; the script stops unless its SHA256 matches. Disposable `DSH_HOME`, `DSH_AGENTS_HOME` and pnpm store; profiles `desk-clean` and `desk-upgrade`. One Desktop app process was running; the check used a disposable `DSH_HOME` and did not address the app's home. Plugin changes by `dsh plugin add`/`remove` through Desktop's bundled pnpm 11.28.5; each probe host is stopped and waited for before the next plugin change. Clean install: `--dump-config` shows one `archify-plugin` row and keeps the base `skill-filesystem` row; the test-only Skill probe loads Archify and all four default-root fixtures with the base provider enabled and disabled; the installed Skill's `doctor`/`demo` pass on the app's bundled Node 24.22.3; removal leaves only `@deepseek-ai/dsh-base`. Same-profile upgrade from npm 1.2.0 (lockfile integrity matches the published tarball): the loaded Archify body changes from 1.2.0's to the candidate's; a personal `archify` copy shadows the bundle, and removing it restores the bundle. | Contributor run on 2026-12-20; log and script in the [1.3.0 preparation PR](https://github.com/tt-a1i/archify/pull/2047). Covers the Desktop-bundled host command and runtime, not the Electron UI, the Desktop-owned `desktop` profile, plugin changes inside it, or the Desktop updater. |
| Desktop **0.3.0-rc.4** on Windows 11 Home China `10.0.26300` (build 26300, AMD64), Desktop-owned `desktop` profile; Desktop-bundled Node `v24.22.3` / pnpm `11.28.5`. Candidate **1.3.0** rebuilt from `dev` integration `52a9ab8507` + Archify `v3.4.0` (`50e924bc…`), tarball SHA256 `3b19ed19b5773fac56d55fb8283f2a4ed49de71ea510631f44f9229c78e3378d` (Windows rebuild, not the `aeff14…` candidate digest). | Installed the tarball into the running Desktop-owned `desktop` profile through DSH's plugin manager (`applied`, no restart); the live Skill catalog gained `archify`, loaded from the plugin-bundled path at 1.3.0 / Archify 3.4.0. `doctor` all `[ok]`; `demo` exit 0; `finalize workflow` passed `validate`/`deliver`/`check`/`browser-check`. Disposable `DSH_HOME` and `DSH_AGENTS_HOME` with the Desktop-bundled `dsh` CLI: add, `--dump-config` (row present), remove (row gone) all exit 0. | Community report in [#2009](https://github.com/tt-a1i/archify/issues/2009#issuecomment-7983283620) (2026-12-23). Not a substitute for `distribution-acceptance.mjs`; rebuilt tarball used no git checkout, and Desktop auto-update was not exercised. |
| Published **1.1.0** tarball, SHA256 `e65d77e4d7ca34562d33f22480b0b4eae2b1e51ef13cd542c2618b228830b20d`, adapter tag commit `cfca6b601`, Archify 3.2.0 | Three-platform tag gate on `@deepseek-ai/dsh@0.2.1-rc.2`, Node 22: adapter staging regressions and the real tarball install, discovery/full load, `doctor`/`demo`, package smoke, uninstall, and same-profile upgrades from both 0.1.0 and 1.0.0. The same script also passed on macOS under official Node 22.23.2. No running Desktop updater. | Previous support baseline: [three-platform tag gate](https://github.com/tt-a1i/archify/actions/runs/42499004935), [release record dated 2026-11-08](https://github.com/tt-a1i/archify/releases/tag/archify-dsh-v1.1.0). |
| Official npm CLI `0.1.2-rc.1` | Linux/macOS/Windows, Node 22, isolated profiles; clean install, load, installed CLI smoke, 0.1.0 → 1.0.0 upgrade, uninstall/base-profile preservation. No running Desktop updater. | Published support baseline: [three-platform tag gate](https://github.com/tt-a1i/archify/actions/runs/37219862967), [release record dated 2026-10-04](https://github.com/tt-a1i/archify/releases/tag/archify-dsh-v1.0.0). |
| Official npm CLI `0.2.0-rc.2` | macOS, Node 26.8.1, pnpm 11.5.2, isolated `web` profile; clean install, unique discovery/full load, `doctor`/`demo`, uninstall, same-profile 0.1.0 → 1.0.0 upgrade and repeat checks. CLI probes stop before package mutation. | Passed in the 2026-10-05 investigation; [maintainer evidence](https://github.com/tt-a1i/archify/issues/716#issuecomment-5991963398). Reused, not an expansion of support. |
| Official npm CLI `0.2.1-alpha.1` | Same isolated macOS procedure and Node/pnpm versions as the preceding row. | Passed in the same [2026-10-05 investigation](https://github.com/tt-a1i/archify/issues/716#issuecomment-5991963398); reused, not an expansion of support. |
| Other OS/Node combinations on these 0.2 hosts; packaged Electron Desktop | Not covered by the two macOS CLI experiments. Reporter: Windows 11 build 26200, Desktop `0.2.0-rc.2`, separate CLI `0.2.1-alpha.1`, updater `1.6.4`; new adapter not yet installed when reported. | Pending native acceptance and exact Desktop binary/command provenance in [#716](https://github.com/tt-a1i/archify/issues/716). No Windows/Desktop success claim. |

The 0.2 experiment installed official npm host dependencies with lifecycle scripts disabled; it tested Skill behavior, not all host native features. It did not rerun the full release gate or source-version package smoke. Its success cannot stand in for Electron packaging, Node 24, or a live third-party updater.

For Desktop evidence, distinguish the standalone npm CLI from the command installed through Desktop's menu. The [official Desktop ownership documentation](https://github.com/deepseek-ai/deepseek-harness/blob/639ed015397290b3745d163aafe02ffee4aa3f84/apps/desktop/README.md#installation-ownership) reserves `desktop` for Electron: only the Desktop-installed command can manage its initialized profile while the application is fully quit. Do not use the standalone CLI or overwrite existing configuration to bypass this boundary. Confirm the binary and command source before any disposable-profile test.

Two external tracks remain open: Windows watcher/rename behavior in [updater #37](https://github.com/Airmetro/dsh-update-checker/issues/37), and the third-party gate's exact rule/file/line evidence in [#716](https://github.com/tt-a1i/archify/issues/716). Watchers are a candidate cause, not a reproduced Windows root cause. Do not equate fault-injected rollback tests with observed data loss, or static package review with clearance of all scanner findings. Native acceptance must separately cover clean install/load, exited-host upgrade/uninstall, and any claimed running-host update path without disabling scanning.

### Community reference boundary

The independent community [dsh-plugin-upgrade-skill reference](https://github.com/oh-my-dsh/dsh-plugin-upgrade-skill/tree/ef075767b476e8000c716a18f848028eebcd5aef) informed the touchpoint inventory; it is not an official DeepSeek compatibility guarantee and was not installed or executed. At that snapshot, its [version index](https://github.com/oh-my-dsh/dsh-plugin-upgrade-skill/blob/ef075767b476e8000c716a18f848028eebcd5aef/skills/plugin-upgrade/references/README.md) has no carded edge for `0.1.7-rc.1 → 0.1.7-rc.2`, `0.2.0-rc.1 → 0.2.0-rc.2`, or `0.2.0-rc.2 → 0.2.1-alpha.1`. The rc.2 field notes are not complete version cards. This targeted official-source review covers Archify's consumed surface across those gaps, not every upstream API.

Its planner is heuristic; its runtime verifier executes installation lifecycle scripts and is POSIX-only. Its release guide still contains a `0.1.1-rc.2` baseline and a broad `<0.2.0` example. Do not copy those examples as this adapter's dependency or support policy. Keep source review, host-checker acceptance, real runtime evidence and publication authorization distinct.

</details>

## Invoke

Ask DSH to load Archify by name:

```text
Use the archify skill to map this repository's runtime architecture.
Show 8–12 core components, one primary path, external dependencies, and trust boundaries.
Put supporting detail in cards instead of adding more edges.
After delivery, return the exact workspace paths of the specification JSON and the HTML artifact.
```

Archify then runs through DSH's ordinary Skill, shell, and filesystem paths. Generated JSON and HTML are normal workspace files.

## Produced Files limitation

Files created by shell commands do **not** automatically appear in the Web Produced Files strip. Ask the agent to return the **exact workspace paths** of the specification JSON and the HTML artifact, then open those files from the workspace.

## Uninstall

```bash
dsh plugin --profile web remove @tt-a1i/archify-dsh
```

The standard plugin command removes the adapter dependency and bundle layer. The base profile remains usable.

## Security posture

- The adapter has no telemetry, network client, credentials handling, or background service
- No `prepare`, `install`, or `postinstall` scripts
- Host-loaded adapter code does not spawn processes or open a second permission path
- Package resolution, provider load, and composition errors fail during normal DSH boot

# `@tt-a1i/archify-dsh` 1.3.0

Community DeepSeek Harness integration for [Archify](https://github.com/tt-a1i/archify). This is **not** an official DeepSeek product and does not imply DeepSeek endorsement.

This package bundles **Archify 3.5.0** and its companion **`archify-pr`** Skill from immutable `v3.5.0` tag commit `e34325a0509413d9e69b4c7a51ad7d79e6f28ab8`. Both bundled core version manifests declare 3.5.0. Every bundled `archify` file is byte-identical to that commit except two `package.json` manifests, whose `scripts` and `devDependencies` are removed; every bundled `archify-pr` file (`LICENSE`, `SKILL.md`, `bin/archify-pr.mjs`, `references/pr-workflow.md`) is byte-identical with executable mode preserved on `bin/archify-pr.mjs`. The `archify-pr` wrapper automatically resolves the sibling `skills/archify/bin/archify.mjs` without a separate installation or `ARCHIFY_BIN`. The `archify` file set and manifest cleaning come from this adapter's clean-Skill stager, which also leaves out the Python extractor's build sources. Archify 3.5.0 includes the `#1996` fix for `pr/story-svg.mjs` that was missing from 3.4.0. The package also declares a square `icon.svg` via `package.json` (`"icon": "./icon.svg"`) for hosts that display plugin icons ([#2208](https://github.com/tt-a1i/archify/issues/2208)). Adapter and Archify versions are independent.

The accepted host is the exact developer-preview **`@deepseek-ai/dsh@0.4.0-rc.2`**. The adapter package declares Node.js **`^22.19.0 || >=24.0.0`**, while the host package declares **`^24.22.3 || >=26.13.1`**. It does not make the host stable or guarantee compatibility with other DSH versions. The three-platform release gate establishes clean installation and same-profile upgrades from plugin 0.1.0, 1.0.0, 1.1.0, and 1.2.0 to 1.3.0 on Linux, macOS, and Windows using Node 22 (that acceptance run does not alter the host's declared Node requirement); the release record carries the verified tarball digest. CLI acceptance does not establish Desktop/Electron or running-host updater support.

## Install or upgrade

Install the exact version in each profile that uses Archify:

```bash
dsh plugin --profile web add @tt-a1i/archify-dsh@1.3.0
```

The same command upgrades an existing plugin. Host migration is a separate action: use the exact host recorded in the accepted release, not an inferred `0.2.x` or `0.3.x` range. Updating DSH itself or the Archify repository does not update an installed plugin. Do not install from Git source: the repository root is not a DSH package.

For an npm download problem, an integrity-verified tarball can be installed with `dsh plugin --profile web add /absolute/path/to/package.tgz`. See the [changelog](CHANGELOG.md) for the bundled Archify changes and the [repository integration README](https://github.com/tt-a1i/archify/tree/main/integrations/deepseek-harness) for publication status.

## Effective Skill source and licenses

Personal and project copies named `archify` or `archify-pr` outrank this bundle on the target host. A successful plugin upgrade does not necessarily upgrade the effective Skill. Check the actual loaded source path and body/version when diagnosing a stale Skill; do not automatically remove live personal/project copies.

The bundle is read from the local host. According to the host's `dsh-skill-filesystem` source, on a non-local execution host without `hostIsOnlyMachine: true`, Archify is still listed from the local host, so its scripts may not exist where the shell runs; with `hostIsOnlyMachine: true`, that host's home roots replace the local custom, user, and bundled roots, so this bundle is not offered. Acceptance covers local-host sessions only.

The adapter remains MIT-licensed. Both bundled Archify 3.5.0 Skills (`archify` and `archify-pr`) are Apache-2.0; `skills/archify/LICENSE`, `LICENSE-MIT`, `NOTICE`, `THIRD_PARTY_NOTICES.md`, and `skills/archify-pr/LICENSE` preserve the applicable grants and attribution. The outer package license does not replace those bundled notices.

## Invoke

Ask DSH to load Archify by name:

```text
Use the archify skill to map this repository's runtime architecture.
Show 8–12 core components, one primary path, external dependencies, and trust boundaries.
Put supporting detail in cards instead of adding more edges.
After delivery, return the exact workspace paths of the specification JSON and the HTML artifact.
```

Archify uses DSH's ordinary Skill, shell, and filesystem paths. Generated files do not automatically appear in the Web Produced Files strip; ask for their **exact workspace paths** and open them from the workspace.

To visualize branch diffs or pull requests, ask DSH to load `archify-pr` by name; it wraps the bundled sibling `archify` CLI automatically.

## Uninstall

```bash
dsh plugin --profile web remove @tt-a1i/archify-dsh
```

The standard plugin command removes the adapter dependency and bundle layer. The base profile remains usable.

## Activation and scope

The bundle mounts one filesystem Skill provider named `archify-plugin`. Its `cordis.patch.yml` contains a `!!js` expression evaluated by the DSH host outside the agent sandbox. The expression uses Node's built-in `path` and `module` helpers to locate this installed package's `skills` directory; it does not fetch data, read credentials, spawn processes, or register another permission path. Review patch changes as host-process code.

The adapter adds no native tools, custom Web client, telemetry, credentials handling, network client, background service, dependencies, or install hooks. The bundled Skill has an optional notification-only stable Archify update checker and bounded network access for authored remote brand assets. It never upgrades this plugin automatically.

`release.json` records the immutable Skill source and exact acceptance host. Reproduce this version from its adapter tag `archify-dsh-v1.3.0` once published, using the committed pack script; use the recorded source rather than a moving branch.

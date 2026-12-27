# Publishing `archify-action` to GitHub Marketplace

Official free publishing guide for the standalone mirror repository [`tt-a1i/archify-action`](https://github.com/tt-a1i/archify-action), generated from [`tt-a1i/archify`](https://github.com/tt-a1i/archify) (`https://archify.si/pr-diff-ci-drift`).

GitHub Marketplace requires `action.yml` at the repository root. The builder writes that entry point and a standalone runtime for `tt-a1i/archify-action@v1`. The full source stays in `tt-a1i/archify`.

## What the mirror ships

- The Action runs `auto`, `compare` and `code-analysis` with Git, Bash and Node.js 20 or 22. All parsers ship in the mirror. No npm install or Archify checkout is needed on the runner.
- A private CLI runs Architecture comparison, SVG export and Code Analysis `prepare`. When JavaScript or TypeScript analysis includes a diagram, `prepare` also runs `deliver architecture` for the component drift check. The temporary analysis view uses only 2D assets.
- Source analysis and other-language counts cover `ts` (JavaScript and TypeScript), `py` (Python), `java` and `kotlin`. The Action rejects `go`, `rust`, `c` and `cpp`. Their extractors are excluded entirely.
- The Action and the full Skill use the same Markdown, HTML parsing, native diagram checking and SVG publication modules under `archify/shared/` and `archify/renderers/shared/`. The Action selects the Architecture validator and rejects Explainer HTML. The HTML parser licenses are in `archify/shared/vendor/`. The mirror omits the general CLI dispatcher, MCP server, Explainer, Story, PR pack, other diagram renderers, Atlas 3D and Three.js.

The builder copies runtime modules byte for byte. For a different entry point or a narrower feature set, `MIRROR_MODULES` in `scripts/build-action-mirror.mjs` selects complete files from `integrations/github-action/mirror/`. Their relative imports resolve at the installed paths in the mirror. Keep lazy subprocess entry points and runtime assets in the builder's explicit inventory.

## 3-minute launch checklist

### 1. Create the empty public mirror repo
Create a public GitHub repository named **`tt-a1i/archify-action`** (no initial README/license needed).

### 2. Build and push the initial mirror snapshot
From a clean checkout of `tt-a1i/archify`:

```sh
MIRROR_DIR="$(mktemp -d)"
node scripts/build-action-mirror.mjs --out "$MIRROR_DIR"

cd "$MIRROR_DIR"
git init -b main
git add .
git commit -m "chore: initial archify-action mirror from tt-a1i/archify"
git remote add origin https://github.com/tt-a1i/archify-action.git
git push -u origin main
```

### 3. Publish free to GitHub Marketplace
1. Open `https://github.com/tt-a1i/archify-action/releases/new`.
2. Create tag `v1.0.0`.
3. GitHub automatically detects root `action.yml` (`author: tt-a1i`, `branding.icon: git-pull-request`, `branding.color: blue`).
4. Check **"Publish this Action to the GitHub Marketplace"**, accept the free Marketplace Developer Agreement if prompted, and choose categories **Code review** and **Continuous integration**.
5. Click **Publish release**.
6. Create and push the floating `v1` tag at the same initial release commit so `tt-a1i/archify-action@v1` in the generated README resolves immediately (on later `v1.x.y` releases, move only the floating `v1` tag):

```sh
git tag -f v1 v1.0.0
git push -f origin v1
```

### 4. Optional: automate future releases
Once `tt-a1i/archify-action` exists and an `ACTION_MIRROR_TOKEN` secret (with `contents: write` on `tt-a1i/archify-action` only) is configured in `tt-a1i/archify`, add this reusable workflow to `.github/workflows/sync-action-mirror.yml`.

Because `.github/workflows/release.yml` publishes releases with the default `GITHUB_TOKEN`, GitHub suppresses downstream `release: published` triggers from that step. Call this workflow explicitly from a follow-up job in `.github/workflows/release.yml` with the verified release commit SHA and tag:

```yaml
  sync-action-mirror:
    needs: release
    uses: ./.github/workflows/sync-action-mirror.yml
    with:
      commit_sha: ${{ github.sha }}
      tag: ${{ github.ref_name }}
    secrets:
      ACTION_MIRROR_TOKEN: ${{ secrets.ACTION_MIRROR_TOKEN }}
```

```yaml
name: Sync archify-action mirror
on:
  workflow_call:
    inputs:
      commit_sha:
        required: true
        type: string
      tag:
        required: true
        type: string
    secrets:
      ACTION_MIRROR_TOKEN:
        required: true
  workflow_dispatch:
    inputs:
      ref:
        description: Source Git ref or commit SHA to sync to mirror main (untagged)
        required: true
        type: string
permissions:
  contents: read

jobs:
  sync:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
        with:
          ref: ${{ inputs.commit_sha || inputs.ref }}
          fetch-depth: 0
          path: source
          persist-credentials: false
      - name: Verify release commit matches tag
        if: ${{ inputs.tag != '' }}
        env:
          COMMIT_SHA: ${{ inputs.commit_sha }}
          TAG: ${{ inputs.tag }}
        run: |
          set -euo pipefail
          git check-ref-format "refs/tags/$TAG"
          if [[ ! "$COMMIT_SHA" =~ ^[0-9a-f]{40}$ ]]; then
            echo "commit_sha must be a full 40-character hex commit SHA." >&2
            exit 1
          fi
          CHECKED_OUT="$(git -C source rev-parse HEAD)"
          if ! git -C source show-ref --verify --quiet "refs/tags/$TAG"; then
            echo "Tag $TAG does not exist in source checkout." >&2
            exit 1
          fi
          TAGGED_SHA="$(git -C source rev-list -n 1 "refs/tags/$TAG")"
          if [ "$CHECKED_OUT" != "$COMMIT_SHA" ] || [ "$TAGGED_SHA" != "$COMMIT_SHA" ]; then
            echo "Verified commit mismatch: checkout=$CHECKED_OUT tag=$TAGGED_SHA expected=$COMMIT_SHA" >&2
            exit 1
          fi
      - uses: actions/checkout@v5
        with:
          repository: tt-a1i/archify-action
          path: mirror-repo
          token: ${{ secrets.ACTION_MIRROR_TOKEN }}
      - uses: actions/setup-node@v6
        with:
          node-version: 22
          package-manager-cache: false
      - name: Build standalone mirror
        run: node source/scripts/build-action-mirror.mjs --root source --out "$RUNNER_TEMP/mirror"
      - name: Push mirror and tag atomically
        env:
          TAG: ${{ inputs.tag }}
        run: |
          set -euo pipefail
          if [ -n "$TAG" ]; then
            git check-ref-format "refs/tags/$TAG"
          fi
          find mirror-repo -mindepth 1 -maxdepth 1 ! -name '.git' -exec rm -rf {} +
          cp -R "$RUNNER_TEMP/mirror/." mirror-repo/
          cd mirror-repo
          git config user.name 'github-actions[bot]'
          git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
          git add -A
          if [ -n "$TAG" ] && git ls-remote --exit-code --tags origin "refs/tags/$TAG" >/dev/null 2>&1; then
            git fetch --depth=1 origin "refs/tags/$TAG:refs/tags/$TAG"
            if git diff --cached --quiet "refs/tags/$TAG"; then
              echo "Tag $TAG already matches the built mirror; no-op."
              exit 0
            fi
            echo "Tag $TAG already exists on origin with different contents; refusing to overwrite." >&2
            exit 1
          fi
          has_commit=0
          if ! git diff --cached --quiet; then
            git commit -m "chore: sync archify-action ${TAG:-manual}"
            has_commit=1
          fi
          if [ -n "$TAG" ]; then
            git tag "$TAG"
            git push --atomic origin main "refs/tags/$TAG"
          elif [ "$has_commit" -eq 1 ]; then
            git push origin main
          fi
```

## Verification before publishing
Run the bundled verification suite in `tt-a1i/archify`:

```sh
node --test test/github-action.test.mjs test/action-mirror-bundle.test.mjs
```

The mirror tests compare two builds byte for byte, check the root metadata, imports, excluded paths and size limits, then run the packaged Action in temporary workspaces. They verify delta HTML, light and dark SVGs, TypeScript cycle and component drift detection, and source analysis for Python, Java and Kotlin. The builder prints `fileCount` and `totalBytes` for each build.

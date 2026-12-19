# Publishing `archify-action` to GitHub Marketplace

Official free publishing guide for the standalone mirror repository [`tt-a1i/archify-action`](https://github.com/tt-a1i/archify-action), generated from [`tt-a1i/archify`](https://github.com/tt-a1i/archify) (`https://archify.si/pr-diff-ci-drift`).

> **Why a mirror repository?** GitHub Marketplace only lists Actions whose `action.yml` sits at the repository root. Keeping the full source in `tt-a1i/archify` and mirroring only the traced runtime subset via `scripts/build-action-mirror.mjs` gives users a single-click `tt-a1i/archify-action@v1` install with zero source patching and zero website/docs/test bloat.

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
2. Create tag `v1.0.0` (and later move a floating major tag `v1` to the latest `v1.x.y` commit).
3. GitHub automatically detects root `action.yml` (`author: tt-a1i`, `branding.icon: git-pull-request`, `branding.color: blue`).
4. Check **"Publish this Action to the GitHub Marketplace"**, accept the free Marketplace Developer Agreement if prompted, and choose categories **Code review** and **Continuous integration**.
5. Click **Publish release**.

### 4. Optional: automate future releases
Once `tt-a1i/archify-action` exists and an `ACTION_MIRROR_TOKEN` secret (with `contents: write` on `tt-a1i/archify-action` only) is configured in `tt-a1i/archify`, add this workflow to `.github/workflows/sync-action-mirror.yml`:

```yaml
name: Sync archify-action mirror
on:
  release:
    types: [published]
  workflow_dispatch:

jobs:
  sync:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v5
        with:
          path: source
      - uses: actions/setup-node@v6
        with:
          node-version: 22
          package-manager-cache: false
      - name: Build standalone mirror
        run: node source/scripts/build-action-mirror.mjs --root source --out "$RUNNER_TEMP/mirror"
      - name: Push mirror and tag
        env:
          MIRROR_TOKEN: ${{ secrets.ACTION_MIRROR_TOKEN }}
          TAG: ${{ github.event.release.tag_name }}
        run: |
          git clone "https://x-access-token:${MIRROR_TOKEN}@github.com/tt-a1i/archify-action.git" "$RUNNER_TEMP/repo"
          find "$RUNNER_TEMP/repo" -mindepth 1 -maxdepth 1 ! -name '.git' -exec rm -rf {} +
          cp -R "$RUNNER_TEMP/mirror/." "$RUNNER_TEMP/repo/"
          cd "$RUNNER_TEMP/repo"
          git config user.name 'github-actions[bot]'
          git config user.email '41898282+github-actions[bot]@users.noreply.github.com'
          git add -A
          if ! git diff --cached --quiet; then
            git commit -m "chore: sync archify-action ${TAG:-manual}"
            git push origin main
          fi
          if [ -n "$TAG" ]; then
            git tag -f "$TAG"
            git push -f origin "$TAG"
          fi
```

## Verification before publishing
Run the bundled verification suite in `tt-a1i/archify`:

```sh
node --test test/github-action.test.mjs test/action-mirror-bundle.test.mjs
```

It builds the mirror into an isolated temporary directory outside the repository, asserts zero bloat and valid Marketplace metadata, checks determinism, and executes `compare`, TypeScript `code-analysis`, and Python `code-analysis` with zero references back to the source checkout.

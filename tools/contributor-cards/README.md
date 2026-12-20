# Contributor cards

Generate a thank-you card for a human-authored GitHub PR merged into `dev` or the repository's default branch. The CLI checks the merge and author against the GitHub API and saves the original PR title, number, author, merge date and commit in the source record.

Version 2 renders the English front of the [website contributor card](../../website/src/data/contributor-card.mjs). The card shows the contributor's profile and areas of work. The CLI combines the [contributor index](../../website/src/data/contributors.json) with the PR's changed files, counting the merge only if the index hasn't recorded it yet. Newcomers get a provisional number until the next website refresh.

## Generate a preview

Use Node 22 or newer, Chrome and either an authenticated `gh` session or `GH_TOKEN`.

```sh
node tools/contributor-cards/cli.mjs --pr 394 --out /tmp/archify-card
```

Use `--repo owner/repository` to select another repository and `ARCHIFY_CHROME` to select a Chrome executable. Linux needs `fonts-noto-cjk` for the Chinese role label. Preview mode never writes to GitHub.

[The renderer](card.mjs) embeds the SVG, JetBrains Mono, Space Grotesk and Inter from [website fonts](../../website/public/fonts/), and a GitHub avatar when available. The contributor's initial serves as a fallback. Chrome loads the self-contained HTML with network requests blocked, checks font loading and text bounds, then captures the 1200 × 630 stage at 2× scale.

A preview of PR #394 produces these files.

- `pr-394.html` and `pr-394.png` (2400 × 1260).
- `pr-394.json` with the source record, contributor number, domain counts and PNG SHA-256.
- `pr-394.check.json` with browser measurements and `pr-394.comment.md` with the proposed reply.

## Publish and reply

```sh
node tools/contributor-cards/cli.mjs --pr 394 --out /tmp/archify-card --publish
```

This is an explicit external write. It atomically adds the PNG and source record to the dedicated `contributor-cards` branch, verifies that the public image is readable, and posts a thank-you reply on that PR. Only public repositories are supported for publication. It does not create a Release, tag, Pages deployment or commit on main.

By default, the data branch lives in the PR repository. To store cards separately, set `--storage-repo owner/repository` or `CONTRIBUTOR_CARDS_REPO` and provide `CONTRIBUTOR_CARDS_TOKEN` with write access to that public repository. It needs an initial commit. The reply still goes to the original PR. A successful publication also writes `pr-394.publication.json` locally for this example.

The reply links to the interactive card at `https://archify.si/c/<slug>` and its Chinese version. If the contributor is absent from the site index or the index is unavailable, the reply links to the contributor directory until a site refresh adds their card.

Each PR has a stable pair of filenames and one comment marker. Identical images and source records do not create new commits. A repeated run reuses or updates the authenticated publisher's existing reply. It does not edit comments owned by another user. Consequently, use the workflow consistently for production; publishing locally as a person and later as the Actions bot creates separately owned replies. Existing images remain available through commit-pinned links. A failed comment request can be recovered by rerunning. Ref updates are fast-forward only, and conflicts retry against the latest tree without dropping other PR cards.

## GitHub workflow

[Contributor cards](../../.github/workflows/contributor-cards.yml) provides:

- Automatic publication after a human-authored PR from someone other than the repository owner merges into `dev` or `main` in `tt-a1i/archify`.
- **Run workflow** with a merged PR number for preview or backfill, including owner PRs. **Publish** defaults to false; enable it to post/update the reply.
- A downloadable workflow artifact retained for seven days; published PNGs live in the data branch independently of that retention.
- Scoped unit/browser checks on PRs and pushes to `dev` or `main` when this tool or its workflow changes.

Privileged runs explicitly check out the default branch, never the PR head or merge ref. The CLI validates PR metadata from the API and keeps the PR title in JSON. The renderer escapes the contributor login before embedding it in HTML and SVG. Exported HTML has a restrictive content policy, and Chrome blocks network requests during rendering. Checkout does not persist credentials. Job permissions are limited to repository content and PR comments. Per-PR concurrency prevents duplicate replies; publication handles races between different PRs.

To stop automatic replies, disable this workflow in Actions. Historical PRs are not automatically backfilled. Re-enable and use a manual run to recover a failed card. No separate API key, paid image generation or external publishing service is needed for each card.

## Validation

```sh
node --test tools/contributor-cards/test/*.test.mjs
```

Chrome is required. The tests cover merge eligibility, profile matching and counting, avatar validation, embedded fonts, SVG text bounds, PNG dimensions, publication retries, comment ownership and external storage. Inspect the PNG to assess the visual result.

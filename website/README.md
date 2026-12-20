# Archify website

The public website is an independent Astro + TypeScript project in this repository. It builds static files for GitHub Pages at `/archify/`; it does not add dependencies to the distributed Skill.

## Development

Use Node.js 22.12 or newer (CI uses Node 22).

```sh
cd website
pnpm install --frozen-lockfile
pnpm run dev
```

For the default GitHub Pages target, open `http://localhost:4321/archify/`.
If Astro reports a different port, use that port with the same `/archify/` path.

Run the checks from `website/` in another terminal or after stopping the dev server.

```sh
pnpm run check
pnpm test
pnpm run preview
```

TypeScript stays on the supported 6.x line because the Astro checker currently requires its programmatic API.

## Source ownership

- `src/pages/` renders the 26 routes in `sitePages` (`src/data/site-urls.mjs`) in both English and Chinese. Each language has eight main pages and 18 case articles. The homepages build as `index.html` and `zh.html`, with other Chinese routes under `zh/`. Contributor lists and cards have their own [route inventory](#contributor-cards).
- `src/layouts/SiteLayout.astro` and `src/components/Navigation.astro`: shared document and navigation.
- `src/components/Brand.astro`: the Archify logo in the shared navigation and homepage.
- `src/components/GalleryCard.astro` and `src/data/gallery-presentation.mjs`: shared gallery presentation and curated case metadata (while `scripts/build-gallery.mjs` imports only `CASES` to generate `.public/gallery/{artifacts,sources,manifest.json}`).
- `src/data/site.ts`: version and content derived from the Skill package, canonical recipes and validated gallery manifest. Do not paste generated recipe JSON into pages.
- `src/styles/` and `src/scripts/`: shared and page-specific CSS and browser scripts.
- `public/` holds website-only static files. [`scripts/stage-public.mjs`](scripts/stage-public.mjs) copies Git-tracked files (including the repository-root `llms.txt`) into `.public/`, rejects symlinks and URL collisions, and stages Skill distribution separately. Add new static assets to Git before previewing them.

The `isPublicDocsPath` allowlist in `stage-public.mjs` controls which tracked files ship from `docs/`. All paths below are relative to that directory.

- `.nojekyll`, `skill-updates/archify/stable.json` (`llms.txt` is staged directly from the repository root).
- Only the explicit allowlist of website-referenced images and SVGs under `assets/` (top-level diagram/brand/social assets, `code-analysis-views/{atlas,atlas-3d}.png`, `explainer/*.webp`, `life/*.webp`, and active `sponsors/` logos). README banners, QR codes, payment images, and review evidence stay in Git without being staged to the public website.
- Artifacts and available inputs listed in [`PUBLISHED_CASES`](src/data/published-cases.mjs), HTML files directly under `cases/`, and the Astron runtime visual-check JSON and light/dark PNGs at 1440×900 and 2048×1320.

Staging generates `gallery/artifacts/*.html`, `gallery/sources/*.json` and the proof manifest from tracked Skill examples. Cases marked `render` in the inventory are built from staged inputs. Keep the finalize Explainer with frozen source excerpts and the Shanghai City Walk community page in Git.

Source-backed architecture cases use the current Viewer and layout engine on every build. Staging reads the private `docs/cases/*.architecture.evidence.json` files directly, validates them against the staged input bytes and checks the rendered HTML. Only the authored JSON and rendered HTML get public URLs. See [publishing a case](../CONTRIBUTING.md#publishing-a-source-backed-architecture-case) for refresh and PR admission.

The Astron `astron-agent-runtime.architecture.visual-check.*` report and screenshots retain their original public URLs as historical acceptance evidence. They describe the original capture and cannot certify a fresh build.

The legacy static HTML snapshots (`docs/index.html`, `docs/gallery.html`, `docs/guide.html`, `docs/start.html`) and their page templates have been retired. The Astro project under `website/` is the single deployed website source.

## Validation and publishing

`pnpm test` builds the site and runs `pnpm run test:built`, which checks the homepage proof, release labels, Astro anchors, gallery/start/guide DOM contracts, and privacy metrics. It verifies that allowlisted files retain their source bytes outside the exact SEO metadata block added to published HTML artifacts, and that excluded non-page files stay out of `dist/`.

The existing real Chrome integration suite can run against the built site, including its `/archify` deployment prefix:

```sh
ARCHIFY_SITE_ROOT="$PWD/dist" ARCHIFY_SITE_INTEGRATION=1 \
ARCHIFY_CHROME="/path/to/chrome" \
pnpm run test:browser
```

Use `pnpm run test:browser --list` to inspect the inventory without Chrome. Append `--shard=1/2` or `--shard=2/2` to the list command or the integration command above to select one half. Omitting the shard runs the full inventory.

CI runs the Pages checks and both browser shards in separate workspaces at the same commit. The `website` gate compares SHA-256 manifests for every built file and combines the screenshots into `website-homepage-evidence`. The protected Pages deployment downloads `website-dist` from the checks workspace only after all checks pass and the builds match. Build output, caches and staged assets are ignored by Git.

## Cloudflare Pages migration

The same source can build a second static site for `https://archify.si/`:

```sh
ARCHIFY_SITE_TARGET=cloudflare pnpm run build
ARCHIFY_SITE_TARGET=cloudflare node --test test/deployment-target.test.mjs
node scripts/check-cloudflare-output.mjs
ARCHIFY_SITE_ROOT="$PWD/dist-cloudflare" ARCHIFY_SITE_BASE='' \
ARCHIFY_SITE_INTEGRATION=1 ARCHIFY_CHROME="/path/to/chrome" pnpm run test:browser
```

This writes `dist-cloudflare/`; the default build still writes `dist/` for GitHub Pages. Cloudflare uses root asset paths, formal-domain sharing/canonical URLs, and a top-level `404.html` so unknown URLs do not silently return the homepage. Keep file-format pages: changing to directory-format pages would change the base used by relative proof and asset links. Pages redirects `.html` routes to extensionless routes; verify the actual Pages preview, especially `/gallery`, `/gallery.html`, `/gallery/`, standalone diagrams, query strings and fragments.

When Cloudflare is selected, both browser shards also verify that target. The `website` gate requires their builds to match before deployment. The optional `deploy-cloudflare` job runs only on `main` after the same test/package/manifest gates as GitHub Pages, rejects an obsolete source revision, and uploads the verified `website-cloudflare-dist` artifact. Enable it with repository variables `CLOUDFLARE_PAGES_PROJECT` and `CLOUDFLARE_ACCOUNT_ID`, plus secret `CLOUDFLARE_API_TOKEN` restricted to **Account / Cloudflare Pages / Edit** on the selected account. Never commit the token or put it in build artifacts.

When using a Git-connected Pages project, disable automatic production and preview deployments before enabling CI uploads, so Cloudflare does not publish an unchecked parallel build. A Direct Upload project can also receive these GitHub Actions uploads, but cannot later be converted to Git integration. Both approaches retain GitHub as the source and provide automatic deployment from the gated workflow. See [Git integration](https://developers.cloudflare.com/pages/get-started/git-integration/) and [CI uploads](https://developers.cloudflare.com/pages/how-to/use-direct-upload-with-continuous-integration/).

Cut over in this order:

1. Review the migration on `dev`, then promote only the reviewed migration to stable `main`; do not deploy the unrelated development feature batch as part of a hosting change. Record the stable source SHA and tested artifact.
2. Deploy and check the Pages preview for every route in both languages, contributor pages, mobile navigation, language/theme state, proof iframes and links, images, installation/download destinations and real missing-route 404s. Static hosting uses the free plan without Functions, a server or a paid China Network.
3. Add `archify.si` as a free Cloudflare zone. Inventory existing DNS records (including MX/TXT), registrar DNSSEC and DS records before changing nameservers; preserve records used by other services. Bind the root domain inside the Pages project, not only by adding DNS records.
4. Change only `archify.si`'s nameservers at Dynadot to the two assigned by Cloudflare. Keep registration and renewal at Dynadot. Verify authoritative DNS, active zone/domain status and HTTPS certificate issuance before changing public links.
5. Configure `www.archify.si` to redirect permanently to the root domain, preserving paths and query strings. Check both HTTP and HTTPS and avoid redirect loops. Keep the Pages preview available until formal-domain acceptance is complete.
6. Test the formal domain through actual mainland networks without a proxy. Record operator, location, time and observed page/resource behavior; tests through a local proxy or an overseas runner do not establish mainland availability. Fonts are self-hosted under `public/fonts/`, and outbound actions still link to GitHub, so validate the full user journey.
7. Only after acceptance, update README and repository website metadata. Social profile edits are a separate account action. Keep GitHub Pages and the old `skill-updates/archify/stable.json` endpoint available: existing installed Skills still request that URL. Do not change the Skill updater or install/update live Skills as part of this migration.

For rollback, disable the Cloudflare deployment variable and roll back to the last verified Pages deployment; keep the old GitHub site available. Record DNS before any cutover so changes can be reversed deliberately. Removing a project is not a rollback: first detach custom domains and their DNS records to avoid dangling destinations.

### Retiring GitHub Pages

The update manifest moved first: new Skill versions poll `https://archify.si/skill-updates/archify/stable.json`, while already-published versions still poll `https://tt-a1i.github.io/archify/skill-updates/archify/stable.json`. Retire GitHub Pages in this order:

1. Keep the current Pages build and `docs/skill-updates/archify/stable.json` publication unchanged during the manifest URL cutover.
2. After enough users have upgraded, reduce Pages to only the update manifest and redirects to `archify.si`; keep the manifest available for older installed Skills.
3. Once old Skills no longer need the manifest, remove the GitHub Pages build target and `deploy-pages` workflow.

The migration visual receipt is in `test/evidence/visual-parity.json`. Full-page comparisons use identical browser/viewports and wait for fonts. Animation is frozen and iframe pixels are hidden in both versions; iframe files are instead verified byte-for-byte, and unmasked pages are inspected separately.

## Search and AI discovery

The 26 localized routes serve translated body text and metadata in both languages before JavaScript runs. Language links navigate to real URLs, and the URL language takes precedence over stored preferences. Existing `?lang=` entry links migrate to the matching route and preserve other parameters and fragments. Guide drafts survive a language switch once in session storage, expire after 30 seconds, and are never placed in the URL or sent over the network.

`src/data/site-urls.mjs` defines the preferred `https://archify.si` URLs for both hosts. Each language has its own canonical and reciprocal `en`/`zh-Hans`/`x-default` links. GitHub Pages retains its `/archify` resource paths while pointing search engines to the official domain. Release identity and recipes come from this checkout: stable and development builds must not advertise each other's capabilities.

The build produces `robots.txt` and a `sitemap.xml` covering both languages, contributor pages, curated gallery artifacts and published standalone cases. It verifies gallery manifest hashes and checks the case inventory before adding a marked metadata block to the deployed HTML heads. Source JSON remains accessible and receives `X-Robots-Tag: noindex` on Cloudflare. GitHub Pages cannot set that response header. Robots rules allow crawling these evidence URLs so their indexing headers can be read. `robots.txt` disallows only the synthetic RFC 6901 JSON Pointer prefixes (`/panels/`, `/answer/`, `/answer$`, `/meta/`, `/meta$`, `/sources/`) extracted from embedded Explainer source maps while leaving `/gallery/sources/` and `/cases/` crawlable so their `X-Robots-Tag: noindex` headers can be read.

After publication, verify the actual Cloudflare response, including any managed robots rules, redirects, sitemap URLs and headers. Submit the deployed sitemap to verified Google Search Console and Bing Webmaster Tools properties, then inspect real crawl and index results. Google AI controls, search impressions and Bing AI citation reports are separate account observations; successful builds and submissions do not establish rankings or AI citations. Avoid fabricated ratings, install statistics or daily sitemap modification dates. Search access and AI training permissions are independent decisions.
## Lightweight Skill distribution

The website build generates `/.well-known/agent-skills/index.json` and a
content-addressed ZIP for each published Skill beside it. Both GitHub Pages
(under `/archify`) and Cloudflare use relative archive URLs. The core package
comes from the same tracked-only `stage-clean-skill.mjs` selection used by the
canonical ZIP and DSH; the `archify-pr` companion comes from
`stage-clean-companion-skill.mjs`. Each archive contains `SKILL.md` at the root,
as required by discovery schema 0.2.0. The original `archify.zip` format and
GitHub installation source are unchanged.

After deploying and verifying the endpoint, the lightweight source is:

```sh
npx -y skills@latest add https://archify.si --list --full-depth
npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent codex --copy
```

The second command selects a project installation of both `/archify` and
`/archify-pr`; global installation requires an explicit `--global`. Skills CLI
1.7.4 is the validation baseline. It downloads each Skill archive instead of
cloning the development repository, verifies its SHA-256 digest, and records
the website source in its lock file. A project can apply subsequent updates with
`npx -y skills@latest update archify archify-pr --project`. An update replaces
the installed Skill directory. Move any unmanaged files out of
`.agents/skills/archify` and `.agents/skills/archify-pr` before updating; this
is not a read-only check.
Existing GitHub-source installations keep their original update source; a new
website endpoint does not silently migrate them. Bare ZIP URLs are not a
substitute for the discovery source because their update tracking differs.

This channel follows the website's deployed source revision, not necessarily the
latest release tag. Deploy only accepted stable source to the production domain;
development previews carry the development package. Do not advertise the new
source until public discovery, installation, package smoke, and update behavior
have been checked on the deployed endpoint. Website-source attribution is
distinct from the GitHub-source skills.sh listing; do not promise that its
install counts or audit links will be combined with that listing.

No new server, installer, manually maintained Skill copy, or npm package is
required. Roll back the complete website deployment to roll back the index and
its archive together. Keep the existing GitHub source available as a fallback.

## Contributor cards

`/c/<login>` and `/zh/c/<login>` give every external contributor a flippable, shareable card, and `/contributors` lists them all. The pages, sitemap entries and Cloudflare checks are generated from the committed `src/data/contributors.json`; each card's social preview is `public/assets/contributors/<login>.jpg`. The build never calls GitHub.

Refresh both after merging contributor PRs (needs an authenticated `gh`, release tags and Chrome; set `ARCHIFY_CHROME` if it is not found):

```sh
git fetch origin --tags
cd website
node scripts/refresh-contributors.mjs --images
git add src/data/contributors.json public/assets/contributors
```

The data covers merged PRs to `tt-a1i/archify` by anyone except the maintainer and bot accounts. Contributors are matched by GitHub account id, so card numbers and card URLs never change, even after a username change (the card then shows the new name). New contributors are numbered after everyone else in order of their first merge; if a newcomer's username is a slug another account already published, the refresh stops for a maintainer decision. A card's title comes from the module its contributor changed most (`scripts/refresh-contributors.mjs` documents the weighting), and `src/data/contributor-card.mjs` owns the card faces.

The same refresh writes the maintainer's card as `author` (No. 0000, homepage only, no card page). Its PR count and modules use the same classification; its release facts describe the project (first stable tag, number of stable tags, first commit), because the project predates merged PRs. The homepage band shows it on top of two contributor cards, and its search form submits to `/contributors?q=<login>`.

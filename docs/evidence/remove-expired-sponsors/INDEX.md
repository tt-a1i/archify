# Visual evidence: remove expired sponsor listings

Base is `origin/dev` at `daa5114e`. Candidate is this branch after removing the ZTURBO, Supercode, and AICodeMirror listings. Shots are 2× PNG captures of the README sponsor surfaces (GitHub-like markdown CSS) and the Cloudflare production website build (`ARCHIFY_SITE_TARGET=cloudflare`, base `/`).

Languages: English and Simplified Chinese. Themes: light and dark, except the README header summary (light only).

## What should change

- README header summary: `Kimi Work · Supercode · OpenLux` → `Kimi Work · OpenLux` (EN and ZH).
- README sponsor table: drop the Supercode, AICodeMirror, and ZTURBO rows. OpenLux, PackyCode, and Infistar remain.
- Website `#sponsors` grid: six cards → three remaining cards, renumbered 01–03 (OpenLux, PackyCode, Infistar).
- Homepage sponsors strip: those three names remain beside the featured Kimi Work partner.
- Featured Kimi Work block and the contact/footer notes are unchanged.

## File names

`{surface}-{lang}-{base|candidate}-{theme}-{region}.png`

- `readme-*-header.png`: partners summary under the README title.
- `readme-*-top.png` / `*-table.png` / `*-note.png`: heading and Kimi copy, sponsor table, contact note.
- `website-sponsors-*-head.png` / `*-kimi.png` / `*-grid.png` / `*-footer.png`: community `#sponsors` plate.
- `website-strip-*.png`: homepage strip.

README captures load checked-in logos from the matching worktree. Supercode’s logo is a remote CDN asset, so the base table shows a broken-image icon for that row; the row itself is present on base and absent on candidate.

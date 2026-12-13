# Infistar removal (README + website) — visual evidence

Base-vs-candidate screenshots after removing the Infistar sponsor from the README files and the website, per the maintainer's instruction on 2026-12-12 ("然后infistar，13号撤掉，readme和官网都是"). Remaining order: Devin (featured), then 01 OpenLux, 02 Yuzuapi. Captured at `deviceScaleFactor: 2` with puppeteer-core and Chrome.

- Base = `origin/main` at `e49d268e`. Candidate = this PR branch.
- README: the sponsors section (`<a id="sponsors">` up to the next section) of `README.md` (EN), `README_ZH.md` (ZH) and `README_JA.md` (JA, which never listed Infistar and is unchanged), rendered with GitHub markdown CSS, light and dark via `prefers-color-scheme`.
- Website community sponsors section: `#sponsors` on `/community.html` (EN) and `/zh/community.html` (ZH) from the Cloudflare (`archify.si`) static build, viewport 1440 px wide, light and dark via the site theme. `*-section.png` is the whole section; `*-plate.png` is the sponsors plate.
- Homepage strip: `.sponsors-strip` on `/index.html` (EN), light and dark.
- `responsive/`: EN light plate at 820 px and 390 px wide (main base vs candidate), to check the tablet and mobile layouts.
- Layout: with two paid cards left, the desktop sponsors grid is changed from three columns to two, so no empty third cell remains. The rail label changes from "01 — 03" to "01 — 02".
- The plate crops are pixel-identical between the `dev` and `main` PRs.

| File | Role |
| --- | --- |
| `readme-en-base-dark-sponsors.png` | README sponsors section |
| `readme-en-base-light-sponsors.png` | README sponsors section |
| `readme-en-candidate-dark-sponsors.png` | README sponsors section |
| `readme-en-candidate-light-sponsors.png` | README sponsors section |
| `readme-ja-base-dark-sponsors.png` | README sponsors section |
| `readme-ja-base-light-sponsors.png` | README sponsors section |
| `readme-ja-candidate-dark-sponsors.png` | README sponsors section |
| `readme-ja-candidate-light-sponsors.png` | README sponsors section |
| `readme-zh-base-dark-sponsors.png` | README sponsors section |
| `readme-zh-base-light-sponsors.png` | README sponsors section |
| `readme-zh-candidate-dark-sponsors.png` | README sponsors section |
| `readme-zh-candidate-light-sponsors.png` | README sponsors section |
| `website-sponsors-en-base-dark-plate.png` | community #sponsors |
| `website-sponsors-en-base-dark-section.png` | community #sponsors |
| `website-sponsors-en-base-light-plate.png` | community #sponsors |
| `website-sponsors-en-base-light-section.png` | community #sponsors |
| `website-sponsors-en-candidate-dark-plate.png` | community #sponsors |
| `website-sponsors-en-candidate-dark-section.png` | community #sponsors |
| `website-sponsors-en-candidate-light-plate.png` | community #sponsors |
| `website-sponsors-en-candidate-light-section.png` | community #sponsors |
| `website-sponsors-zh-base-dark-plate.png` | community #sponsors |
| `website-sponsors-zh-base-dark-section.png` | community #sponsors |
| `website-sponsors-zh-base-light-plate.png` | community #sponsors |
| `website-sponsors-zh-base-light-section.png` | community #sponsors |
| `website-sponsors-zh-candidate-dark-plate.png` | community #sponsors |
| `website-sponsors-zh-candidate-dark-section.png` | community #sponsors |
| `website-sponsors-zh-candidate-light-plate.png` | community #sponsors |
| `website-sponsors-zh-candidate-light-section.png` | community #sponsors |
| `website-strip-en-base-dark.png` | homepage strip |
| `website-strip-en-base-light.png` | homepage strip |
| `website-strip-en-candidate-dark.png` | homepage strip |
| `website-strip-en-candidate-light.png` | homepage strip |
| `responsive/main-base-en-light-390.png` | community #sponsors, responsive width |
| `responsive/main-base-en-light-820.png` | community #sponsors, responsive width |
| `responsive/main-candidate-en-light-390.png` | community #sponsors, responsive width |
| `responsive/main-candidate-en-light-820.png` | community #sponsors, responsive width |

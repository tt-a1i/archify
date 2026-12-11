# Yuzuapi on the website, PackyCode removed — visual evidence

Base-vs-candidate screenshots of the website sponsors surfaces after removing PackyCode and adding Yuzuapi (柚子API) as the second paid sponsor, so the order is Devin (featured), then OpenLux, Yuzuapi, Infistar. Captured at `deviceScaleFactor: 2` with puppeteer-core and Chrome, `waitUntil: domcontentloaded`.

- Base = `origin/main` at `3104147c` (after the README PRs #1719 / #1720 merged). Candidate = this PR branch.
- Community sponsors section: `#sponsors` on `/community.html` (EN) and `/zh/community.html` (ZH), from the Cloudflare (`archify.si`) static build, viewport 1440 px wide, light and dark via the site theme (`data-theme` plus `archify-site-theme`). `*-section.png` is the whole section; `*-plate.png` is the sponsors plate; `*-yuzuapi-card.png` is the Yuzuapi card alone.
- Homepage strip: `.sponsors-strip` on `/index.html` (EN), light and dark.
- The Yuzuapi card uses the sponsor-supplied lockup with 「做最稳定的 API 中转站」 (`docs/assets/sponsors/yuzuapi-logo-light.svg` / `yuzuapi-logo-dark.svg`). The capture confirmed the light logo is shown in light theme and the dark logo in dark theme.
- The plate, card, and candidate strip crops are pixel-identical between the `dev` and `main` PRs. Some full-section and base strip shots differ between branches only in the page header/nav area above the sponsors content.

| File | Role |
| --- | --- |
| `website-sponsors-en-base-dark-plate.png` | community #sponsors |
| `website-sponsors-en-base-dark-section.png` | community #sponsors |
| `website-sponsors-en-base-light-plate.png` | community #sponsors |
| `website-sponsors-en-base-light-section.png` | community #sponsors |
| `website-sponsors-en-candidate-dark-plate.png` | community #sponsors |
| `website-sponsors-en-candidate-dark-section.png` | community #sponsors |
| `website-sponsors-en-candidate-dark-yuzuapi-card.png` | community #sponsors |
| `website-sponsors-en-candidate-light-plate.png` | community #sponsors |
| `website-sponsors-en-candidate-light-section.png` | community #sponsors |
| `website-sponsors-en-candidate-light-yuzuapi-card.png` | community #sponsors |
| `website-sponsors-zh-base-dark-plate.png` | community #sponsors |
| `website-sponsors-zh-base-dark-section.png` | community #sponsors |
| `website-sponsors-zh-base-light-plate.png` | community #sponsors |
| `website-sponsors-zh-base-light-section.png` | community #sponsors |
| `website-sponsors-zh-candidate-dark-plate.png` | community #sponsors |
| `website-sponsors-zh-candidate-dark-section.png` | community #sponsors |
| `website-sponsors-zh-candidate-dark-yuzuapi-card.png` | community #sponsors |
| `website-sponsors-zh-candidate-light-plate.png` | community #sponsors |
| `website-sponsors-zh-candidate-light-section.png` | community #sponsors |
| `website-sponsors-zh-candidate-light-yuzuapi-card.png` | community #sponsors |
| `website-strip-en-base-dark.png` | homepage strip |
| `website-strip-en-base-light.png` | homepage strip |
| `website-strip-en-candidate-dark.png` | homepage strip |
| `website-strip-en-candidate-light.png` | homepage strip |

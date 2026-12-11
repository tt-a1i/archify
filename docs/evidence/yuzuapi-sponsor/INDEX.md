# Yuzuapi sponsor listing — visual evidence

Base-vs-candidate screenshots of the README sponsors section after adding the paid sponsor Yuzuapi (柚子API), captured at `deviceScaleFactor: 2` with puppeteer-core and Chrome (`waitUntil: domcontentloaded`).

- README-only change: the website is not modified in this PR.
- README shots render the sponsors section (`<a id="sponsors">` through the next section) with GitHub-like markdown CSS, viewport 1100 px wide. Light and dark use `prefers-color-scheme`, which also selects the `<picture>` logo variant: the candidate loads `yuzuapi-logo-light.svg` in light mode and `yuzuapi-logo-dark.svg` in dark mode.
- Base = `origin/dev` / `origin/main` before the change; candidate = this PR branch. The README sponsor sections are identical on `dev` and `main`, and the screenshots captured from both branches are pixel-identical, so this single set applies to both PRs.
- Logo: the sponsor-supplied lockup that includes 「做最稳定的 API 中转站」 (`yuzu-sponsor-light.svg` / `yuzu-sponsor-dark.svg`), stored as `docs/assets/sponsors/yuzuapi-logo-{light,dark}.svg` (line endings normalized to LF).

## Update: PackyCode removed, Yuzuapi moved to second (2026-12-12)

- Owner follow-up: remove PackyCode from the README sponsor sections and put Yuzuapi second in the paid sponsors table. The paid order is now OpenLux, Yuzuapi, Infistar; the Devin featured block above is unchanged.
- `docs/assets/sponsors/packycode-logo.png` was deleted because, after the README rows were removed, nothing else in the repository referenced it.
- Each sponsor occupies its own `<tr>` (logo cell + text cell; the EN/JA Infistar entry is a full-width banner row), so the order is simply the row order. The separate Devin table above the paid table is untouched.
- `README_JA.md` never listed PackyCode and already had OpenLux, Yuzuapi, so it is unchanged by this update.
- Screenshots below were recaptured with the same method (2×, `domcontentloaded`, GitHub-like markdown CSS, 1100 px viewport, light and dark). Base is still `origin/dev` / `origin/main` before any Yuzuapi change.

| File | Role |
| --- | --- |
| `readme-en-base-dark-sponsors.png` | README sponsors section |
| `readme-en-base-light-sponsors.png` | README sponsors section |
| `readme-en-candidate-dark-sponsors.png` | README sponsors section |
| `readme-en-candidate-dark-yuzuapi-row.png` | README sponsors section |
| `readme-en-candidate-light-sponsors.png` | README sponsors section |
| `readme-en-candidate-light-yuzuapi-row.png` | README sponsors section |
| `readme-ja-base-dark-sponsors.png` | README sponsors section |
| `readme-ja-base-light-sponsors.png` | README sponsors section |
| `readme-ja-candidate-dark-sponsors.png` | README sponsors section |
| `readme-ja-candidate-dark-yuzuapi-row.png` | README sponsors section |
| `readme-ja-candidate-light-sponsors.png` | README sponsors section |
| `readme-ja-candidate-light-yuzuapi-row.png` | README sponsors section |
| `readme-zh-base-dark-sponsors.png` | README sponsors section |
| `readme-zh-base-light-sponsors.png` | README sponsors section |
| `readme-zh-candidate-dark-sponsors.png` | README sponsors section |
| `readme-zh-candidate-dark-yuzuapi-row.png` | README sponsors section |
| `readme-zh-candidate-light-sponsors.png` | README sponsors section |
| `readme-zh-candidate-light-yuzuapi-row.png` | README sponsors section |

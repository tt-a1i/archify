# Contributor card example

[`pr-394.json`](pr-394.json) preserves the original v1 metadata and PNG digest for PR #394. The v1 image is retired. The CLI fetches live PR data and uses the current website contributor index, so a v2 preview will have a different digest.

From the repository root, follow the [preview prerequisites](../README.md#generate-a-preview) and run:

```sh
node tools/contributor-cards/cli.mjs --pr 394 --out /tmp/archify-card
```

Open `/tmp/archify-card/pr-394.png` to inspect the 2400 × 1260 card. The preview leaves GitHub and this directory unchanged.

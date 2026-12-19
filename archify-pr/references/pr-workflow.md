# PR workflow

Read the guide shipped with the core that will run the commands. Locate it
from the same working directory and environment as the requested operation.

```sh
node <archify-pr-root>/bin/archify-pr.mjs --review-guide
```

Open the printed absolute path to `references/pr-review.md`. Follow that
guide for the pinned range, route choice, manifest, change marks, story,
publication, diagnostics and wrap-up. Resolve schemas and examples from
that core Skill root. In every command replace `node bin/archify.mjs` with
`node <archify-pr-root>/bin/archify-pr.mjs`. Keep the arguments and working
directory unchanged.

- For an explanation, stop at the local pack. Follow the
  [authorization rules](../SKILL.md#interaction-modes) before remote reads or writes.
- If the wrapper reports `archify-pr/core-skill-missing` or
  `archify-pr/review-guide-missing`, stop and report the diagnostic.
  Check whether `ARCHIFY_BIN` points at the intended core's `bin/archify.mjs`.
  Never install or update a Skill without an explicit request.

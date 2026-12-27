import { parseArgs } from 'node:util';
import { runGit, FULL_SHA_RE } from '../../renderers/shared/repository-evidence.mjs';
import { assessPinnedChanges } from '../../pr/preflight.mjs';

const usage = 'archify changes --base <sha> --head <sha> [--first-parent] [--json]';

export function commandChanges(args) {
  try {
    const { values } = parseArgs({ args, options: {
      base: { type: 'string' }, head: { type: 'string' }, 'first-parent': { type: 'boolean' },
      json: { type: 'boolean' }, help: { type: 'boolean', short: 'h' },
    } });
    if (values.help) { console.log(usage); return 0; }
    const repoRoot = process.cwd();
    function resolve(pin) {
      if (!/^[a-f\d]{4,40}$/i.test(pin || '')) throw new Error(usage);
      const result = runGit(repoRoot, ['rev-parse', '--verify', '--end-of-options', pin + '^{commit}']);
      const sha = result.stdout.trim();
      if (result.status || !FULL_SHA_RE.test(sha) || !sha.startsWith(pin.toLowerCase())) throw new Error('Commit unavailable or ambiguous');
      return sha;
    }
    const firstParent = Boolean(values['first-parent']);
    const receipt = assessPinnedChanges({ repoRoot, baseSha: resolve(values.base), headSha: resolve(values.head), firstParent });
    const { checksTouched, materiality, blindSpots } = receipt;
    if (values.json) console.log(JSON.stringify({ command: 'changes', firstParent, ...receipt }));
    else {
      console.log(materiality.tier, checksTouched.gate, receipt.overallVerdict);
      for (const { level, location, summary } of checksTouched.items) console.log(level, JSON.stringify(location.path), location.line, summary);
      console.log(blindSpots.length + ' blind spots. Static checks only.');
    }
    return 0;
  } catch (error) {
    if (args.includes('--json')) console.log(JSON.stringify({ command: 'changes', ok: false, error: error.message }));
    else console.error(error.message);
    return 1;
  }
}

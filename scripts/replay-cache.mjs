import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function digest(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

// Hash the installed package contents, including uncommitted renderer changes.
// The scorer and execution context namespace the (package, input) pair.
export function baselineCache(root, evidence, directory = process.env.ARCHIFY_REPLAY_CACHE) {
  const folder = path.join(root, 'archify');
  const files = fs.readdirSync(folder, { recursive: true, withFileTypes: true })
    .filter(file => file.isFile() || file.isSymbolicLink())
    .map(file => path.relative(folder, path.join(file.parentPath, file.name))).sort();
  const packageSha = digest(JSON.stringify(files.map(name => {
    const file = path.join(folder, name);
    return [name, fs.lstatSync(file).isSymbolicLink() ? fs.readlinkSync(file) : digest(fs.readFileSync(file))];
  })));
  const budgets = Object.entries(process.env).filter(([name]) => name.startsWith('ARCHIFY_CHECK_')).sort();
  const scope = digest(JSON.stringify([process.version, process.platform, process.arch, evidence, budgets,
    digest(fs.readFileSync(new URL('./replay-corpus.mjs', import.meta.url)))]));
  const dir = path.join(directory || path.join(process.env.XDG_CACHE_HOME || path.join(os.homedir(), '.cache'),
    'archify', 'replay'), scope, packageSha);
  return async (input, run) => {
    // Explainers can depend on mutable sibling assets.
    if (input.type === 'explainer') return run();
    const file = path.join(dir, digest(fs.readFileSync(input.path)) + '.json');
    try {
      const { checksum, result } = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (result && checksum === digest(JSON.stringify(result))) return { ...result, cached: true };
    } catch { /* Cold, corrupt or unavailable cache. */ }
    const result = await run();
    if (!result.error) {
      const temp = file + '.' + randomUUID();
      try {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
        fs.writeFileSync(temp, JSON.stringify({ checksum: digest(JSON.stringify(result)), result }), { mode: 0o600 });
        fs.renameSync(temp, file);
      } catch { fs.rmSync(temp, { force: true }); }
    }
    return result;
  };
}

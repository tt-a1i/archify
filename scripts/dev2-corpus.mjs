// Freeze only submitted inputs. Some authors submitted session patches rather
// than native diagrams. Keep them in the split even when render cannot run.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

export function freezeDev2(rounds, destination) {
  const rows = [];
  for (const round of ['round04', 'round05']) {
    const runs = path.join(rounds, '2026-12-15-' + round, 'batches', round, 'runs');
    for (const task of fs.readdirSync(runs).sort()) {
      if (!/^[a-z0-9]+-/.test(task)) continue;
      for (const arm of ['comb', 'main']) {
        const root = path.join(runs, task, arm, 'attempts');
        const attempts = fs.readdirSync(root).filter(name => /^\d+$/.test(name)
          && fs.existsSync(path.join(root, name, 'input.json'))).sort((a, b) => Number(a) - Number(b));
        if (!attempts.length) throw new Error('No submitted inputs in ' + root);
        for (const attempt of new Set([attempts[0], attempts.at(-1)])) {
          const source = path.join(root, attempt, 'input.json');
          const file = path.join(destination, round, task.split('-')[0], [task, arm, attempt].join('-') + '.json');
          fs.mkdirSync(path.dirname(file), { recursive: true });
          const bytes = fs.readFileSync(source);
          if (!fs.existsSync(file)) fs.writeFileSync(file, bytes, { flag: 'wx' });
          else if (!fs.readFileSync(file).equals(bytes)) throw new Error('Frozen input changed: ' + file);
          rows.push({ round, task, arm, attempt, first: attempt === attempts[0], final: attempt === attempts.at(-1), file });
        }
      }
    }
  }
  return rows;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const home = process.env.ARCHIFY_TUNING_HOME || path.join(os.homedir(), '.local/share/archify-tuning');
  const rows = freezeDev2(path.join(home, 'rounds'), process.argv[2] || path.join(home, 'bench/DEV2'));
  console.log(JSON.stringify(rows, null, 2));
}

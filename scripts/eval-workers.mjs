import { availableParallelism } from 'node:os';

// Bound child processes, preserve corpus order and drain in-flight work before
// callers remove shared worktrees or temporary directories.
export async function mapCases(items, visit, defaultLimit = 6) {
  const jobs = Number(process.env.ARCHIFY_JOBS ?? Math.min(defaultLimit, availableParallelism()));
  if (!Number.isSafeInteger(jobs) || jobs < 1 || jobs > 32) throw new Error('ARCHIFY_JOBS must be 1–32');
  const results = [];
  const pending = items.entries();
  let failure;
  async function worker() {
    for (const [index, item] of pending) {
      if (failure) return;
      try { results[index] = await visit(item, index); }
      catch (error) { failure ??= error; return; }
    }
  }
  await Promise.all(Array.from({ length: Math.min(items.length, jobs) }, worker));
  if (failure) throw failure;
  return results;
}

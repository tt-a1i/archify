import * as runner from 'node:test';
import fs from 'node:fs';

const directories = new Set();
const cleanup = () => {
  for (const directory of directories) fs.rmSync(directory, { recursive: true, force: true });
};
if (runner.after) runner.after(cleanup);
else process.once('exit', cleanup);

// Preserve fixture paths until all assertions finish, including failed cases.
export function createScratchDirectory(prefix) {
  const directory = fs.mkdtempSync(prefix);
  directories.add(directory);
  return directory;
}

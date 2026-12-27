// Minimal node:url shim for browser execution.
export function fileURLToPath(url) {
  const s = String(url ?? '');
  return s.startsWith('file://') ? decodeURIComponent(s.slice(7)) : s;
}

export function pathToFileURL(p) {
  return new URL(`file://${String(p ?? '')}`);
}

export default { fileURLToPath, pathToFileURL };

// Minimal POSIX path shim for browser execution.
export const sep = '/';

export function dirname(p) {
  const s = String(p ?? '');
  const idx = s.lastIndexOf('/');
  if (idx === -1) return '.';
  return idx === 0 ? '/' : s.slice(0, idx);
}

export function basename(p, ext = '') {
  const s = String(p ?? '').replace(/\/+$/, '');
  const idx = s.lastIndexOf('/');
  const base = idx === -1 ? s : s.slice(idx + 1);
  return ext && base.endsWith(ext) ? base.slice(0, -ext.length) : base;
}

export function extname(p) {
  const base = basename(p);
  const idx = base.lastIndexOf('.');
  return idx <= 0 ? '' : base.slice(idx);
}

export function isAbsolute(p) {
  return String(p ?? '').startsWith('/');
}

export function join(...parts) {
  return parts.filter(Boolean).join('/').replace(/\/+/g, '/') || '.';
}

export function resolve(...parts) {
  let out = '';
  for (const part of parts) {
    if (!part) continue;
    out = part.startsWith('/') ? part : `${out}/${part}`;
  }
  const segs = [];
  for (const seg of out.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') segs.pop();
    else segs.push(seg);
  }
  return `/${segs.join('/')}`;
}

export function relative(_from, to) {
  return resolve(to);
}

export default { sep, dirname, basename, extname, isAbsolute, join, resolve, relative };

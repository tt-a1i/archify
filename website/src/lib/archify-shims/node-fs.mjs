// Browser shim for node:fs — serves only the bundled EN and zh-CN locale catalogs.
import enCatalog from '../../../../archify/locales/en.json';
import zhCnCatalog from '../../../../archify/locales/zh-CN.json';

const BROWSER_MANIFEST = Object.freeze({
  catalogs: [
    { locale: 'en', file: 'en.json' },
    { locale: 'zh-CN', file: 'zh-CN.json' },
  ],
});

const FILES = new Map([
  ['manifest.json', JSON.stringify(BROWSER_MANIFEST)],
  ['en.json', JSON.stringify(enCatalog)],
  ['zh-CN.json', JSON.stringify(zhCnCatalog)],
]);

function fileName(target) {
  const raw = String(target ?? '');
  const idx = raw.lastIndexOf('/');
  return idx === -1 ? raw : raw.slice(idx + 1);
}

export function readFileSync(target) {
  const name = fileName(target);
  if (FILES.has(name)) return FILES.get(name);
  throw new Error(`Browser fs shim cannot read ${rawLabel(target)}`);
}

function rawLabel(target) {
  return String(target ?? '').slice(0, 120);
}

export function existsSync() { return false; }
export function writeFileSync() { throw new Error('writeFileSync is unavailable in the browser.'); }
export function writeSync() { return 0; }

export default { readFileSync, existsSync, writeFileSync, writeSync };

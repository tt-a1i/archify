import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

import { createI18n } from './i18n-core.mjs';
export { DEFAULT_LOCALE, escapeHtml } from './i18n-core.mjs';
const LOCALES_DIR = new URL('../../locales/', import.meta.url);
function readLocaleData(file) {
  try {
    return JSON.parse(fs.readFileSync(fileURLToPath(new URL(file, LOCALES_DIR)), 'utf8'));
  } catch (error) {
    throw new Error(`Archify locale data ${JSON.stringify(file)} could not be loaded: ${error.message}`);
  }
}

const i18n = createI18n({ readLocaleData });
export const {
  SUPPORTED_LOCALES,
  validateTranslations,
  bundledLocaleFor,
  resolveCatalog,
  registerLocale,
  localeDiagnostics,
  resolveLocale,
  formatMessage,
  translateMessage,
  translateCount,
  viewerCatalog,
  localizeTemplate,
  catalogKeys,
} = i18n;

export function createDocumentI18n(meta = {}) {
  return i18n.createDocumentI18n(meta, { useRegisteredLocale: true });
}

import { createI18n } from './i18n-core.mjs';
import { localeData } from './generated-browser-locales.mjs';

export const { createDocumentI18n } = createI18n({
  readLocaleData: file => localeData[file],
});

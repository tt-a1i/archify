import * as core from './change-marks-core.mjs';
import { translateMessage } from './i18n.mjs';
export * from './change-marks-core.mjs';

export function changeLegendEntries(review, config, locale) {
  return core.changeLegendEntries(review, config, locale, { translateMessage });
}

import * as core from './legend-core.mjs';
import { translateMessage } from './i18n.mjs';
export * from './legend-core.mjs';

export function renderLegend(options) {
  return core.renderLegend({ ...options, i18n: { translateMessage } });
}

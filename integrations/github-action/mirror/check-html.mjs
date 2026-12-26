import { isExplainerHtml } from '../../shared/diagram-markup.mjs';
import { checkNativeOutputHtml } from './native-output-check.mjs';

export function checkRenderOutputHtml(html, options) {
  if (isExplainerHtml(html)) throw new Error('Explainer HTML is unsupported by archify-action.');
  return checkNativeOutputHtml(html, options);
}

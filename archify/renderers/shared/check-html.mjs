import { checkExplainerHtml } from '../../explainer/check.mjs';
import { findExplainerMarkup } from '../../shared/diagram-markup.mjs';
import { checkNativeOutputHtml } from './native-output-check.mjs';

export function checkRenderOutputHtml(html, options = {}) {
  const markup = findExplainerMarkup(html);
  if (markup) {
    const { file = '<memory>', artifact } = options;
    return checkExplainerHtml(html, { file, artifact, markup });
  }
  return checkNativeOutputHtml(html, options);
}

import { checkExplainerHtml } from '../../explainer/check.mjs';
import { findExplainerMarkup } from '../../shared/diagram-markup.mjs';
import { parse } from '../../shared/vendor/html-parser.mjs';
import { checkCanvasOutputHtml } from '../canvas/check-canvas.mjs';
import { checkNativeOutputHtml } from './native-output-check.mjs';

export function isCanvasOutputHtml(html) {
  if (typeof html !== 'string' || !html.includes('data-diagram-type')) return false;
  const doc = parse(html);
  const stack = [doc];
  while (stack.length) {
    const node = stack.pop();
    if (node.tagName === 'svg') {
      const attr = node.attrs?.find((entry) => entry.name === 'data-diagram-type');
      if (attr?.value === 'canvas') return true;
    }
    if (node.childNodes) {
      for (let i = node.childNodes.length - 1; i >= 0; i -= 1) stack.push(node.childNodes[i]);
    }
  }
  return false;
}

export function checkRenderOutputHtml(html, options = {}) {
  const markup = findExplainerMarkup(html);
  if (markup) {
    const { file = '<memory>', artifact } = options;
    return checkExplainerHtml(html, { file, artifact, markup });
  }
  if (isCanvasOutputHtml(html)) {
    const { file = '<memory>', artifact } = options;
    return checkCanvasOutputHtml(html, { file, artifact });
  }
  return checkNativeOutputHtml(html, options);
}

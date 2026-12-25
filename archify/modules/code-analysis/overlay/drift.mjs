import { clientAsset, scriptSafeJson } from './client-assets.mjs';
import { analysisLocale, createTranslator, messagesFor } from './i18n.mjs';
import { fail } from '../core/index.mjs';
import { driftTask } from '../lib/drift-verification.mjs';

export function renderDriftOverlay(html, result, reportSha256) {
  const end = html.lastIndexOf('</body>');
  if (end < 0 || !html.includes('data-node-id=') || !html.includes('class="toolbar"')) {
    fail('drift/diagram-invalid', 'The delivered Architecture HTML did not contain a diagram and toolbar.');
  }
  const locale = analysisLocale(result.locale);
  const edges = result.edges.map(edge => edge.state === 'new-undeclared'
    ? { ...edge, task: driftTask(reportSha256, edge) } : edge);
  return html.slice(0, end) + '\n<script type="application/json" id="architecture-drift-data">' +
    scriptSafeJson({ ...result, locale, edges }) + '</script>\n<script type="application/json" id="architecture-drift-messages">' +
    scriptSafeJson(messagesFor(locale)) + '</script>\n<style>' + clientAsset('drift.css') + '</style>\n<script>' +
    `window.__archifyMakeAnalysisTranslator = window.__archifyMakeAnalysisTranslator || ${createTranslator.toString()};\n` +
    clientAsset('drift.js') + '</script>\n' + html.slice(end);
}

import { taskCasePages } from './task-cases.mjs';
import { sourceCasePages } from './source-cases.mjs';

export const canonicalOrigin = 'https://archify.si';
export const sitePages = ['index', 'guide', 'start', 'gallery', 'cases', 'community', 'agent-diagrams', 'compare', 'benchmark', 'mermaid-alternative', 'mermaid-editor', 'mcp', 'drawio-alternative', 'excalidraw-alternative', 'diagram-design-alternative', 'd2-alternative', 'plantuml-alternative', 'c4-diagram-alternative', 'ai-flowchart-generator', 'ai-er-diagram-generator', 'eraser-alternative', 'lucidchart-alternative', 'ai-uml-diagram-generator', 'codebase-architecture-diagram', 'cursor-diagrams', 'architecture-diagram-examples', 'ai-sequence-diagram', 'claude-code-codex-diagrams', 'offline-edit-excalidraw-pptx', 'pr-diff-ci-drift', 'local-offline-private-codebase', 'cases/mco-runtime', 'cases/git-architecture-review', ...taskCasePages, ...sourceCasePages];
export function canonicalPath(page, lang = 'en') {
  return page === 'index' ? (lang === 'zh' ? '/zh' : '/') : `${lang === 'zh' ? '/zh/' : '/'}${page}`;
}
export function canonicalUrl(page, lang = 'en') {
  return new URL(canonicalPath(page, lang), canonicalOrigin).href;
}
// Paths are relative to the site's root <base>, so exported files also work on file://.
export function localPagePath(page, lang = 'en', cloudflare = false) {
  if (page === 'index') return lang === 'zh' ? 'zh' + (cloudflare ? '' : '.html') : './';
  return `${lang === 'zh' ? 'zh/' : ''}${page}${cloudflare ? '' : '.html'}`;
}

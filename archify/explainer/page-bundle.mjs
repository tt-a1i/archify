import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { gzipSync, gunzipSync } from 'node:zlib';

// The native Viewer HTML is needed only when a reader opens "Explore", so the page stores it
// gzip-compressed and the reader inflates it on demand. Keys keep their order, so the prepared
// bundle digest is computed and verified over the same unpacked JSON.
const swap = (bundle, from, to, convert) => {
  const diagrams = bundle?.preparedDiagrams?.diagrams;
  if (!diagrams || typeof diagrams !== 'object' || Array.isArray(diagrams)) return bundle;
  return { ...bundle, preparedDiagrams: { ...bundle.preparedDiagrams, diagrams: Object.fromEntries(Object.entries(diagrams).map(([id, child]) =>
    [id, child && typeof child[from] === 'string' ? Object.fromEntries(Object.entries(child).map(([key, value]) => key === from ? [to, convert(value)] : [key, value])) : child])) } };
};

// Every citation of a repository file is its own dependency entry with the whole file frozen in
// `contentBase64`, so a file cited ten times would be embedded ten times. The page instead holds
// each repeated content once in `dependencyContents`, keyed by the entry's declared SHA-256, and
// the entry names it in place with `contentRef`. Unpacking restores the exact entries (same keys,
// same order), so the digest and every per-entry byte check still run over the prepared form.
const CONTENTS = 'dependencyContents';
const replaceKey = (entry, from, to, value) => Object.fromEntries(Object.entries(entry).map(([key, current]) => key === from ? [to, value] : [key, current]));

const packDependencies = bundle => {
  if (!Array.isArray(bundle?.dependencies)) return bundle;
  const packable = entry => entry && typeof entry.contentBase64 === 'string' && typeof entry.sha256 === 'string' && !('contentRef' in entry);
  // Only content cited more than once moves; a page without repeats keeps today's exact bytes.
  const key = entry => `${entry.sha256}:${entry.contentBase64}`, uses = new Map();
  for (const entry of bundle.dependencies) if (packable(entry)) uses.set(key(entry), (uses.get(key(entry)) || 0) + 1);
  const contents = {};
  const dependencies = bundle.dependencies.map(entry => {
    if (!packable(entry) || uses.get(key(entry)) < 2) return entry;
    // Never merge two different strings under one identity: a corrupt entry keeps its own bytes
    // inline, so the checker still sees and reports exactly what was written.
    if (Object.hasOwn(contents, entry.sha256) && contents[entry.sha256] !== entry.contentBase64) return entry;
    contents[entry.sha256] = entry.contentBase64;
    return replaceKey(entry, 'contentBase64', 'contentRef', entry.sha256);
  });
  return Object.keys(contents).length ? { ...bundle, dependencies, [CONTENTS]: contents } : bundle;
};

const unpackDependencies = bundle => {
  if (!bundle || typeof bundle !== 'object' || !(CONTENTS in bundle)) return bundle;
  const { [CONTENTS]: stored, ...rest } = bundle;
  const contents = stored && typeof stored === 'object' && !Array.isArray(stored) ? stored : {};
  if (!Array.isArray(rest.dependencies)) return rest;
  // A missing or unknown reference restores no bytes; the dependency check then reports it.
  return { ...rest, dependencies: rest.dependencies.map(entry => entry && typeof entry === 'object' && typeof entry.contentRef === 'string'
    ? replaceKey(entry, 'contentRef', 'contentBase64', Object.hasOwn(contents, entry.contentRef) && typeof contents[entry.contentRef] === 'string' ? contents[entry.contentRef] : undefined)
    : entry) };
};

export const EXPLAINER_EXPORT_OMIT = Object.freeze({
  tags: Object.freeze(['dialog']),
  ids: Object.freeze(['toast']),
  classes: Object.freeze([
    'skip-link', 'tools', 'ask-button', 'ask-floating', 'walk-bar',
    'walk-start', 'interactive', 'diagram-fit-status', 'source-card',
  ]),
  attrs: Object.freeze([
    'data-archify-update-notice', 'data-archify-update-notice-style',
  ]),
});

export const EXPLAINER_EXPORT_OMIT_SELECTOR = [
  ...EXPLAINER_EXPORT_OMIT.tags,
  ...EXPLAINER_EXPORT_OMIT.ids.map(id => `#${id}`),
  ...EXPLAINER_EXPORT_OMIT.classes.map(cls => `.${cls}`),
  ...EXPLAINER_EXPORT_OMIT.attrs.map(attr => `[${attr}]`),
].join(',');

export const EXPLAINER_SHADOW_EXPORT_CAPABILITY = 'shadow-dom-v1';
export const EXPLAINER_EXPORT_MAX_USE_DEPTH = 16;
export const EXPLAINER_EXPORT_MAX_USE_EXPANSIONS = 1000;
export const EXPLAINER_EXPORT_MAX_USE_ELEMENTS = 50_000;
export const EXPLAINER_EXPORT_MAX_USE_BYTES = 16 * 1024 * 1024;
export const EXPLAINER_EXPORT_MAX_STYLE_BYTES = 64 * 1024 * 1024;

export const EXPLAINER_READER_WORDS = Object.freeze({
  en: Object.freeze({
    answer: 'Answer',
    feedback: Object.freeze({
      trigger: 'Feedback', issue: 'Open an issue', issueHint: 'Bug report or suggestion',
      email: 'Send email', copyEmail: 'Copy email address', starPrompt: 'If Archify helped you',
      star: 'Star', starLabel: 'Star Archify on GitHub', starTitle: 'Support Archify on GitHub',
      starBody: 'Every star helps us keep building and sharing it openly.',
    }),
    answerMark: 'A', scope: 'Applies to', sources: 'Sources', print: 'Print / PDF', image: 'Long image',
    imageHints: Object.freeze(['Sharpest', 'Smallest', 'Opens anywhere']),
    export: 'Export', style: 'Style',
    styles: Object.freeze({ clean: 'Clean', editorial: 'Editorial', product: 'Product', swiss: 'Swiss' }),
    auto: 'System', light: 'Light', dark: 'Dark', typical: 'Typical value',
    explore: 'Open interactive view',
    exploreTitle: 'Zoom, find nodes, trace paths, upstream and downstream, export images or motion',
    close: 'Close', loading: 'Opening diagram…', graph: 'Diagram structure',
    changes: 'Structure changes', added: 'Added', removed: 'Removed', modified: 'Modified',
    copy: 'Copy', copied: 'Copied', walk: 'Step through', walkMessages: 'Play messages',
    walkFlow: 'Walk the flow', prev: 'Back', next: 'Next', end: 'Done',
    ask: 'Ask', askQuote: 'Ask about this',
    askPlaceholder: 'What is unclear, or what should this part cover?',
    askCopy: 'Copy question', askCopied: 'Copied. Paste it to your agent.', askCancel: 'Cancel',
    askChips: Object.freeze(['I do not follow this part', 'Go deeper', 'Give an example', 'What is this based on?']),
    askPage: 'Page', askFile: 'File', askWhere: 'Where', askQuoteLabel: 'Quote', askQuestion: 'Question',
    askNote: 'Copies the page, the panel and its ID, so your agent can revise just this part.',
    askPatch: 'Revise only this panel with Archify panel replacement (patch explainer), keeping its ID.',
    tagline: 'Turn anything you want to understand, plan, or share into an interactive visual.',
  }),
  zh: Object.freeze({
    answer: '结论',
    feedback: Object.freeze({
      trigger: '反馈', issue: '提交 Issue', issueHint: '反馈问题或功能建议',
      email: '发邮件反馈', copyEmail: '复制邮箱地址', starPrompt: '如果 Archify 帮到了你',
      star: '点个 Star', starLabel: '在 GitHub 给 Archify 点 Star', starTitle: '在 GitHub 支持 Archify',
      starBody: '你的每一颗 Star，都是我们持续开源打磨的最大动力。',
    }),
    answerMark: '答', scope: '适用于', sources: '来源', print: '打印 / PDF', image: '长图',
    imageHints: Object.freeze(['最清晰', '体积最小', '兼容最好']),
    export: '导出', style: '样式',
    styles: Object.freeze({ clean: '简洁', editorial: '杂志', product: '产品', swiss: '网格' }),
    auto: '系统', light: '浅色', dark: '深色', typical: '典型值',
    explore: '打开交互图',
    exploreTitle: '缩放、搜索节点、追踪路径和上下游，导出图片或动画',
    close: '关闭', loading: '正在打开交互图…', graph: '图的结构',
    changes: '结构改动', added: '新增', removed: '删除', modified: '修改',
    copy: '复制', copied: '已复制', walk: '逐步看', walkMessages: '逐条看消息',
    walkFlow: '沿流程看', prev: '上一步', next: '下一步', end: '结束',
    ask: '追问', askQuote: '追问这段',
    askPlaceholder: '哪里没看懂，或者希望这块补充什么？',
    askCopy: '复制追问', askCopied: '已复制，粘贴给 agent 即可', askCancel: '取消',
    askChips: Object.freeze(['没看懂这块', '展开讲讲', '举个例子', '依据是什么？']),
    askPage: '页面', askFile: '文件', askWhere: '位置', askQuoteLabel: '引用', askQuestion: '问题',
    askNote: '会一并复制页面、面板位置和 ID，agent 可以只改这一块。',
    askPatch: '请用 Archify 的面板替换（patch explainer）只更新这个面板，保留它的 ID。',
    tagline: '把你想理解、规划或分享的事，变成可以互动的可视化作品。',
  }),
});

const rawReaderJs = fs.readFileSync(new URL('./reader.js', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
const escapeScriptJson = value => JSON.stringify(value).replace(
  /[<>&\u2028\u2029]/g,
  character => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`,
);
export const EXPLAINER_PACKAGED_READER_JS = `const ARCHIFY_EXPORT_CONTRACT=${escapeScriptJson({
  omitSelector: EXPLAINER_EXPORT_OMIT_SELECTOR,
  capability: EXPLAINER_SHADOW_EXPORT_CAPABILITY,
  maxUseDepth: EXPLAINER_EXPORT_MAX_USE_DEPTH,
  maxUseExpansions: EXPLAINER_EXPORT_MAX_USE_EXPANSIONS,
  maxUseElements: EXPLAINER_EXPORT_MAX_USE_ELEMENTS,
  maxUseBytes: EXPLAINER_EXPORT_MAX_USE_BYTES,
  maxStyleBytes: EXPLAINER_EXPORT_MAX_STYLE_BYTES,
})};\n${rawReaderJs}`;
export const EXPLAINER_PACKAGED_READER_SHA256 = createHash('sha256').update(EXPLAINER_PACKAGED_READER_JS).digest('hex');

export const packPageBundle = bundle => packDependencies(swap(bundle, 'html', 'htmlGzip', html => gzipSync(html, { level: 6 }).toString('base64')));

/** Accepts packed and older unpacked pages alike. */
export const unpackPageBundle = bundle => unpackDependencies(swap(bundle, 'htmlGzip', 'html', data => gunzipSync(Buffer.from(data, 'base64')).toString('utf8')));

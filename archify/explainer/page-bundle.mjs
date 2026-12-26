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
    'data-archify-update-notice', 'data-archify-update-notice-style', 'data-follow-up-ui',
  ]),
});

export const EXPLAINER_EXPORT_OMIT_SELECTOR = [
  ...EXPLAINER_EXPORT_OMIT.tags,
  ...EXPLAINER_EXPORT_OMIT.ids.map(id => `#${id}`),
  ...EXPLAINER_EXPORT_OMIT.classes.map(cls => `.${cls}`),
  ...EXPLAINER_EXPORT_OMIT.attrs.map(attr => `[${attr}]`),
].join(',');

const ZH_TW_TAGS = new Set(['zh-tw', 'zh-hant', 'zh-hk', 'zh-mo']);
export function explainerLocaleKey(value) {
  if (typeof value !== 'string') return 'en';
  const normalized = value.trim().toLowerCase();
  if (ZH_TW_TAGS.has(normalized) || normalized.startsWith('zh-hant-')) return 'zh-TW';
  if (normalized.startsWith('zh')) return 'zh';
  return 'en';
}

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
    messages: Object.freeze({
      diagramScroll: 'Scroll the diagram sideways, or focus it and use the arrow keys. Open the interactive view for the full diagram.',
      diagramTooSmall: 'This diagram cannot fit this page width with readable text. Open the interactive view to inspect it.',
      diagramTargetUnavailable: 'Diagram target unavailable.',
      diagramOpenFailed: 'This diagram could not be opened.',
      locationChanged: 'Original text location changed',
      temporaryStorage: 'This page only. Lost on reload or close.',
      noFollowUps: 'No saved follow-ups.',
      followUpConflict: 'Changed in another tab.',
      followUpDeleted: 'Follow-up deleted.',
      followUpDeleteFailed: 'Could not delete.',
      emptyQuestion: 'Enter a question.',
      followUpSaved: 'Follow-up saved.',
      draftConflict: 'Changed in another tab. Draft kept.',
      draftSaveFailed: 'Could not save. Draft kept.',
      snippetCopyFailed: 'Copy failed. Select the code and copy it manually.',
      sourceDetails: 'Source details',
      readParagraph: 'Read this paragraph',
      sourcePinned: 'Pinned at',
      openSource: 'Open source',
      exportSubstituted: 'This browser cannot save {0}; saved as PNG.',
      exportFailed: 'This browser cannot export the page as an image. Use Print / PDF instead.',
      panelTitle: 'Panel {0} · {1}',
      followUpCopiedOne: 'Copied {0} follow-up.',
      followUpsCopied: 'Copied {0} follow-ups.',
      patchPanels: 'Use Archify panel replacement (patch explainer), keeping numbered panel IDs.',
    }),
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
    messages: Object.freeze({
      diagramScroll: '左右滑动查看图表；也可聚焦图框后按方向键。打开交互图可查看全图。',
      diagramTooSmall: '此图在当前页宽下放不下且文字会太小，请打开交互图查看。',
      diagramTargetUnavailable: '图中目标不可用。',
      diagramOpenFailed: '无法打开此交互图。',
      locationChanged: '原文位置已变化',
      temporaryStorage: '仅暂存在本页，刷新或关闭会丢失。',
      noFollowUps: '还没有保存的追问。',
      followUpConflict: '追问已在其他标签页更改。',
      followUpDeleted: '已删除追问。',
      followUpDeleteFailed: '无法删除。',
      emptyQuestion: '请输入问题。',
      followUpSaved: '已保存追问。',
      draftConflict: '这条追问已在其他标签页更改，已保留草稿。',
      draftSaveFailed: '无法保存，已保留输入。',
      snippetCopyFailed: '复制失败，请选中代码后手动复制。',
      sourceDetails: '来源详情',
      readParagraph: '阅读这段',
      sourcePinned: '固定在',
      openSource: '打开原文',
      exportSubstituted: '当前浏览器不支持导出 {0}，已改存为 PNG。',
      exportFailed: '当前浏览器无法导出长图，请用{0}。',
      panelTitle: '面板 {0} · {1}',
      followUpCopiedOne: '已复制 {0} 条追问。',
      followUpsCopied: '已复制 {0} 条追问。',
      patchPanels: '需要修改编号面板时，请用 Archify 的面板替换（patch explainer），保留这些面板的 ID。',
    }),
    tagline: '把你想理解、规划或分享的事，变成可以互动的可视化作品。',
  }),
  'zh-TW': Object.freeze({
    answer: '結論',
    feedback: Object.freeze({
      trigger: '回饋', issue: '提交 Issue', issueHint: '回報問題或功能建議',
      email: '寄信回饋', copyEmail: '複製信箱地址', starPrompt: '如果 Archify 幫到了你',
      star: '按個 Star', starLabel: '在 GitHub 給 Archify 按 Star', starTitle: '在 GitHub 支持 Archify',
      starBody: '你的每一顆 Star，都是我們持續開源打磨的最大動力。',
    }),
    answerMark: '答', scope: '適用於', sources: '來源', print: '列印 / PDF', image: '長圖',
    imageHints: Object.freeze(['最清晰', '體積最小', '相容最好']),
    export: '匯出', style: '樣式',
    styles: Object.freeze({ clean: '簡潔', editorial: '雜誌', product: '產品', swiss: '網格' }),
    auto: '系統', light: '淺色', dark: '深色', typical: '典型值',
    explore: '開啟互動圖',
    exploreTitle: '縮放、搜尋節點、追蹤路徑和上下游，匯出圖片或動畫',
    close: '關閉', loading: '正在開啟互動圖…', graph: '圖的結構',
    changes: '結構變更', added: '新增', removed: '刪除', modified: '修改',
    copy: '複製', copied: '已複製', walk: '逐步看', walkMessages: '逐條看訊息',
    walkFlow: '沿流程看', prev: '上一步', next: '下一步', end: '結束',
    ask: '追問', askQuote: '追問這段',
    askPlaceholder: '哪裡沒看懂，或者希望這塊補充什麼？',
    askCopy: '複製追問', askCopied: '已複製，貼給 agent 即可', askCancel: '取消',
    askChips: Object.freeze(['沒看懂這塊', '展開講講', '舉個例子', '依據是什麼？']),
    askPage: '頁面', askFile: '檔案', askWhere: '位置', askQuoteLabel: '引用', askQuestion: '問題',
    askNote: '會一併複製頁面、面板位置和 ID，agent 可以只改這一塊。',
    askPatch: '請用 Archify 的面板替換（patch explainer）只更新這個面板，保留它的 ID。',
    messages: Object.freeze({
      diagramScroll: '左右滑動檢視圖表；也可聚焦圖框後按方向鍵。開啟互動圖可檢視全圖。',
      diagramTooSmall: '此圖在目前頁寬下放不下且文字會太小，請開啟互動圖檢視。',
      diagramTargetUnavailable: '圖中目標無法使用。',
      diagramOpenFailed: '無法開啟此互動圖。',
      locationChanged: '原文位置已變化',
      temporaryStorage: '僅暫存在本頁，重新整理或關閉會遺失。',
      noFollowUps: '還沒有儲存的追問。',
      followUpConflict: '追問已在其他分頁變更。',
      followUpDeleted: '已刪除追問。',
      followUpDeleteFailed: '無法刪除。',
      emptyQuestion: '請輸入問題。',
      followUpSaved: '已儲存追問。',
      draftConflict: '這條追問已在其他分頁變更，已保留草稿。',
      draftSaveFailed: '無法儲存，已保留輸入。',
      snippetCopyFailed: '複製失敗，請選取程式碼後手動複製。',
      sourceDetails: '來源詳情',
      readParagraph: '閱讀這段',
      sourcePinned: '固定於',
      openSource: '開啟原文',
      exportSubstituted: '目前瀏覽器不支援匯出 {0}，已改存為 PNG。',
      exportFailed: '目前瀏覽器無法匯出長圖，請改用{0}。',
      panelTitle: '面板 {0} · {1}',
      followUpCopiedOne: '已複製 {0} 條追問。',
      followUpsCopied: '已複製 {0} 條追問。',
      patchPanels: '需要修改編號面板時，請用 Archify 的面板替換（patch explainer），保留這些面板的 ID。',
    }),
    tagline: '把你想理解、規劃或分享的事，變成可以互動的視覺化作品。',
  }),
});

const readerJs = fs.readFileSync(new URL('./reader.js', import.meta.url), 'utf8').replace(/\r\n?/g, '\n');
export const EXPLAINER_READER_CHUNK_NAMES = Object.freeze(['export', 'viewer', 'walks', 'follow-ups', 'sources']);
export const EXPLAINER_READER_CHUNKS = Object.freeze(
  Object.fromEntries(
    EXPLAINER_READER_CHUNK_NAMES.map(name => [
      name,
      fs.readFileSync(new URL(`./chunks/chunk-${name}.js`, import.meta.url), 'utf8').replace(/\r\n?/g, '\n'),
    ]),
  ),
);
const escapeScriptJson = value => JSON.stringify(value).replace(
  /[<>&\u2028\u2029]/g,
  character => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`,
);
const exportContractPrefix = () => `const ARCHIFY_EXPORT_CONTRACT=${escapeScriptJson({
  omitSelector: EXPLAINER_EXPORT_OMIT_SELECTOR,
})};`;
export const EXPLAINER_CORE_READER_JS = readerJs;
export function renderExplainerReaderScripts(chunkNames = EXPLAINER_READER_CHUNK_NAMES) {
  const selected = [...new Set(chunkNames)].filter(name => Object.hasOwn(EXPLAINER_READER_CHUNKS, name));
  const prefix = `${selected.includes('export') ? `${exportContractPrefix()}\n` : ''}const ARCHIFY_READER_CHUNKS=${escapeScriptJson(selected)};\n`;
  const coreTag = `<script id="explainer-reader">${prefix}${readerJs}</script>`;
  const chunkTags = selected.map(name => `<script data-explainer-chunk="${name}">${EXPLAINER_READER_CHUNKS[name]}</script>`);
  return coreTag + chunkTags.join('');
}
export const EXPLAINER_PACKAGED_READER_JS = `${exportContractPrefix()}\nconst ARCHIFY_READER_CHUNKS=${escapeScriptJson(EXPLAINER_READER_CHUNK_NAMES)};\n${readerJs}\n${EXPLAINER_READER_CHUNK_NAMES.map(name => EXPLAINER_READER_CHUNKS[name]).join('')}`;

export const packPageBundle = bundle => packDependencies(swap(bundle, 'html', 'htmlGzip', html => gzipSync(html, { level: 6 }).toString('base64')));

/** Accepts packed and older unpacked pages alike. */
export const unpackPageBundle = bundle => unpackDependencies(swap(bundle, 'htmlGzip', 'html', data => gunzipSync(Buffer.from(data, 'base64')).toString('utf8')));

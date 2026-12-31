import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { parse } from 'parse5';
import { pageMetadata } from '../src/data/site-metadata.mjs';
import { faqFacts } from '../src/data/faq-facts.mjs';
import { pageFaqs } from '../src/data/page-faqs.mjs';
import { sitePages } from '../src/data/site-urls.mjs';
import { taskCases } from '../src/data/task-cases.mjs';
import { sourceCases } from '../src/data/source-cases.mjs';

const nodeOf = (schema, type) => schema['@graph'].find(node => node['@type'] === type);
function textWithoutScripts(node) {
  if (!node || node.tagName === 'script' || node.tagName === 'style' || node.nodeName === '#comment') return '';
  if (node.nodeName === '#text') return node.value || '';
  return (node.childNodes || []).map(textWithoutScripts).join(' ');
}

test('every page graph binds the software entity, public source, and license without rating claims', () => {
  for (const page of sitePages) for (const lang of ['en', 'zh']) {
    const { schema } = pageMetadata(page, lang, '1.2.3');
    const serialized = JSON.stringify(schema);
    assert.deepEqual(JSON.parse(serialized), schema, `${page}/${lang}: JSON-LD must round-trip`);
    const app = nodeOf(schema, 'SoftwareApplication');
    assert.equal(app['@id'], 'https://archify.si/#software');
    assert.equal(app.url, 'https://archify.si/');
    assert.equal(app.applicationCategory, 'DeveloperApplication');
    assert.equal(app.operatingSystem, 'macOS, Linux, Windows');
    assert.equal(app.isAccessibleForFree, true);
    assert.deepEqual(app.offers, { '@type': 'Offer', price: '0', priceCurrency: 'USD' });
    assert.equal(app.license, 'https://www.apache.org/licenses/LICENSE-2.0');
    assert.equal(app.softwareVersion, '1.2.3');
    assert.deepEqual(app.sameAs, [
      'https://github.com/tt-a1i/archify',
      'https://skills.sh/tt-a1i/archify/archify',
      'https://www.youtube.com/watch?v=rzNSsEfVAq0',
    ]);
    const org = nodeOf(schema, 'Organization');
    assert.equal(org['@id'], 'https://archify.si/#organization');
    assert.equal(org.name, 'Archify');
    assert.equal(org.url, 'https://archify.si');
    assert.equal(org.sameAs, undefined);
    assert.equal(org.founder['@type'], 'Person');
    assert.deepEqual(org.founder.sameAs, ['https://github.com/tt-a1i', 'https://dev.to/tta1i', 'https://medium.com/@t20000622yy', 'https://x.com/t20000622yy']);
    assert.ok(!app.sameAs.includes(org.founder.url));
    assert.equal(app.author['@id'], org['@id']);
    assert.equal(app.publisher['@id'], org['@id']);
    assert.deepEqual(app.subjectOf.map(item => [item['@type'], item.url]), [
      ['NewsArticle', 'https://www.qbitai.com/2026/09/482469.html'],
      ['NewsArticle', 'https://www.qbitai.com/2026/09/488519.html'],
      ['CreativeWork', 'https://www.youtube.com/watch?v=rzNSsEfVAq0'],
    ]);
    assert.ok(!serialized.includes('"VideoObject"'), `${page}/${lang}: avoid invalid VideoObject schema without embedded video`);
    const source = nodeOf(schema, 'SoftwareSourceCode');
    assert.equal(source.targetProduct['@id'], app['@id']);
    const article = nodeOf(schema, 'TechArticle');
    assert.equal(Boolean(article), ['agent-diagrams', 'compare', 'benchmark', 'mermaid-alternative', 'drawio-alternative', 'excalidraw-alternative', 'diagram-design-alternative', 'd2-alternative', 'plantuml-alternative', 'c4-diagram-alternative', 'ai-flowchart-generator', 'ai-er-diagram-generator', 'eraser-alternative', 'lucidchart-alternative', 'ai-uml-diagram-generator', 'codebase-architecture-diagram', 'cursor-diagrams', 'architecture-diagram-examples', 'ai-sequence-diagram', 'claude-code-codex-diagrams', 'offline-edit-excalidraw-pptx', 'pr-diff-ci-drift', 'local-offline-private-codebase'].includes(page) || page.startsWith('cases/'), `${page}: TechArticle scope`);
    if (article) {
      assert.equal(article.about['@id'], app['@id']);
      assert.equal(article.author['@id'], org['@id']);
      assert.equal(article.publisher['@id'], org['@id']);
      assert.equal(article.image, 'https://archify.si/assets/archify-social-preview.png');
      assert.match(article.datePublished, /^\d{4}-\d{2}-\d{2}$/);
      assert.match(article.dateModified, /^\d{4}-\d{2}-\d{2}$/);
      if (page === 'cases/ollama-host-proxy-scheduler-runner') assert.equal(article.datePublished, '2026-12-11');
      if (page === 'cases/gemini-cli-policy-trust-sandbox') assert.equal(article.datePublished, '2026-12-10');
      if (['cases/fastapi-dependency-injection', 'cases/vllm-paged-attention-scheduler', 'cases/ragflow-document-chunking-pipeline'].includes(page)) assert.equal(article.datePublished, '2026-12-19');
      if (['cases/nextjs-app-router-rsc-cache', 'cases/redis-event-loop-persistence', 'cases/kubernetes-apiserver-scheduler-controller', 'cases/litellm-proxy-router-guardrails', 'cases/supabase-realtime-wal-broadcast'].includes(page)) assert.equal(article.datePublished, '2026-12-23');
    }
    const webApp = nodeOf(schema, 'WebApplication');
    assert.equal(Boolean(webApp), page === 'mermaid-editor', `${page}: WebApplication scope`);
    if (webApp) {
      assert.equal(webApp.about['@id'], app['@id']);
      assert.equal(webApp.author['@id'], org['@id']);
      assert.equal(webApp.publisher['@id'], org['@id']);
      assert.match(webApp.datePublished, /^\d{4}-\d{2}-\d{2}$/);
      assert.match(webApp.dateModified, /^\d{4}-\d{2}-\d{2}$/);
    }
    if (page === 'cases') {
      const collection = nodeOf(schema, 'CollectionPage');
      const itemList = nodeOf(schema, 'ItemList');
      assert.ok(collection, `${page}/${lang}: CollectionPage`);
      assert.ok(itemList, `${page}/${lang}: ItemList`);
      assert.equal(itemList.numberOfItems, 26);
      assert.equal(itemList.itemListElement.length, 26);
    }
    assert.equal(Boolean(nodeOf(schema, 'FAQPage')), page === 'index' || Boolean(pageFaqs[page]), `${page}/${lang}: FAQPage scope`);
    assert.doesNotMatch(serialized, /aggregateRating|ratingValue|reviewCount|interactionStatistic/);
  }
});

test('homepages expose the visible FAQ answers as FAQPage entries from one shared source', () => {
  assert.equal(faqFacts.length, 7);
  for (const lang of ['en', 'zh']) {
    const schema = pageMetadata('index', lang, '1.2.3').schema;
    const faq = nodeOf(schema, 'FAQPage');
    assert.equal(faq.mainEntity.length, faqFacts.length);
    const index = lang === 'zh' ? 1 : 0;
    faq.mainEntity.forEach((entry, position) => {
      assert.equal(entry['@type'], 'Question');
      assert.equal(entry.name, faqFacts[position].question[index]);
      assert.equal(entry.acceptedAnswer['@type'], 'Answer');
      assert.equal(entry.acceptedAnswer.text, faqFacts[position].answer[index]);
    });
  }
});

const output = new URL(process.env.ARCHIFY_SITE_TARGET === 'cloudflare' ? '../dist-cloudflare/' : '../dist/', import.meta.url);
function readGraphs(html) {
  return [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)]
    .map(match => JSON.parse(match[1])).filter(data => data['@graph']);
}

test('built graphs describe software features and the localized Home-to-page navigation', () => {
  const labels = {
    'cases/mco-runtime': ['MCO Case', 'MCO 案例'],
    'cases/git-architecture-review': ['Git Review Case', 'Git 评审对比'],
    'agent-diagrams': ['Agent Diagrams', 'Agent 画图'],
    compare: ['Compare', '工具对比'],
    benchmark: ['Benchmark', '基准测试'],
    'mermaid-alternative': ['Mermaid Alternative', 'Mermaid 替代方案'],
    'mermaid-editor': ['Mermaid Editor', 'Mermaid 在线编辑器'],
    'drawio-alternative': ['draw.io Alternative', 'draw.io 替代方案'],
    'excalidraw-alternative': ['Excalidraw Alternative', 'Excalidraw 替代方案'],
    'diagram-design-alternative': ['diagram-design Alternative', 'diagram-design 替代方案'],
    'd2-alternative': ['D2 Alternative', 'D2 替代方案'],
    'plantuml-alternative': ['PlantUML Alternative', 'PlantUML 替代方案'],
    'c4-diagram-alternative': ['C4 Diagram Alternative', 'C4 架构图替代方案'],
    'ai-flowchart-generator': ['AI Flowchart Generator', 'AI 流程图生成器'],
    'ai-er-diagram-generator': ['AI ER Diagram Generator', 'AI ER 图生成器'],
    'eraser-alternative': ['Eraser.io Alternative', 'Eraser.io 替代方案'],
    'lucidchart-alternative': ['Lucidchart Alternative', 'Lucidchart 替代方案'],
    'ai-uml-diagram-generator': ['AI UML Diagram Generator', 'AI UML 图生成器'],
    'codebase-architecture-diagram': ['Codebase Architecture Diagram', '代码库架构图'],
    'cursor-diagrams': ['Cursor Diagrams', 'Cursor 架构图指南'],
    'architecture-diagram-examples': ['Architecture Diagram Examples', '架构图示例库'],
    'ai-sequence-diagram': ['AI Sequence Diagram', 'AI 时序图对比'],
    'claude-code-codex-diagrams': ['Claude Code, Codex & Cursor', 'Claude Code / Codex / Cursor 指南'],
    'offline-edit-excalidraw-pptx': ['Offline Edit & Exports', '离线编辑与导出'],
    'pr-diff-ci-drift': ['PR Diff & CI Drift', 'PR Diff 与 CI 门禁'],
    'local-offline-private-codebase': ['Local & Offline', '内网离线与私有仓'],
    gallery: ['Proof Lab', '验证作品集'],
    cases: ['Cases', '案例库'],
    guide: ['Guide', '场景指南'],
    start: ['Get started', '开始使用'],
    community: ['Community', '社区包'],
    ...Object.fromEntries(taskCases.map(item => [item.page, [
      item.en.title.split(':')[0].replace(/ — Archify$/, ''),
      item.zh.title.replace(/[？?].*$/, '').replace(/ — Archify$/, ''),
    ]])),
    ...Object.fromEntries(sourceCases.map(item => [item.page, [
      item.en.title.replace(/ — Archify$/, ''),
      item.zh.title.replace(/ — Archify$/, ''),
    ]])),
  };
  for (const page of sitePages) for (const [lang, home, name, index] of [
    ['en', 'https://archify.si/', 'Home', 0],
    ['zh', 'https://archify.si/zh', '首页', 1],
  ]) {
    const file = lang === 'zh' ? page === 'index' ? 'zh.html' : `zh/${page}.html` : `${page}.html`;
    const html = fs.readFileSync(new URL(file, output), 'utf8');
    assert.doesNotMatch(html, /tt-a1i\.github\.io|VideoObject/i, file);
    const [schema] = readGraphs(html);
    const features = nodeOf(schema, 'SoftwareApplication').featureList;
    assert.ok(Array.isArray(features) && features.every(feature => typeof feature === 'string' && feature.trim()), file);
    const expectedFeatures = lang === 'zh'
      ? [/10 种.*原生.*图型/, /四种.*一页式解答/, /架构诊断/, /1080p Story/, /GitHub PR.*GitLab MR/]
      : [/10 native diagram types/, /one-page explainers.*four/i, /Architecture Diagnosis/, /1080p Story/, /PR walkthroughs.*GitHub.*GitLab/];
    for (const capability of expectedFeatures) {
      assert.ok(features.some(feature => capability.test(feature)), `${file}: missing feature ${capability}`);
    }
    const breadcrumbs = nodeOf(schema, 'BreadcrumbList');
    if (page === 'index') {
      assert.equal(breadcrumbs, undefined, file);
      continue;
    }
    assert.deepEqual(breadcrumbs?.itemListElement, [
      { '@type': 'ListItem', position: 1, name, item: home },
      { '@type': 'ListItem', position: 2, name: labels[page][index], item: `${home.replace(/\/$/, '')}/${page}` },
    ], file);
    if (pageFaqs[page]) {
      const faq = nodeOf(schema, 'FAQPage');
      assert.ok(faq, `${file}: expected FAQPage`);
      assert.equal(faq.mainEntity.length, pageFaqs[page].length, file);
    } else {
      assert.equal(nodeOf(schema, 'FAQPage'), undefined, file);
    }
  }
});

test('built homepages carry the same FAQ text in visible markup and default-open facts', () => {
  for (const [lang, file] of [['en', 'index.html'], ['zh', 'zh.html']]) {
    const html = fs.readFileSync(new URL(file, output), 'utf8');
    const graphs = readGraphs(html);
    assert.equal(graphs.length, 1, `${file}: one primary graph`);
    const faq = graphs[0]['@graph'].find(node => node['@type'] === 'FAQPage');
    assert.ok(faq, `${file}: FAQPage`);
    const index = lang === 'zh' ? 1 : 0;
    const visibleText = textWithoutScripts(parse(html)).replace(/\s+/g, ' ');
    faq.mainEntity.forEach((entry, position) => {
      assert.equal(entry.name, faqFacts[position].question[index]);
      assert.equal(entry.acceptedAnswer.text, faqFacts[position].answer[index]);
      assert.ok(visibleText.includes(entry.name), `${file}: visible question ${position}`);
      assert.ok(visibleText.includes(entry.acceptedAnswer.text), `${file}: visible answer ${position}`);
    });
    assert.match(html, /<details class="facts-drawer" open(?:="")?[\s>]/, `${file}: answers must be readable without a click`);
  }
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'parse5';
import { parseSitemap } from '../scripts/indexnow.mjs';
import { pageFaqs } from '../src/data/page-faqs.mjs';

const website = fileURLToPath(new URL('../', import.meta.url));
const cloudflare = process.env.ARCHIFY_SITE_TARGET === 'cloudflare';
const output = path.join(website, cloudflare ? 'dist-cloudflare' : 'dist');
const origin = cloudflare ? 'https://archify.si/' : 'https://tt-a1i.github.io/archify/';
const extension = cloudflare ? '' : '.html';
const nodes = node => [node, ...(node.childNodes || []).flatMap(nodes)];
const attr = (node, name) => node?.attrs?.find(item => item.name === name)?.value;
const text = node => node?.nodeName === '#text' ? node.value : (node?.childNodes || []).map(text).join('');

const wave20Slugs = ['eraser-alternative', 'lucidchart-alternative', 'ai-uml-diagram-generator'];
const editingFacts = [
  'Apache-2.0', 'Shift+E', 'movable', 'labels', 'sequence', 'timeline', 'waterfall',
  'localStorage', 'Save', '.excalidraw', 'archify export-excalidraw', 'archify story pptx',
];

const specs = [
  {
    page: 'mermaid-alternative',
    sectionIds: ['verdict', 'why-overlap', 'migration-replay', 'post-gen-edit', 'try-migration', 'faq'],
    expectedCols: [3, 4],
    requiredFacts: [
      'mermaid-migration.workflow.json',
      'shortEndpointSegmentCount',
      'minSegmentPx',
      '405.2',
      '338.6',
      '551.3',
      '510.3',
      '8.00 px',
      '7.37 px',
      '14.3 px',
      '11.8 px',
      'Shift+E',
      'archify export-excalidraw',
      'archify story pptx',
    ],
  },
  {
    page: 'claude-code-codex-diagrams',
    sectionIds: ['install', 'workflow-flowchart', 'workflow-codebase', 'workflow-pr', 'tool-choice', 'troubleshooting', 'faq'],
    expectedCols: [3, 2, 4, 2],
    requiredFacts: [
      '--agent claude-code',
      '--agent codex',
      '--agent cursor',
      'archify-pr',
      'archify-action',
      'analysis-path: .',
      'github-token: ${{ github.token }}',
      'pull-requests: write',
      'drift-status=skipped',
      'fail-on-drift',
      'preview-base-url',
      '--platform gitlab',
      'pr attach',
      'kotlin',
      'archify story pptx',
      'Shift+E',
      'doctor',
      'draw.io MCP',
      'Excalidraw MCP',
      'Mermaid',
    ],
  },
  {
    page: 'offline-edit-excalidraw-pptx',
    sectionIds: ['verdict', 'direct-edit', 'presets-export', 'pptx-stage', 'comparison', 'workflow', 'faq'],
    expectedCols: [3, 6],
    requiredFacts: [
      'Apache-2.0',
      'Shift+E',
      'movable',
      'labels',
      'Save',
      'sketch',
      'pastel',
      'playbook',
      'notebook',
      'archify export-excalidraw',
      'archify story pptx',
      'myksyut/archify-editor',
      'mermaid2pptx',
      'CLI',
      'npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent <agent> --global --copy --yes',
    ],
  },
  {
    page: 'pr-diff-ci-drift',
    sectionIds: ['verdict', 'github-action', 'language-matrix', 'gitlab-mr', 'comparison', 'troubleshooting', 'faq'],
    expectedCols: [3, 6, 2],
    requiredFacts: [
      'Apache-2.0',
      'integrations/github-action/action.yml',
      'archify-action',
      'arvindand/archify-pr-action',
      'analysis-path: .',
      'mode: auto',
      'fail-on-drift',
      'github-token: ${{ github.token }}',
      'pull-requests: write',
      'preview-base-url',
      'drift-status=skipped',
      'kotlin',
      '--platform gitlab',
      'pr attach',
      'SAFE',
    ],
  },
  {
    page: 'local-offline-private-codebase',
    sectionIds: ['verdict', 'privacy-boundary', 'local-analysis', 'offline-html', 'comparison', 'airgapped-setup', 'faq'],
    expectedCols: [3, 3, 5],
    requiredFacts: [
      'Apache-2.0',
      'Shift+E',
      'Ollama',
      'code-analysis prepare',
      'kotlin',
      'rust.offline',
      'archify.zip',
      'Eraser.io',
      'Lucidchart',
      'IcePanel',
      'doctor',
      'npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent <agent> --global --copy --yes',
    ],
  },
  {
    page: 'drawio-alternative',
    sectionIds: ['verdict', 'editability-myth', 'patch-roundtrip', 'comparison', 'when-drawio-wins', 'workflow', 'faq'],
    expectedCols: [3, 4],
    requiredFacts: [
      'Apache-2.0',
      'Shift+E',
      'movable',
      'labels',
      'localStorage',
      'Save',
      'build --session',
      '.excalidraw',
      'archify export-excalidraw',
      'archify story pptx',
      'drawio-skill',
      'archify-action',
      'ts',
      'py',
      'java',
      'kotlin',
    ],
  },
  {
    page: 'excalidraw-alternative',
    sectionIds: ['verdict', 'raw-json-drift', 'sketch-and-export', 'comparison', 'when-excalidraw-wins', 'workflow', 'faq'],
    expectedCols: [4],
    requiredFacts: [
      'Apache-2.0',
      'Excalidraw MCP',
      'sketch',
      'pastel',
      'playbook',
      'notebook',
      'archify export-excalidraw',
      'Shift+E',
      'localStorage',
      'Save',
      'archify story pptx',
      'archify-action',
      'movable',
      'labels',
    ],
  },
  {
    page: 'eraser-alternative',
    sectionIds: ['verdict', 'comparison', 'workflow', 'editing', 'faq'],
    expectedCols: [3],
    requiredFacts: [...editingFacts, 'Eraser.io', 'DiagramGPT', 'Eraserbot', 'code-analysis prepare', 'file:line', 'archify-action'],
  },
  {
    page: 'lucidchart-alternative',
    sectionIds: ['verdict', 'comparison', 'workflow', 'handoff', 'faq'],
    expectedCols: [3],
    requiredFacts: [...editingFacts, 'Lucidchart', 'Confluence', 'Jira', 'Microsoft 365', 'Teams', 'code-analysis prepare', 'file:line'],
  },
  {
    page: 'ai-uml-diagram-generator',
    sectionIds: ['verdict', 'types', 'benchmark', 'workflow', 'editing', 'faq'],
    expectedCols: [4, 6],
    requiredFacts: [...editingFacts, 'UML 2.5', 'flowchart', 'sequenceDiagram', 'Note', 'stateDiagram-v2', 'foreignObject'],
  },
  {
    page: 'codebase-architecture-diagram',
    sectionIds: ['verdict', 'local-pipeline', 'languages-provenance', 'oss-cases', 'ci-drift', 'comparison', 'faq'],
    expectedCols: [4, 4],
    requiredFacts: [
      'Apache-2.0',
      'code-analysis prepare',
      'file:line',
      'kotlin',
      'archify-pr',
      'archify-action',
      'integrations/github-action/action.yml',
      'fail-on-drift',
      'GitDiagram',
      'Repowise',
      'CodeViz',
      '.excalidraw',
      'DeepWiki',
      'Shift+E',
      'archify story pptx',
      'Ollama',
    ],
  },
  {
    page: 'cursor-diagrams',
    sectionIds: ['verdict', 'install-setup', 'prompts', 'edit-and-bridge', 'comparison', 'troubleshooting', 'faq'],
    expectedCols: [2, 4, 2],
    requiredFacts: [
      'Apache-2.0',
      '--agent cursor',
      '.agents/skills',
      '~/.cursor/skills',
      'archify-pr',
      'doctor',
      'code-analysis prepare',
      'Ollama',
      'Shift+E',
      'movable',
      'labels',
      'localStorage',
      'Save',
      'build --patch',
      'archify story pptx',
      '/mermaid-editor',
      'Excalidraw MCP',
      'visual_review: skipped',
      'archify-action',
    ],
  },
  {
    page: 'architecture-diagram-examples',
    sectionIds: ['verdict', 'oss-cases', 'ten-types', 'deep-and-task', 'try-live', 'faq'],
    expectedCols: [4, 4],
    requiredFacts: [
      'Apache-2.0',
      'langgenius/dify',
      'ollama/ollama',
      'google-gemini/gemini-cli',
      'langchain-ai/langgraph',
      'anomalyco/opencode',
      'modelcontextprotocol/typescript-sdk',
      'openai/codex',
      'n8n-io/n8n',
      'open-webui/open-webui',
      'cline/cline',
      'browser-use/browser-use',
      'iflytek/astron-agent',
      'spf13/cobra',
      'architecture',
      'workflow',
      'sequence',
      'dataflow',
      'lifecycle',
      'erd',
      'class',
      'tree',
      'timeline',
      'waterfall',
      'Shift+E',
      'movable',
      'labels',
      'localStorage',
      'Save',
      'archify story pptx',
      '/mermaid-editor',
      'code-analysis prepare',
      'Ollama',
    ],
  },
  {
    page: 'ai-sequence-diagram',
    sectionIds: ['verdict', 'sequence-benchmark', 'comparison', 'edit-and-limits', 'live-examples', 'faq'],
    expectedCols: [8, 8, 7, 3],
    requiredFacts: [
      'Apache-2.0',
      'oauth2-pkce-sequence',
      'redis-cache-aside',
      '326.19',
      '334.16',
      '1831.95',
      '1877.33',
      '550.58',
      '493.7',
      '44.4',
      '43.59',
      '14.52',
      '12.22',
      'topology-ordered-edges-no-lifelines',
      'kafka-retry-dlq',
      'rag-pipeline',
      '129',
      '8.13 px',
      'Shift+E',
      'labels',
      'localStorage',
      'Save',
      'build --patch',
      'archify story pptx',
      '/mermaid-editor',
      'PlantUML',
      'Mermaid',
    ],
  },
  {
    page: 'diagram-design-alternative',
    sectionIds: ['verdict', 'architecture-difference', 'editability-and-exports', 'comparison', 'when-diagram-design-wins', 'workflow', 'faq'],
    expectedCols: [3],
    requiredFacts: [
      'Apache-2.0',
      'MIT',
      'cathrynlavery/diagram-design',
      'JSON IR',
      'Shift+E',
      'localStorage',
      'Save',
      'build --patch',
      '.excalidraw',
      'archify story pptx',
      'Playwright',
      'archify-action',
      '/mermaid-editor',
    ],
  },
  {
    page: 'd2-alternative',
    sectionIds: ['verdict', 'benchmark', 'wide-canvas-tradeoff', 'feature-comparison', 'when-d2-wins', 'workflow', 'faq'],
    expectedCols: [4, 3],
    requiredFacts: [
      'Apache-2.0',
      'v0.6.9',
      '99.02 ms',
      '570.17 ms',
      '26.5 KiB',
      '203.4 KiB',
      '10 / 12',
      '9 / 12',
      '0.77',
      '0.51',
      '5.88 px',
      '3483×535',
      '0.357',
      'Shift+E',
      'Save',
      '.excalidraw',
      'archify story pptx',
      '/mermaid-editor',
    ],
  },
  {
    page: 'plantuml-alternative',
    sectionIds: ['verdict', 'benchmark', 'tradeoffs', 'feature-comparison', 'when-plantuml-wins', 'workflow', 'faq'],
    expectedCols: [4, 3],
    requiredFacts: [
      'Apache-2.0',
      '1.2025.0',
      '543.95 ms',
      '570.17 ms',
      '9.3 KiB',
      '203.4 KiB',
      '10 / 12',
      'rate-limiter-state',
      'saas-tenancy-erd',
      '1836×137',
      'JVM',
      'Shift+E',
      'Save',
      '.excalidraw',
      'archify story pptx',
      '/mermaid-editor',
    ],
  },
  {
    page: 'c4-diagram-alternative',
    sectionIds: ['verdict', 'comparison', 'benchmark', 'drilldowns', 'when-c4-wins', 'workflow', 'faq'],
    expectedCols: [6, 8],
    requiredFacts: [
      'Apache-2.0',
      'Structurizr DSL',
      'LikeC4',
      'C4-PlantUML',
      'IcePanel',
      'drilldowns',
      'meta.parentHref',
      'k8s-ingress-path',
      'microservice-incident-escalation',
      '1871.04',
      '474×984',
      'archify-action',
      'Shift+E',
      'Save',
      '.excalidraw',
    ],
  },
  {
    page: 'ai-flowchart-generator',
    sectionIds: ['verdict', 'benchmark', 'features', 'comparison', 'workflow', 'faq'],
    expectedCols: [8, 6],
    requiredFacts: [
      'Apache-2.0',
      'checkout-retry-loop',
      'cicd-release-delivery',
      'multi-agent-orchestration',
      '742.84',
      '530.82',
      '549.68',
      '3.3',
      '2.9–3.6×',
      'ProcessOn',
      'Shift+E',
      'Save',
      '.excalidraw',
      'archify story pptx',
      '/mermaid-editor',
    ],
  },
  {
    page: 'ai-er-diagram-generator',
    sectionIds: ['verdict', 'benchmark', 'features', 'comparison', 'workflow', 'faq'],
    expectedCols: [10, 6],
    requiredFacts: [
      'Apache-2.0',
      'saas-tenancy-erd',
      '359.92',
      '1929.71',
      '55',
      '12',
      '219.3',
      '11.8 px',
      '17.43 px',
      'dbdiagram.io',
      'Shift+E',
      'Save',
      '.excalidraw',
      '/mermaid-editor',
    ],
  },
];

for (const spec of specs) {
  for (const lang of ['en', 'zh']) {
    test(`${lang} ${spec.page} exposes verified facts, matching FAQPage JSON-LD, intact tables, valid TOC, and zero videos`, () => {
      const prefix = lang === 'zh' ? 'zh/' : '';
      const file = `${prefix}${spec.page}.html`;
      const rawHtml = fs.readFileSync(path.join(output, file), 'utf8');
      const documentUrl = new URL(`${prefix}${spec.page}${extension}`, origin);
      const all = nodes(parse(rawHtml));
      const base = new URL(attr(all.find(node => node.tagName === 'base'), 'href'), documentUrl);
      const article = all.find(node => node.tagName === 'article');
      assert.ok(article, file);
      assert.equal(nodes(article).filter(node => node.tagName === 'h1').length, 1, `${file}: single H1`);
      assert.equal(all.filter(node => node.tagName === 'video').length, 0, `${file}: no video embeds`);
      assert.doesNotMatch(rawHtml, /https:\/\/tt-a1i\.github\.io/, `${file}: no github.io URLs`);
      assert.doesNotMatch(rawHtml, /aggregateRating|reviewCount|ratingValue/, `${file}: no rating claims`);
      assert.doesNotMatch(rawHtml, /Apache-2\.0\s*\/\s*MIT/i, `${file}: strictly Apache-2.0 only`);
      assert.doesNotMatch(rawHtml, /Paid web layout|付费网页布局/, `${file}: dbdiagram.io free plan allows web canvas drag`);
      assert.doesNotMatch(rawHtml, /~3\.2×|3\.2\s*倍/, `${file}: workflow aggregate ratio vs Mermaid CLI is 3.28x (~3.3x), not ~3.2x`);
      if (spec.page === 'ai-er-diagram-generator') {
        const expectedCell = lang === 'zh'
          ? '网页拖拽（免费版限 10 张；Pro/Team 扩容）'
          : 'Web canvas drag (10 free diagrams; Pro/Team for higher limits)';
        const cells = nodes(article).filter(node => node.tagName === 'td').map(cell => text(cell).trim());
        assert.ok(cells.includes(expectedCell), `${file}: dbdiagram.io table cell missing free-plan drag wording`);
      }
      if (spec.page === 'ai-flowchart-generator') {
        const intro = text(nodes(article).find(node => node.tagName === 'p'));
        const expectedSpeed = lang === 'zh' ? /3\.3\s*倍/ : /~3\.3×/;
        assert.match(intro, expectedSpeed, `${file}: intro missing ~3.3x aggregate speed claim`);
        assert.match(intro, /2\.9–3\.6×/, `${file}: intro missing 2.9–3.6× per-task speed range`);
      }

      const title = text(all.find(node => node.tagName === 'title'));
      if (lang === 'en') assert.ok([...title].length <= 65, `${file}: EN title too long (${[...title].length})`);

      const visible = text(article);
      for (const fact of spec.requiredFacts) {
        assert.ok(visible.includes(fact), `${file}: missing verified fact ${fact}`);
      }

      if (wave20Slugs.includes(spec.page) || spec.page === 'codebase-architecture-diagram') {
        const main = all.find(node => node.tagName === 'main');
        assert.match(attr(main, 'class'), /\bagent-guide--wide-tables\b/, file);
        assert.doesNotMatch(visible, /\bMIT\b|build --patch/, file);
        assert.match(visible, lang === 'zh' ? /只能通过 CLI/ : /CLI-only|require the CLI/, file);
      }

      const tables = nodes(article).filter(node => node.tagName === 'table');
      assert.equal(tables.length, spec.expectedCols.length, `${file}: table count`);
      tables.forEach((table, tableIndex) => {
        const expected = spec.expectedCols[tableIndex];
        const rows = nodes(table).filter(node => node.tagName === 'tr');
        const headers = nodes(rows[0]).filter(node => node.tagName === 'th');
        assert.equal(headers.length, expected, `${file}: table ${tableIndex} header cols`);
        for (const row of rows.slice(1)) {
          const cells = nodes(row).filter(node => node.tagName === 'td').map(cell => text(cell).trim());
          assert.equal(cells.length, expected, `${file}: table ${tableIndex} row cols (no truncated pipe)`);
          for (const cell of cells) assert.ok(cell.length > 0, `${file}: non-empty table cell`);
        }
      });

      if (spec.page === 'ai-uml-diagram-generator') {
        const bodyRows = table => nodes(table).filter(node => node.tagName === 'tr').slice(1)
          .map(row => nodes(row).filter(node => node.tagName === 'td').map(cell => text(cell).trim()));
        const types = bodyRows(tables[0]);
        assert.deepEqual(types.map(row => row[1]), ['class', 'sequence', 'lifecycle', 'architecture', 'erd'], file);
        assert.match(visible, lang === 'zh' ? /至少 2 个参与者.*省略 Note/ : /at least 2 participants.*Note omitted/, file);
        const report = JSON.parse(fs.readFileSync(path.join(website, '../benchmarks/cross-tool/results/report.json'), 'utf8'));
        assert.ok(visible.includes(report.generatedAt), file);
        assert.equal(report.taskCount, 12);
        assert.equal(report.runs.length, 60);
        const labels = {
          archify: 'Archify 3.4.1-dev.1', plantuml: 'PlantUML 1.2025.0', mermaid: 'Mermaid CLI 11.4.2',
          d2: 'D2 v0.6.9', graphviz: 'Graphviz dot 2.43.0',
        };
        const measured = bodyRows(tables[1]);
        assert.equal(measured.length, report.selectedTools.length, file);
        for (const tool of report.selectedTools) {
          const metrics = report.summary[tool];
          const row = measured.find(([label]) => label === labels[tool]);
          assert.deepEqual(row, [
            labels[tool], String(metrics.avgRenderMs), metrics.avgProperCrossings.toFixed(2),
            String(metrics.avgTextOverlaps), String(metrics.avgClippingCount), String(metrics.minProjectedFontDesktopPx),
          ], `${file}: ${tool} SVG measurements`);
        }
      }

      const toc = all.find(node => attr(node, 'class') === 'article-toc');
      const tocLinks = nodes(toc).filter(node => node.tagName === 'a');
      assert.deepEqual(tocLinks.map(link => new URL(attr(link, 'href'), base).hash.slice(1)), spec.sectionIds, `${file}: TOC section IDs`);
      for (const link of tocLinks) {
        const destination = new URL(attr(link, 'href'), base);
        assert.equal(destination.origin + destination.pathname, documentUrl.origin + documentUrl.pathname, `${file}: TOC stays on page`);
        const id = decodeURIComponent(destination.hash.slice(1));
        const anchor = nodes(article).find(node => attr(node, 'id') === id);
        assert.ok(anchor, `${file}: TOC target ${id}`);
        const boundary = anchor.parentNode.tagName === 'p' ? anchor.parentNode : anchor;
        const siblings = boundary.parentNode.childNodes;
        const next = siblings.slice(siblings.indexOf(boundary) + 1).find(node => node.tagName);
        const heading = next?.tagName === 'h2' ? next : nodes(next).find(node => node.tagName === 'h2');
        assert.equal(heading?.tagName, 'h2', `${file}#${id}: anchor precedes h2`);
        assert.equal(text(heading), text(link), `${file}#${id}: TOC label matches heading`);
      }

      const links = nodes(article).filter(node => node.tagName === 'a').map(node => new URL(attr(node, 'href'), base));
      for (const url of links) {
        if (url.origin !== new URL(origin).origin) continue;
        const relative = decodeURIComponent(url.pathname).replace(new RegExp(`^/${cloudflare ? '' : 'archify/'}`), '');
        const target = path.resolve(output, relative || 'index.html');
        assert.ok(target.startsWith(`${output}${path.sep}`), `${file}: link escapes output ${url.href}`);
        const candidates = [target, `${target}.html`, path.join(target, 'index.html')];
        assert.ok(candidates.some(candidate => fs.existsSync(candidate) && fs.statSync(candidate).isFile()), `${file}: dead internal link ${url.href}`);
      }

      const schema = JSON.parse(text(all.find(node => node.tagName === 'script' && attr(node, 'type') === 'application/ld+json')));
      const articleSchema = schema['@graph'].find(item => item['@type'] === 'TechArticle');
      assert.equal(articleSchema.url, `https://archify.si/${prefix}${spec.page}`);
      assert.equal(articleSchema.inLanguage, lang === 'zh' ? 'zh-Hans' : 'en');
      assert.ok(schema['@graph'].some(item => item['@type'] === 'BreadcrumbList'));

      const faqSchema = schema['@graph'].find(item => item['@type'] === 'FAQPage');
      assert.ok(faqSchema, `${file}: FAQPage schema`);
      const faqItems = pageFaqs[spec.page];
      const idx = lang === 'zh' ? 1 : 0;
      assert.equal(faqSchema.mainEntity.length, faqItems.length, `${file}: FAQ count`);
      const visibleNorm = visible.replace(/\s+/g, ' ');
      faqSchema.mainEntity.forEach((entry, position) => {
        assert.equal(entry.name, faqItems[position].question[idx]);
        assert.equal(entry.acceptedAnswer.text, faqItems[position].answer[idx]);
        assert.ok(visibleNorm.includes(entry.name), `${file}: visible FAQ question ${position}`);
        assert.ok(visibleNorm.includes(entry.acceptedAnswer.text), `${file}: visible FAQ answer ${position}`);
      });

      const switcher = all.find(node => attr(node, 'data-language-switch') !== undefined);
      const switched = new URL(attr(switcher, 'href'), base);
      assert.equal(switched.pathname, new URL(`${lang === 'zh' ? '' : 'zh/'}${spec.page}${extension}`, origin).pathname);
    });
  }
}

test('all GEO playbooks are in sitemap and cross-linked from key hub pages', () => {
  const urls = parseSitemap(fs.readFileSync(path.join(output, 'sitemap.xml'), 'utf8'));
  const slugs = specs.map(spec => spec.page);
  for (const slug of slugs) {
    assert.ok(urls.includes(`https://archify.si/${slug}`), `sitemap includes ${slug}`);
    assert.ok(urls.includes(`https://archify.si/zh/${slug}`), `sitemap includes zh/${slug}`);
  }
  const wave15Slugs = ['drawio-alternative', 'excalidraw-alternative', 'codebase-architecture-diagram'];
  const wave17Slugs = ['cursor-diagrams', 'architecture-diagram-examples', 'ai-sequence-diagram'];
  const comparisonPages = [
    'diagram-design-alternative', 'd2-alternative', 'plantuml-alternative',
    'c4-diagram-alternative', 'ai-flowchart-generator', 'ai-er-diagram-generator', ...wave20Slugs,
  ];
  for (const lang of ['en', 'zh']) {
    const prefix = lang === 'zh' ? 'zh/' : '';
    for (const hub of ['compare', 'agent-diagrams', 'benchmark', 'cases/git-architecture-review', 'mermaid-alternative', 'claude-code-codex-diagrams']) {
      const html = fs.readFileSync(path.join(output, `${prefix}${hub}.html`), 'utf8');
      for (const target of slugs) {
        if (hub === target) continue;
        if (wave15Slugs.includes(target) && ['benchmark', 'cases/git-architecture-review', 'claude-code-codex-diagrams'].includes(hub)) continue;
        if (wave17Slugs.includes(target) && hub === 'cases/git-architecture-review') continue;
        if (comparisonPages.includes(target) && ['cases/git-architecture-review', 'claude-code-codex-diagrams'].includes(hub)) continue;
        assert.ok(html.includes(`href="${prefix}${target}${extension}"`), `${prefix}${hub} links to ${prefix}${target}${extension}`);
      }
    }
    for (const hub of ['compare', 'agent-diagrams', 'mermaid-alternative', 'mermaid-editor']) {
      const html = fs.readFileSync(path.join(output, `${prefix}${hub}.html`), 'utf8');
      for (const target of [...wave15Slugs, ...wave17Slugs]) {
        assert.ok(html.includes(`href="${prefix}${target}${extension}"`), `${prefix}${hub} links to ${prefix}${target}${extension}`);
      }
    }
    const codebase = fs.readFileSync(path.join(output, `${prefix}codebase-architecture-diagram.html`), 'utf8');
    for (const target of wave20Slugs) {
      assert.ok(codebase.includes(`href="${prefix}${target}${extension}"`), `${prefix}codebase links to ${target}`);
    }
    for (const hub of ['cases', 'benchmark', 'claude-code-codex-diagrams']) {
      const html = fs.readFileSync(path.join(output, `${prefix}${hub}.html`), 'utf8');
      for (const target of wave17Slugs) {
        assert.ok(html.includes(`href="${prefix}${target}${extension}"`), `${prefix}${hub} links to ${prefix}${target}${extension}`);
      }
    }
    // Verify benchmark and compare render visible FAQ sections matching FAQPage JSON-LD.
    for (const faqHub of ['benchmark', 'compare']) {
      const html = fs.readFileSync(path.join(output, `${prefix}${faqHub}.html`), 'utf8');
      assert.match(html, /class="page-faq"/, `${prefix}${faqHub} renders visible FAQ`);
      assert.match(html, /"@type":"FAQPage"/, `${prefix}${faqHub} includes FAQPage JSON-LD`);
    }
  }
});

test('shared data and ProductFacts do not regress stale browser .patch.json export or Apply patch claims', () => {
  const checkedFiles = [
    'src/components/ProductFacts.astro',
    'src/data/site-metadata.mjs',
    'src/data/faq-facts.mjs',
    'src/data/page-faqs.mjs',
    'src/data/llms-full.txt',
  ];
  const stalePatterns = [
    /Apply patch/i,
    /JSON patch recovery/i,
    /JSON 补丁/,
    /\.patch\.json/i,
  ];
  const allowedHistoricalSpans = [
    /replacing\s+earlier\s+browser\s+`?\.patch\.json`?\s*\/\s*\*\*Apply patch\*\*\s+controls/gi,
    /替代了早期[^）\n]*?`?\.patch\.json`?[^）\n]*?Apply patch[^）\n]*/gi,
    /no longer includes\s+browser\s+`?\.patch\.json`?\s+export\s+or\s+\*\*Apply patch\*\*\s+buttons/gi,
    /已移除浏览器端?\s*`?\.patch\.json`?[^。\n]*?Apply patch[^。\n]*/gi,
  ];
  for (const rel of checkedFiles) {
    let sanitized = fs.readFileSync(path.join(website, rel), 'utf8');
    for (const span of allowedHistoricalSpans) {
      sanitized = sanitized.replace(span, (match) => match.replace(/[^\r\n]/g, ' '));
    }
    sanitized.split(/\r?\n/).forEach((line, index) => {
      for (const pattern of stalePatterns) {
        assert.doesNotMatch(
          line,
          pattern,
          `${rel}:${index + 1} contains stale browser patch claim: ${line.trim().slice(0, 120)}`,
        );
      }
    });
  }
});

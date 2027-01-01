import assert from 'node:assert/strict';
import test from 'node:test';
import { parseMermaidToArchify, PARSER_LIMITS, SUPPORTED_MERMAID_TYPES } from '../src/lib/mermaid-to-archify.mjs';
import { MERMAID_PRESETS } from '../src/lib/mermaid-presets.mjs';
import {
  ARCHIFY_EDITOR_URL,
  MAX_SHARE_FRAGMENT_CHARS,
  MAX_SHARE_SOURCE_CHARS,
  buildReadmeMarkdown,
  buildShareUrl,
  decodeShareFragment,
  encodeShareFragment,
  encodeShareFragmentSync,
  slugifyTitle,
} from '../src/lib/mermaid-share.mjs';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileWorkflow } from '../../archify/renderers/workflow/workflow-compiler.mjs';
import { renderSequence } from '../../archify/renderers/sequence/render-sequence.mjs';
import { assembleEditableHtml } from '../src/lib/mermaid-editable-html.mjs';
import { compileErd } from '../../archify/renderers/erd/render-erd.mjs';
import { compileTimeline } from '../../archify/renderers/timeline/render-timeline.mjs';
import {
  erd as validateErdSchema,
  class as validateClassSchema,
  timeline as validateTimelineSchema,
} from '../../archify/renderers/shared/generated-validators.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const CLASS_RENDERER_PATH = path.join(REPO_ROOT, 'archify', 'renderers', 'class', 'render-class.mjs');

function renderClassViaCli(diagram) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'archify-mermaid-class-'));
  try {
    const inPath = path.join(dir, 'input.class.json');
    const outPath = path.join(dir, 'output.html');
    fs.writeFileSync(inPath, JSON.stringify(diagram, null, 2), 'utf8');
    execFileSync(process.execPath, [CLASS_RENDERER_PATH, inPath, outPath], { stdio: 'pipe' });
    return fs.readFileSync(outPath, 'utf8');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function assertSchemaValid(validator, diagram, label) {
  const ok = validator(diagram);
  assert.equal(ok, true, `${label} failed schema validation: ${JSON.stringify(validator.errors)}`);
}

test('supported Mermaid types list covers flowchart, sequence, state, erDiagram, classDiagram, and timeline', () => {
  assert.deepEqual(SUPPORTED_MERMAID_TYPES, [
    'flowchart / graph',
    'sequenceDiagram',
    'stateDiagram-v2 / stateDiagram',
    'erDiagram',
    'classDiagram',
    'timeline',
  ]);
});

test('all seven starter presets parse cleanly into valid Archify IR', () => {
  assert.equal(MERMAID_PRESETS.length, 7);
  const byId = Object.fromEntries(MERMAID_PRESETS.map((p) => [p.id, p]));

  const checkout = parseMermaidToArchify(byId['checkout-retry'].code, { title: 'Checkout Retry' });
  assert.equal(checkout.ok, true);
  assert.equal(checkout.diagramType, 'workflow');
  assert.equal(checkout.stats.nodes, 12);
  assert.equal(checkout.stats.lanes, 3);
  assert.equal(checkout.diagram.layout?.mode, 'auto');
  const workflowRendered = compileWorkflow({ workflow: checkout.diagram, qualityProfile: 'standard' });
  assert.equal(workflowRendered.ok, true, workflowRendered.error);
  assert.match(workflowRendered.svg, /<svg\b/);

  const benchmark = parseMermaidToArchify(byId['benchmark-migration'].code, { title: 'Benchmark Reproduction' });
  assert.equal(benchmark.ok, true);
  assert.equal(benchmark.diagramType, 'workflow');
  assert.equal(byId['benchmark-migration'].isBenchmark, true);
  assert.equal(benchmark.stats.nodes, 12);
  assert.equal(benchmark.stats.edges, 15);
  assert.equal(benchmark.stats.lanes, 3);
  assert.equal(benchmark.diagram.edges.filter((e) => e.label).length, 10);
  const benchmarkRendered = compileWorkflow({ workflow: benchmark.diagram, qualityProfile: 'standard' });
  assert.equal(benchmarkRendered.ok, true, benchmarkRendered.error);
  assert.match(benchmarkRendered.svg, /<svg\b/);

  const oauth = parseMermaidToArchify(byId['oauth2-sequence'].code, { title: 'OAuth 2.0' });
  assert.equal(oauth.ok, true);
  assert.equal(oauth.diagramType, 'sequence');
  assert.deepEqual(
    oauth.diagram.participants.map((p) => p.id),
    ['User', 'SPA', 'Auth', 'API', 'DB'],
  );
  assert.ok(oauth.diagram.segments.length >= 2);
  const seqSvg = renderSequence(oauth.diagram, { discoverFixes: false, template: '', qualityProfile: 'standard' });
  assert.match(seqSvg, /<svg\b/);

  const order = parseMermaidToArchify(byId['order-lifecycle'].code, { title: 'Order Lifecycle' });
  assert.equal(order.ok, true);
  assert.equal(order.diagramType, 'lifecycle');
  assert.ok(order.stats.states >= 10);
  assert.ok(order.stats.transitions >= 12);
  assert.ok(order.diagram.mainPath.length >= 4);

  const ecommerceErd = parseMermaidToArchify(byId['ecommerce-erd'].code, { title: 'Commerce Schema' });
  assert.equal(ecommerceErd.ok, true);
  assert.equal(ecommerceErd.diagramType, 'erd');
  assert.equal(ecommerceErd.stats.entities, 4);
  assert.equal(ecommerceErd.stats.relationships, 3);
  assertSchemaValid(validateErdSchema, ecommerceErd.diagram, 'ecommerce-erd');
  const erdCompiled = compileErd(ecommerceErd.diagram, { template: '', discoverFixes: false });
  erdCompiled.validate();
  assert.match(erdCompiled.renderSvg(), /<svg\b/);

  const paymentClass = parseMermaidToArchify(byId['payment-class'].code, { title: 'Payment Processors' });
  assert.equal(paymentClass.ok, true);
  assert.equal(paymentClass.diagramType, 'class');
  assert.equal(paymentClass.stats.types, 4);
  assert.equal(paymentClass.stats.relationships, 3);
  assertSchemaValid(validateClassSchema, paymentClass.diagram, 'payment-class');
  const classHtml = renderClassViaCli(paymentClass.diagram);
  assert.match(classHtml, /<svg\b/);

  const releaseTimeline = parseMermaidToArchify(byId['release-timeline'].code, { title: 'Platform v2 Release Plan' });
  assert.equal(releaseTimeline.ok, true);
  assert.equal(releaseTimeline.diagramType, 'timeline');
  assert.equal(releaseTimeline.stats.events, 5);
  assert.equal(releaseTimeline.stats.lanes, 3);
  assert.equal(releaseTimeline.diagram.meta.timezone, undefined);
  assertSchemaValid(validateTimelineSchema, releaseTimeline.diagram, 'release-timeline');
  const tlCompiled = compileTimeline(releaseTimeline.diagram, { template: '', qualityProfile: 'standard', discoverFixes: false });
  assert.match(tlCompiled.renderSvg(), /<svg\b/);
});

test('flowchart supports shapes, subgraphs, dashed/thick arrows, labels, chaining, fan-out, and comments', () => {
  const input = `
    %% Leading comment
    graph TD
      subgraph Edge[API Edge]
        A([User]) --> B[Gateway] %% inline comment
      end
      subgraph Core[Core Services]
        B -->|valid| C{Router}
        C -- "read path" --> D[(Postgres)]
        C -.->|retry| E[Queue]
        D & E ==> F((Done))
      end
      F --> G[Audit] --> H[Archive]
      classDef blue fill:#0ff
  `;
  const parsed = parseMermaidToArchify(input, { title: 'Shape Coverage' });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.direction, 'TD');
  // Edge + Core subgraphs, plus default Flow lane for nodes declared outside subgraphs (Audit, Archive).
  assert.equal(parsed.stats.lanes, 3);
  assert.ok(parsed.warnings.some((w) => w.includes('classDef')));

  const nodes = Object.fromEntries(parsed.diagram.nodes.map((n) => [n.id, n]));
  assert.equal(nodes.A.type, 'external');
  assert.equal(nodes.C.type, 'security');
  assert.equal(nodes.D.type, 'database');
  assert.equal(nodes.E.type, 'messagebus');

  assert.ok(parsed.diagram.edges.some((e) => e.from === 'B' && e.to === 'C' && e.label === 'valid'));
  assert.ok(parsed.diagram.edges.some((e) => e.from === 'C' && e.to === 'D' && e.label === 'read path'));
  assert.ok(parsed.diagram.edges.some((e) => e.from === 'C' && e.to === 'E' && e.variant === 'dashed'));
  assert.ok(parsed.diagram.edges.some((e) => e.from === 'D' && e.to === 'F' && e.variant === 'emphasis'));
  assert.ok(parsed.diagram.edges.some((e) => e.from === 'E' && e.to === 'F' && e.variant === 'emphasis'));
  assert.ok(parsed.diagram.edges.some((e) => e.from === 'F' && e.to === 'G'));
  assert.ok(parsed.diagram.edges.some((e) => e.from === 'G' && e.to === 'H'));
});

test('flowchart handles cycles and RL reversal cleanly without hanging', () => {
  const input = `flowchart RL
    A[Start] --> B[Work]
    B -->|fail| C[Retry]
    C -->|backoff| B
    B -->|ok| D[Done]`;
  const parsed = parseMermaidToArchify(input);
  assert.equal(parsed.ok, true);
  const backEdge = parsed.diagram.edges.find((e) => e.from === 'C' && e.to === 'B');
  assert.equal(backEdge?.role, 'return');
  const rendered = compileWorkflow({ workflow: parsed.diagram, qualityProfile: 'standard' });
  assert.equal(rendered.ok, true, rendered.error);
});

test('flowchart handles CJK labels and non-ASCII node identifiers', () => {
  const input = `flowchart LR
    subgraph 入口[用户入口]
      用户([浏览器]) -->|下单请求| 网关[API 网关]
    end
    subgraph 后端[核心服务]
      网关 --> 订单[(订单库)]
    end`;
  const parsed = parseMermaidToArchify(input);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.stats.nodes, 3);
  const rendered = compileWorkflow({ workflow: parsed.diagram, qualityProfile: 'standard' });
  assert.equal(rendered.ok, true, rendered.error);
});

test('sequenceDiagram handles loops, opt, notes, and hyphenated participant IDs', () => {
  const input = `sequenceDiagram
    participant web-app as Web App
    participant auth-svc as Auth Service
    Note right of web-app: User starts login
    web-app->>+auth-svc: POST /login
    loop Retry up to 3x
      auth-svc-->>-web-app: 401 timeout
    end`;
  const parsed = parseMermaidToArchify(input);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.diagram.participants.map((p) => p.label), ['Web App', 'Auth Service']);
  assert.equal(parsed.diagram.messages.length, 2);
  assert.equal(parsed.diagram.segments.length, 1);
  assert.ok(parsed.warnings.some((w) => w.includes('note annotation')));
  const svg = renderSequence(parsed.diagram, { discoverFixes: false, template: '', qualityProfile: 'standard' });
  assert.match(svg, /<svg\b/);
});

test('stateDiagram handles aliases, descriptions, retries, and multiple [*] endpoints', () => {
  const input = `stateDiagram-v2
    state "Waiting Review" as pending
    pending : awaiting reviewer
    [*] --> pending : open
    pending --> Approved : approve
    pending --> Rejected : reject
    Approved --> [*]
    Rejected --> [*]`;
  const parsed = parseMermaidToArchify(input);
  assert.equal(parsed.ok, true);
  const pending = parsed.diagram.states.find((s) => s.id === 'pending');
  assert.equal(pending?.label, 'Waiting Review');
  assert.equal(pending?.sublabel, 'awaiting reviewer');
  assert.equal(parsed.diagram.states.find((s) => s.id === 'Rejected')?.type, 'failure');
});

test('graceful errors for empty, unrecognized, and unsupported Mermaid types', () => {
  const empty = parseMermaidToArchify('   %% only comment   ');
  assert.equal(empty.ok, false);
  assert.equal(empty.code, 'EMPTY_INPUT');

  const gantt = parseMermaidToArchify('gantt\n  title Plan\n  section S\n  Task :a1, 2026-01-01, 3d');
  assert.equal(gantt.ok, false);
  assert.equal(gantt.code, 'UNSUPPORTED_DIAGRAM_TYPE');
  assert.equal(gantt.detectedType, 'gantt');
  assert.match(gantt.hint, /10 native diagram types/);

  const pie = parseMermaidToArchify('pie\n  "A" : 60\n  "B" : 40');
  assert.equal(pie.ok, false);
  assert.equal(pie.detectedType, 'pie');

  const bad = parseMermaidToArchify('not a mermaid diagram');
  assert.equal(bad.ok, false);
  assert.equal(bad.code, 'UNRECOGNIZED_HEADER');
});

test('flowchart splits top-level semicolons without splitting inside quoted or bracketed labels', () => {
  const input = 'flowchart LR; A[First; Node] --> B["Second; Node"]; C --> D';
  const parsed = parseMermaidToArchify(input);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.stats.nodes, 4);
  assert.equal(parsed.stats.edges, 2);
  assert.ok(parsed.diagram.edges.some((e) => e.from === 'A' && e.to === 'B'));
  assert.ok(parsed.diagram.edges.some((e) => e.from === 'C' && e.to === 'D'));
  assert.ok(!parsed.diagram.edges.some((e) => e.from === 'B' && e.to === 'D'));
  const nodes = Object.fromEntries(parsed.diagram.nodes.map((n) => [n.id, n]));
  assert.equal(nodes.A.label, 'First; Node');
  assert.equal(nodes.B.label, 'Second; Node');
});

test('flowchart handles apostrophes in unquoted labels and directive-named nodes', () => {
  const input = `flowchart LR
    A[Customer's browser] --> B[Owner's API] %% trailing comment
    style --> Next[Done]`;
  const parsed = parseMermaidToArchify(input);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.stats.nodes, 4);
  assert.equal(parsed.stats.edges, 2);
  assert.ok(parsed.diagram.edges.some((e) => e.from === 'A' && e.to === 'B'));
  assert.ok(parsed.diagram.edges.some((e) => e.from === 'style' && e.to === 'Next'));
  assert.equal(parsed.diagram.nodes.find((n) => n.id === 'A')?.label, "Customer's browser");
});

test('flowchart keeps externally declared nodes out of referencing subgraphs', () => {
  const input = `flowchart LR
    A[External]
    subgraph Core[Core Services]
      A --> B[Internal]
    end`;
  const parsed = parseMermaidToArchify(input);
  assert.equal(parsed.ok, true);
  const nodes = Object.fromEntries(parsed.diagram.nodes.map((n) => [n.id, n]));
  assert.equal(nodes.A.lane, 'flow');
  assert.equal(nodes.B.lane, 'Core');
});

test('flowchart honors RL order and warns on vertical directions', () => {
  const rl = parseMermaidToArchify('flowchart RL\n  A[Start] --> B[Work] --> C[Done]');
  assert.equal(rl.ok, true);
  assert.equal(rl.diagram.layout, undefined);
  const rlNodes = Object.fromEntries(rl.diagram.nodes.map((n) => [n.id, n]));
  assert.ok(rlNodes.A.col > rlNodes.B.col && rlNodes.B.col > rlNodes.C.col);
  const rendered = compileWorkflow({ workflow: rl.diagram, qualityProfile: 'standard' });
  assert.equal(rendered.ok, true, rendered.error);

  const td = parseMermaidToArchify('flowchart TD\n  A[Start] --> B[Done]');
  assert.equal(td.ok, true);
  assert.ok(td.warnings.some((w) => w.includes('TD') && w.includes('horizontal')));

  // 7-step RL chain exceeds manual 6-column limit -> auto-layout fallback compiles cleanly with explicit warning.
  const rl7 = parseMermaidToArchify('flowchart RL\n  A --> B --> C --> D --> E --> F --> G');
  assert.equal(rl7.ok, true);
  assert.equal(rl7.diagram.layout?.mode, 'auto');
  assert.ok(rl7.warnings.some((w) => w.includes('6-column')));
  const rl7Rendered = compileWorkflow({ workflow: rl7.diagram, qualityProfile: 'standard' });
  assert.equal(rl7Rendered.ok, true, rl7Rendered.error);
});

test('flowchart handles quoted asymmetric labels and provisional outside references', () => {
  const asym = parseMermaidToArchify('flowchart LR\n  A>"Wait; retry"] --> B\n  C>"Wait (optional"] --> D');
  assert.equal(asym.ok, true);
  assert.equal(asym.stats.nodes, 4);
  assert.equal(asym.stats.edges, 2);
  const asymNodes = Object.fromEntries(asym.diagram.nodes.map((n) => [n.id, n]));
  assert.equal(asymNodes.A.label, 'Wait; retry');
  assert.equal(asymNodes.C.label, 'Wait (optional');

  const early = parseMermaidToArchify('flowchart LR\n  A --> B\n  subgraph Core\n    B --> C\n  end');
  assert.equal(early.ok, true);
  const earlyNodes = Object.fromEntries(early.diagram.nodes.map((n) => [n.id, n]));
  assert.equal(earlyNodes.A.lane, 'flow');
  assert.equal(earlyNodes.B.lane, 'Core');
  assert.equal(earlyNodes.C.lane, 'Core');
});

test('sequenceDiagram supports directive-like participant IDs and stacked activations', () => {
  const input = `sequenceDiagram
    titleService->>API: Start
    loop-worker->>API: Go
    API-->>titleService: Done
    A->>+B: Start
    A->>+B: Nest
    B-->>-A: Inner
    B-->>-A: Outer`;
  const parsed = parseMermaidToArchify(input);
  assert.equal(parsed.ok, true);
  assert.ok(parsed.diagram.messages.some((m) => m.from === 'titleService' && m.to === 'API' && m.label === 'Start'));
  assert.ok(parsed.diagram.messages.some((m) => m.from === 'loop-worker' && m.to === 'API' && m.label === 'Go'));
  const bActs = parsed.diagram.activations.filter((a) => a.participant === 'B');
  assert.equal(bActs.length, 2, 'both inner and outer stacked activations must be preserved');
});

test('flowchart RL preserves forward-edge order even when later nodes appear first', () => {
  const input = 'flowchart RL\n  B\n  C\n  A --> B';
  const parsed = parseMermaidToArchify(input);
  assert.equal(parsed.ok, true);
  const nodes = Object.fromEntries(parsed.diagram.nodes.map((n) => [n.id, n]));
  assert.ok(nodes.A.col > nodes.B.col, `expected A.col (${nodes.A.col}) > B.col (${nodes.B.col})`);
});

test('main-path selection stays linear on dense layered flowcharts and multi-edge state machines', () => {
  const layers = [];
  for (let l = 0; l < 9; l += 1) {
    layers.push(Array.from({ length: 6 }, (_, i) => `L${l}_${i}`));
  }
  const lines = ['flowchart LR'];
  for (let l = 0; l < layers.length - 1; l += 1) {
    for (const u of layers[l]) {
      for (const v of layers[l + 1]) lines.push(`  ${u} --> ${v}`);
    }
  }
  const start = Date.now();
  const wf = parseMermaidToArchify(lines.join('\n'));
  const elapsed = Date.now() - start;
  assert.equal(wf.ok, true);
  assert.ok(elapsed < 1000, `dense flowchart parse took ${elapsed}ms`);

  const smLines = ['stateDiagram-v2', '  [*] --> S0'];
  for (let i = 0; i < 6; i += 1) {
    for (let e = 0; e < 20; e += 1) smLines.push(`  S${i} --> S${i + 1} : ev${e}`);
  }
  const smStart = Date.now();
  const sm = parseMermaidToArchify(smLines.join('\n'));
  const smElapsed = Date.now() - smStart;
  assert.equal(sm.ok, true);
  assert.ok(smElapsed < 1000, `multi-edge stateDiagram parse took ${smElapsed}ms`);
});

test('stateDiagram keeps arrow text in descriptions and isolates authored start_1/done_1 IDs', () => {
  const input = `stateDiagram-v2
    state "Review" as start_1
    state "Archive" as done_1
    start_1 : waiting for A --> B
    [*] --> A
    A --> start_1
    start_1 --> done_1
    done_1 --> [*]`;
  const parsed = parseMermaidToArchify(input);
  assert.equal(parsed.ok, true);
  const startAuthored = parsed.diagram.states.find((s) => s.label === 'Review');
  const doneAuthored = parsed.diagram.states.find((s) => s.label === 'Archive');
  const startPseudo = parsed.diagram.states.find((s) => s.type === 'start' && s.label === 'Start');
  const endPseudo = parsed.diagram.states.find((s) => s.label === 'End');
  assert.ok(startAuthored && doneAuthored && startPseudo && endPseudo);
  assert.notEqual(startAuthored.id, startPseudo.id);
  assert.notEqual(doneAuthored.id, endPseudo.id);
  assert.equal(startAuthored.sublabel, 'waiting for A --> B');
});

test('flowchart RL propagates bumped slots across parallel starts and bounds DP within 10 steps', () => {
  const rl = parseMermaidToArchify('flowchart RL\n  A --> B\n  C');
  assert.equal(rl.ok, true);
  assert.equal(rl.diagram.layout, undefined);
  const rlNodes = Object.fromEntries(rl.diagram.nodes.map((n) => [n.id, n]));
  assert.ok(rlNodes.A.col > rlNodes.B.col);

  // Main path has 4 normal steps (score 44); long exception detour has 11 exception steps (only 9 fit in <=10 cutoff -> score 11+9*1=20).
  const detour = parseMermaidToArchify(`flowchart LR
    subgraph Main[Main Flow]
      S1 --> S2 --> S3 --> S4
    end
    subgraph Retry[Retry Exception]
      S1 --> E1 --> E2 --> E3 --> E4 --> E5 --> E6 --> E7 --> E8 --> E9 --> E10 --> E11 --> S4
    end`);
  assert.equal(detour.ok, true);
  assert.deepEqual(detour.diagram.mainPath, ['S1', 'S2', 'S3', 'S4']);
});

test('flowchart supports compact labeled arrows, asymmetric &, bidirectional <--> and warns on subgraph edges', () => {
  const compact = parseMermaidToArchify('flowchart LR\n  A-- Retry --> B');
  assert.equal(compact.ok, true);
  assert.equal(compact.stats.nodes, 2);
  assert.ok(compact.diagram.edges.some((e) => e.from === 'A' && e.to === 'B' && e.label === 'Retry'));

  const asym = parseMermaidToArchify('flowchart LR\n  A>Sales & Support] --> B');
  assert.equal(asym.ok, true);
  assert.equal(asym.stats.nodes, 2);
  assert.equal(asym.diagram.nodes.find((n) => n.id === 'A')?.label, 'Sales & Support');

  const bidi = parseMermaidToArchify('flowchart LR\n  A <--> B');
  assert.equal(bidi.ok, true);
  assert.ok(bidi.diagram.edges.some((e) => e.from === 'A' && e.to === 'B'));
  assert.ok(bidi.diagram.edges.some((e) => e.from === 'B' && e.to === 'A'));

  const sgRef = parseMermaidToArchify('flowchart LR\n  subgraph Core\n    A --> B\n  end\n  Client --> Core');
  assert.equal(sgRef.ok, true);
  assert.ok(sgRef.warnings.some((w) => w.includes('subgraph "Core"')));
});

test('sequenceDiagram meets 480px minimum height and staggers nested block headers', () => {
  const shortSeq = parseMermaidToArchify('sequenceDiagram\n  A->>B: ping');
  assert.equal(shortSeq.ok, true);
  assert.ok(shortSeq.diagram.meta.viewBox[1] >= 480);

  const nested = parseMermaidToArchify(`sequenceDiagram
    alt outer
      loop inner
        A->>B: tick
      end
    end`);
  assert.equal(nested.ok, true);
  assert.equal(nested.diagram.segments.length, 2);
  assert.ok(Math.abs(nested.diagram.segments[0].from - nested.diagram.segments[1].from) >= 24);
  const nestedSvg = renderSequence(nested.diagram, { discoverFixes: false, template: '', qualityProfile: 'standard' });
  assert.match(nestedSvg, /<svg\b/);
});

test('flowchart ignores dashes inside asymmetric labels and starts cycle DFS from roots', () => {
  const asymDash = parseMermaidToArchify('flowchart LR\n  A>Sales-- Support] & B --> C');
  assert.equal(asymDash.ok, true);
  assert.equal(asymDash.stats.nodes, 3);
  assert.equal(asymDash.diagram.nodes.find((n) => n.id === 'A')?.label, 'Sales-- Support');
  assert.ok(asymDash.diagram.edges.some((e) => e.from === 'B' && e.to === 'C'));

  const bidi = parseMermaidToArchify('flowchart LR\n  B\n  Start --> A <--> B --> End');
  assert.equal(bidi.ok, true);
  assert.deepEqual(bidi.diagram.mainPath, ['Start', 'A', 'B', 'End']);
});

test('flowchart preserves quoted arrow text, unclamped propagated ranks, and truncation warnings', () => {
  const quoted = parseMermaidToArchify('flowchart LR\n  A -- "ready --> sent" --> B');
  assert.equal(quoted.ok, true);
  assert.equal(quoted.stats.nodes, 2);
  assert.ok(quoted.diagram.edges.some((e) => e.from === 'A' && e.to === 'B' && e.label === 'ready --> sent'));

  const chain = ['flowchart LR', '  subgraph One'];
  for (let i = 0; i < 10; i += 1) chain.push(`    N${i}`);
  chain.push('  end', '  subgraph Two', '    N9 --> N10', '  end');
  const unclamped = parseMermaidToArchify(chain.join('\n'));
  assert.equal(unclamped.ok, true);
  const n9 = unclamped.diagram.nodes.find((n) => n.id === 'N9');
  const n10 = unclamped.diagram.nodes.find((n) => n.id === 'N10');
  assert.ok(n10.col > n9.col, `expected N10.col (${n10.col}) > N9.col (${n9.col})`);

  const longSeq = parseMermaidToArchify(`sequenceDiagram\n  A->>B: ${'x'.repeat(50)}`);
  assert.equal(longSeq.ok, true);
  assert.ok(longSeq.warnings.some((w) => w.includes('shortened')));
});

test('flowchart handles contractions across chained links and stays linear on quoted undirected chains', () => {
  const contractions = parseMermaidToArchify("flowchart LR\n  A -- don't retry --> B -- can't skip --> C");
  assert.equal(contractions.ok, true);
  assert.equal(contractions.stats.nodes, 3);
  assert.equal(contractions.stats.edges, 2);
  assert.equal(contractions.diagram.edges[0].label, "don't retry");
  assert.equal(contractions.diagram.edges[1].label, "can't skip");

  const chainParts = ['N0'];
  for (let i = 1; i <= 40; i += 1) chainParts.push(`-- "label ${i}" --- N${i}`);
  const start = Date.now();
  const res = parseMermaidToArchify(`flowchart LR\n  ${chainParts.join(' ')}`);
  const elapsed = Date.now() - start;
  assert.equal(res.ok, true);
  assert.ok(elapsed < 200, `quoted undirected chain took ${elapsed}ms`);
});

test('flowchart preserves literal apostrophes across chains and isolates synthetic <--> reverse edges', () => {
  const apostrophe = parseMermaidToArchify("flowchart LR\n  A -- '24 report --> B -- '25' --> C");
  assert.equal(apostrophe.ok, true);
  assert.equal(apostrophe.stats.nodes, 3);
  assert.equal(apostrophe.stats.edges, 2);
  assert.equal(apostrophe.diagram.edges[0].label, "'24 report");
  assert.equal(apostrophe.diagram.edges[1].label, '25');

  const downstreamNodeApostrophe = parseMermaidToArchify("flowchart LR\n  A -- '24 report --> B[Customers' reports] --> C");
  assert.equal(downstreamNodeApostrophe.ok, true);
  assert.equal(downstreamNodeApostrophe.stats.nodes, 3);
  assert.equal(downstreamNodeApostrophe.stats.edges, 2);
  assert.equal(downstreamNodeApostrophe.diagram.edges[0].from, 'A');
  assert.equal(downstreamNodeApostrophe.diagram.edges[0].to, 'B');
  assert.equal(downstreamNodeApostrophe.diagram.edges[0].label, "'24 report");
  assert.equal(downstreamNodeApostrophe.diagram.edges[1].from, 'B');
  assert.equal(downstreamNodeApostrophe.diagram.edges[1].to, 'C');

  const downstreamPipeApostrophe = parseMermaidToArchify("flowchart LR\n  A -- '24 report --> B -->|customers' reports| C --> D");
  assert.equal(downstreamPipeApostrophe.ok, true);
  assert.equal(downstreamPipeApostrophe.stats.nodes, 4);
  assert.equal(downstreamPipeApostrophe.stats.edges, 3);
  assert.equal(downstreamPipeApostrophe.diagram.edges[0].to, 'B');
  assert.equal(downstreamPipeApostrophe.diagram.edges[1].label, "customers' reports");
  assert.equal(downstreamPipeApostrophe.diagram.edges[2].to, 'D');

  const doubleQuotedArrow = parseMermaidToArchify('flowchart LR\n  A -- "ready --> sent" via API --> B');
  assert.equal(doubleQuotedArrow.ok, true);
  assert.equal(doubleQuotedArrow.stats.nodes, 2);
  assert.equal(doubleQuotedArrow.stats.edges, 1);
  assert.equal(doubleQuotedArrow.diagram.edges[0].label, '"ready --> sent" via API');

  const doubleQuotedPipe = parseMermaidToArchify('flowchart LR\n  A -- "a|b" --> B');
  assert.equal(doubleQuotedPipe.ok, true);
  assert.equal(doubleQuotedPipe.stats.nodes, 2);
  assert.equal(doubleQuotedPipe.diagram.edges[0].label, 'a|b');

  const bidi = parseMermaidToArchify('flowchart LR\n  C\n  A --> B --> C\n  A <--> C');
  assert.equal(bidi.ok, true);
  assert.deepEqual(bidi.diagram.mainPath, ['A', 'B', 'C']);
  const bc = bidi.diagram.edges.find((e) => e.from === 'B' && e.to === 'C');
  assert.ok(bc);
  assert.notEqual(bc.role, 'return');
  assert.notEqual(bc.variant, 'dashed');
  assert.ok(bidi.diagram.edges.some((e) => e.from === 'A' && e.to === 'C'));
  assert.ok(bidi.diagram.edges.some((e) => e.from === 'C' && e.to === 'A'));
  assert.equal(bidi.diagram.edges.every((e) => !('_isReverseEdge' in e)), true);

  const rlBidi = parseMermaidToArchify('flowchart RL\n  A <--> B');
  assert.equal(rlBidi.ok, true);
  assert.equal(rlBidi.diagram.layout, undefined);
  assert.ok(rlBidi.diagram.nodes.find((n) => n.id === 'A').col > rlBidi.diagram.nodes.find((n) => n.id === 'B').col);
  assert.ok(rlBidi.diagram.edges.some((e) => e.from === 'A' && e.to === 'B'));
  assert.ok(rlBidi.diagram.edges.some((e) => e.from === 'B' && e.to === 'A'));
});

test('flowchart rejects trailing, leading, and consecutive incomplete arrows', () => {
  const trailing = parseMermaidToArchify('flowchart LR\n  A --> B -->');
  assert.equal(trailing.ok, false);
  assert.equal(trailing.code, 'INCOMPLETE_EDGE');
  assert.equal(trailing.line, 2);

  const leading = parseMermaidToArchify('flowchart LR\n  --> B');
  assert.equal(leading.ok, false);
  assert.equal(leading.code, 'INCOMPLETE_EDGE');

  const consecutive = parseMermaidToArchify('flowchart LR\n  A --> --> B');
  assert.equal(consecutive.ok, false);
  assert.equal(consecutive.code, 'INCOMPLETE_EDGE');

  const unparsableSource = parseMermaidToArchify('flowchart LR\n  ? --> B');
  assert.equal(unparsableSource.ok, false);
  assert.equal(unparsableSource.code, 'INCOMPLETE_EDGE');
  assert.equal(unparsableSource.line, 2);

  // Valid Unicode identifiers (e.g. Katakana/Hangul/accented Latin) must parse cleanly.
  const unicodeFlow = parseMermaidToArchify('flowchart LR\n  A --> B\n  ログイン --> C');
  assert.equal(unicodeFlow.ok, true);
  assert.equal(unicodeFlow.stats.edges, 2);
  assert.equal(unicodeFlow.diagram.nodes.some((n) => n.label === 'ログイン'), true);

  // Dotted Unicode IDs must stay distinct nodes rather than collapsing onto their prefix.
  const dottedFlow = parseMermaidToArchify('flowchart LR\n  ログイン.api[Login API] --> ログイン.db[Login DB]');
  assert.equal(dottedFlow.ok, true);
  assert.equal(dottedFlow.stats.nodes, 2);
  assert.equal(dottedFlow.stats.edges, 1);
  assert.notEqual(dottedFlow.diagram.edges[0].from, dottedFlow.diagram.edges[0].to);
  assert.deepEqual(
    dottedFlow.diagram.nodes.map((n) => n.label),
    ['Login API', 'Login DB'],
  );
  const dottedRendered = compileWorkflow({ workflow: dottedFlow.diagram, qualityProfile: 'standard' });
  assert.equal(dottedRendered.ok, true, dottedRendered.error);

  // Unsupported identifier suffix must fail instead of silently truncating to the prefix.
  const badSuffix = parseMermaidToArchify('flowchart LR\n  A@bad --> B');
  assert.equal(badSuffix.ok, false);
  assert.equal(badSuffix.code, 'INCOMPLETE_EDGE');

  // Grouped edges and standalone declarations with unsupported @{ ... } properties must fail instead of silently dropping nodes.
  const groupedProps = parseMermaidToArchify('flowchart LR\n  A@{ shape: rect } & B --> C');
  assert.equal(groupedProps.ok, false);
  assert.equal(groupedProps.code, 'INCOMPLETE_EDGE');
  assert.equal(groupedProps.line, 2);

  const standaloneProps = parseMermaidToArchify('flowchart LR\n  A@{ shape: rect }\n  B --> C');
  assert.equal(standaloneProps.ok, false);
  assert.equal(standaloneProps.code, 'UNSUPPORTED_SYNTAX');
  assert.equal(standaloneProps.line, 2);

  // Extended solid arrows (--->, ---->) normalize cleanly to directed edges.
  const longArrow = parseMermaidToArchify('flowchart LR\n  A --->|ready| B ----> C');
  assert.equal(longArrow.ok, true);
  assert.equal(longArrow.stats.nodes, 3);
  assert.equal(longArrow.stats.edges, 2);
  assert.equal(longArrow.diagram.edges[0].from, 'A');
  assert.equal(longArrow.diagram.edges[0].to, 'B');
  assert.equal(longArrow.diagram.edges[0].label, 'ready');
  assert.equal(longArrow.diagram.edges[1].from, 'B');
  assert.equal(longArrow.diagram.edges[1].to, 'C');

  // Multiline accDescr { ... } blocks are consumed as one omitted annotation without blocking later edges.
  const accDescrFlow = parseMermaidToArchify(`flowchart LR
    accDescr {
      Orders wait for approval.
    }
    A --> B`);
  assert.equal(accDescrFlow.ok, true);
  assert.equal(accDescrFlow.stats.edges, 1);
  assert.equal(accDescrFlow.report.omittedAnnotations.length, 1);
  assert.equal(accDescrFlow.report.omittedAnnotations[0].kind, 'accessibility');

  // Multiline quoted Markdown node labels assemble cleanly while unterminated labels still fail.
  const multilineLabel = parseMermaidToArchify('flowchart LR\n  A["`Order received\nAwait approval`"]\n  A --> B');
  assert.equal(multilineLabel.ok, true);
  assert.equal(multilineLabel.stats.edges, 1);
  assert.match(multilineLabel.diagram.nodes.find((n) => n.id === 'A')?.label || '', /Order received/);
  assert.match(multilineLabel.diagram.nodes.find((n) => n.id === 'A')?.label || '', /Await approval/);

  const unterminated = parseMermaidToArchify('flowchart LR\n  A["unclosed label\n  A --> B');
  assert.equal(unterminated.ok, false);
  assert.equal(unterminated.code, 'UNSUPPORTED_SYNTAX');
  assert.equal(unterminated.line, 2);

  // Unclosed multiline label ending with ']' must still fail at opening line.
  const unterminatedBracket = parseMermaidToArchify('flowchart LR\n  A["First line\nsecond line]');
  assert.equal(unterminatedBracket.ok, false);
  assert.equal(unterminatedBracket.code, 'UNSUPPORTED_SYNTAX');
  assert.equal(unterminatedBracket.line, 2);

  // Lone double quote and literal '{' inside accDescr must not swallow following edges.
  const quotedAcc = parseMermaidToArchify('flowchart LR\n  A --> B\n  accDescr { The label contains a " character. }\n  B --> C');
  assert.equal(quotedAcc.ok, true);
  assert.equal(quotedAcc.stats.edges, 2);

  const braceAcc = parseMermaidToArchify('flowchart LR\n  A --> B\n  accDescr {\n    Type { to open the menu.\n  }\n  B --> C');
  assert.equal(braceAcc.ok, true);
  assert.equal(braceAcc.stats.edges, 2);

  // Literal '%%' inside multiline quoted label must survive while real comments outside quotes are stripped.
  const pctLabel = parseMermaidToArchify('flowchart LR\n  A["Progress\n50%% complete\nRemaining"] %% real comment\n  A --> B');
  assert.equal(pctLabel.ok, true);
  assert.equal(pctLabel.diagram.nodes.find((n) => n.id === 'A')?.label, 'Progress 50%% complete Remaining');
  assert.equal(pctLabel.stats.edges, 1);

  // Single-quoted labels preserve literal '%%' and '"' without triggering comments or multiline mode.
  const singleQuotePct = parseMermaidToArchify("flowchart LR\n  A['50%% complete'] --> B\n  C['Need \"character'] --> D\n  E['Rollout (50%% complete)'] --> F");
  assert.equal(singleQuotePct.ok, true);
  assert.equal(singleQuotePct.stats.edges, 3);
  assert.equal(singleQuotePct.diagram.nodes.find((n) => n.id === 'A')?.label, '50%% complete');
  assert.equal(singleQuotePct.diagram.nodes.find((n) => n.id === 'C')?.label, 'Need "character');
  assert.equal(singleQuotePct.diagram.nodes.find((n) => n.id === 'E')?.label, 'Rollout (50%% complete)');

  // Adjacent comment right after closing single quote on subgraph title must preserve '%%' inside title.
  const sgComment = parseMermaidToArchify("flowchart LR\n  subgraph '50%% complete'%% notes\n    A --> B\n  end");
  assert.equal(sgComment.ok, true);
  assert.equal(sgComment.diagram.lanes[0].label, '50%% complete');

  // Leading apostrophes in edge labels must not hide trailing comments or later multiline double-quoted labels.
  const apoComment = parseMermaidToArchify("flowchart LR\n  A -- '24 report --> B[Done] %% see [ticket]");
  assert.equal(apoComment.ok, true);
  assert.equal(apoComment.diagram.nodes.find((n) => n.id === 'B')?.label, 'Done');
  const apoMultiline = parseMermaidToArchify("flowchart LR\n  A -- '24 report --> B[\"First line\nSecond line\"]\n  B --> C");
  assert.equal(apoMultiline.ok, true);
  assert.equal(apoMultiline.stats.edges, 2);
  assert.equal(apoMultiline.diagram.nodes.find((n) => n.id === 'B')?.label, 'First line Second line');
});

test('flowchart parses compact undirected edges C---D without fabricating node C---D', () => {
  const parsed = parseMermaidToArchify('flowchart LR\n  A --> B --> C\n  C---D');
  assert.equal(parsed.ok, true);
  const nodeIds = parsed.diagram.nodes.map((n) => n.id);
  assert.deepEqual(nodeIds.sort(), ['A', 'B', 'C', 'D']);
  assert.ok(parsed.diagram.edges.some((e) => e.from === 'C' && e.to === 'D'));
  assert.equal(parsed.report.undirectedEdges, 1);
  assert.equal(parsed.report.isLossy, true);
  assert.ok(parsed.warnings.some((w) => w.includes('undirected')));
  const rendered = compileWorkflow({ workflow: parsed.diagram, qualityProfile: 'standard' });
  assert.equal(rendered.ok, true, rendered.error);
});

test('distinct long labels ending in authorized vs rejected are disambiguated and preserved in detail', () => {
  const okLabel = 'allow the payment only when the risk check is authorized';
  const denyLabel = 'allow the payment only when the risk check is rejected';
  const parsed = parseMermaidToArchify(`flowchart LR
    Risk -->|${okLabel}| Approved
    Risk -->|${denyLabel}| Denied`);
  assert.equal(parsed.ok, true);
  const approvedEdge = parsed.diagram.edges.find((e) => e.to === 'Approved');
  const deniedEdge = parsed.diagram.edges.find((e) => e.to === 'Denied');
  assert.ok(approvedEdge && deniedEdge);
  assert.notEqual(approvedEdge.label, deniedEdge.label, 'colliding truncated labels must be disambiguated');
  assert.match(approvedEdge.label, /authorized/);
  assert.match(deniedEdge.label, /rejected/);
  assert.equal(approvedEdge.detail, okLabel);
  assert.equal(deniedEdge.detail, denyLabel);
  assert.equal(parsed.report.shortenedLabels.length, 2);
  assert.ok(parsed.report.shortenedLabels.every((entry) => entry.disambiguated === true));
  assert.equal(parsed.report.isLossy, true);
  assert.ok(parsed.warnings.some((w) => w.includes('disambiguated')));
  const rendered = compileWorkflow({ workflow: parsed.diagram, qualityProfile: 'standard' });
  assert.equal(rendered.ok, true, rendered.error);

  // Also ensure distinct long node labels are never collapsed silently.
  const longNodeA = 'process the incoming settlement batch when verification passes';
  const longNodeB = 'process the incoming settlement batch when verification fails';
  const nodeParsed = parseMermaidToArchify(`flowchart LR
    A["${longNodeA}"] --> B["${longNodeB}"]`);
  assert.equal(nodeParsed.ok, true);
  const nA = nodeParsed.diagram.nodes.find((n) => n.id === 'A');
  const nB = nodeParsed.diagram.nodes.find((n) => n.id === 'B');
  assert.notEqual(nA.label, nB.label);
  assert.equal(nA.detail, longNodeA);
  assert.equal(nB.detail, longNodeB);

  // Colliding swimlane labels must disambiguate WITHOUT adding schema-forbidden `detail` to lanes.
  const laneParsed = parseMermaidToArchify(`flowchart LR
    subgraph L1["Payments processing for verified transactions approved"]
      A[Start]
    end
    subgraph L2["Payments processing for verified transactions declined"]
      B[Stop]
    end
    A --> B`);
  assert.equal(laneParsed.ok, true);
  assert.notEqual(laneParsed.diagram.lanes[0].label, laneParsed.diagram.lanes[1].label);
  assert.equal(laneParsed.diagram.lanes.every((l) => !('detail' in l)), true);
  const laneRendered = compileWorkflow({ workflow: laneParsed.diagram, qualityProfile: 'standard' });
  assert.equal(laneRendered.ok, true, laneRendered.error);

  // Cross-group collisions (North/South x approved/rejected) must stay globally unique.
  const crossLabels = [
    'Request payment after North America manual verification is approved by the settlement team',
    'Request payment after North America manual verification is rejected by the settlement team',
    'Request payment after South America manual verification is approved by the settlement team',
    'Request payment after South America manual verification is rejected by the settlement team',
  ];
  const crossParsed = parseMermaidToArchify(`flowchart LR
    S -->|${crossLabels[0]}| T1
    S -->|${crossLabels[1]}| T2
    S -->|${crossLabels[2]}| T3
    S -->|${crossLabels[3]}| T4`);
  assert.equal(crossParsed.ok, true);
  const crossDisplay = crossParsed.diagram.edges.map((e) => e.label);
  assert.equal(new Set(crossDisplay).size, 4, `expected 4 distinct labels, got: ${JSON.stringify(crossDisplay)}`);
  assert.deepEqual(
    crossParsed.diagram.edges.map((e) => e.detail),
    crossLabels,
  );
  const crossRendered = compileWorkflow({ workflow: crossParsed.diagram, qualityProfile: 'standard' });
  assert.equal(crossRendered.ok, true, crossRendered.error);
});

test('stateDiagram alias does not erase shortened description detail', () => {
  const longDesc = 'A long description for the payment state';
  const parsed = parseMermaidToArchify(`stateDiagram-v2
    A : ${longDesc}
    state "Payment confirmation" as A
    A --> B`);
  assert.equal(parsed.ok, true);
  const stateA = parsed.diagram.states.find((s) => s.id === 'A');
  assert.ok(stateA);
  assert.equal(stateA.label, 'Payment confirmation');
  assert.equal(stateA.sublabel.endsWith('…'), true);
  assert.equal(stateA.detail, longDesc);
});

test('sequenceDiagram disambiguation updates existing report entries without duplicating by y', () => {
  const m1 = 'allow the payment transfer only when the compliance review is authorized';
  const m2 = 'allow the payment transfer only when the compliance review is rejected';
  const parsed = parseMermaidToArchify(`sequenceDiagram
    A->>B: ${m1}
    B-->>A: ${m2}`);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.diagram.messages.length, 2);
  assert.notEqual(parsed.diagram.messages[0].label, parsed.diagram.messages[1].label);
  assert.equal(parsed.diagram.messages.every((m) => !('_reportId' in m)), true);
  assert.equal(parsed.report.shortenedLabels.length, 2);
  assert.ok(parsed.report.shortenedLabels.every((r) => r.disambiguated === true));
  assert.deepEqual(
    parsed.report.shortenedLabels.map((r) => r.displayed),
    parsed.diagram.messages.map((m) => m.label),
  );
});

test('conversion report tracks preserved counts, transformed directions, and omitted annotations', () => {
  const parsed = parseMermaidToArchify(`flowchart TD
    A[Start] --> B[End]
    classDef custom fill:#f00
    click A callback`);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.report.preserved, { nodes: 2, edges: 1, lanes: 1 });
  assert.equal(parsed.report.transformedDirections.length, 1);
  assert.equal(parsed.report.transformedDirections[0].from, 'TD');
  assert.equal(parsed.report.transformedDirections[0].to, 'LR');
  assert.equal(parsed.report.omittedAnnotations.length, 2);
  assert.equal(parsed.report.isLossy, true);
});

test('parser enforces source size and expanded-topology budgets cleanly', () => {
  const oversized = `flowchart LR\n  A --> B\n${' '.repeat(PARSER_LIMITS.maxSourceChars)}`;
  const sizeErr = parseMermaidToArchify(oversized);
  assert.equal(sizeErr.ok, false);
  assert.equal(sizeErr.code, 'INPUT_TOO_LARGE');

  const lhs = Array.from({ length: 16 }, (_, i) => `L${i}`).join(' & ');
  const rhs = Array.from({ length: 16 }, (_, i) => `R${i}`).join(' & ');
  const fanoutErr = parseMermaidToArchify(`flowchart LR\n  ${lhs} --> ${rhs}`);
  assert.equal(fanoutErr.ok, false);
  assert.equal(fanoutErr.code, 'TOPOLOGY_BUDGET_EXCEEDED');
});

test('mermaid-share roundtrips state via #v1: fragments, handles CJK, and rejects corrupt/oversized input', async () => {
  assert.equal(slugifyTitle('Checkout Retry v2!'), 'checkout-retry-v2');
  assert.equal(slugifyTitle('纯中文标题'), 'mermaid-diagram');

  const payload = {
    v: 1,
    source: 'flowchart LR\n  用户([浏览器]) -->|请求| 网关[API 网关]',
    preset: 'sketch',
    theme: 'light',
    title: 'Checkout Flow',
  };

  const encoded = await encodeShareFragment(payload);
  assert.equal(encoded.ok, true);
  assert.match(encoded.fragment, /^#v1:[zu]\./);
  assert.ok(encoded.fragment.length <= MAX_SHARE_FRAGMENT_CHARS);

  const decoded = await decodeShareFragment(encoded.fragment);
  assert.equal(decoded.ok, true);
  assert.deepEqual(decoded.state, payload);

  const syncEncoded = encodeShareFragmentSync(payload);
  assert.equal(syncEncoded.ok, true);
  assert.match(syncEncoded.fragment, /^#v1:u\./);
  const syncDecoded = await decodeShareFragment(syncEncoded.fragment);
  assert.equal(syncDecoded.ok, true);
  assert.deepEqual(syncDecoded.state, payload);

  const url = buildShareUrl(ARCHIFY_EDITOR_URL, encoded.fragment);
  assert.ok(url.startsWith(`${ARCHIFY_EDITOR_URL}#v1:`));
  const md = buildReadmeMarkdown({ title: 'Checkout [Prod]', shareUrl: url });
  assert.equal(
    md,
    `[![Checkout \\[Prod\\]](docs/archify-checkout-prod.svg)](${url})\n\n[Edit this diagram in Archify](${url})`,
  );

  // Corrupt inputs must never throw.
  for (const bad of ['', '#other', '#v1:', '#v1:u.!!!', '#v1:x.AAAA', '#v1:z.AAAA', '#v1:u.e30', '#v1:u.eyJ2IjoyLCJzb3VyY2UiOiJmbG93Y2hhcnQgTFIgQTotLT5CIn0']) {
    const res = await decodeShareFragment(bad);
    assert.equal(res.ok, false, `expected failure for ${bad}`);
  }

  // Oversized source rejected cleanly.
  const tooBig = await encodeShareFragment({ v: 1, source: 'A'.repeat(MAX_SHARE_SOURCE_CHARS + 10) });
  assert.equal(tooBig.ok, false);
  assert.equal(tooBig.code, 'TOO_LARGE');

  // Decompression bomb rejected before allocating beyond MAX_SHARE_DECODED_BYTES.
  const hugeJson = JSON.stringify({ v: 1, source: 'flowchart LR\n  ' + 'A'.repeat(160_000) });
  const cs = new CompressionStream('deflate-raw');
  const writer = cs.writable.getWriter();
  await writer.write(new TextEncoder().encode(hugeJson));
  await writer.close();
  const reader = cs.readable.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    chunks.push(value);
    total += value.byteLength;
  }
  const merged = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) { merged.set(c, off); off += c.byteLength; }
  const b64 = Buffer.from(merged).toString('base64url');
  const bombRes = await decodeShareFragment(`#v1:z.${b64}`);
  assert.equal(bombRes.ok, false);
  assert.equal(bombRes.code, 'DECOMPRESSED_TOO_LARGE');
});

test('flowchart rejects unclosed accDescr block instead of silently dropping remaining edges', () => {
  const res = parseMermaidToArchify('flowchart LR\n  A --> B\n  accDescr {\n  B --> C');
  assert.equal(res.ok, false);
  assert.equal(res.code, 'UNSUPPORTED_SYNTAX');
  assert.equal(res.line, 3);
  assert.match(res.error, /unterminated accDescr/i);
});

test('flowchart preserves single-quoted inline labels containing literal arrows and contractions', () => {
  const literalArrow = parseMermaidToArchify("flowchart LR\n  A -- 'ready --> sent' --> B");
  assert.equal(literalArrow.ok, true);
  assert.equal(literalArrow.stats.nodes, 2);
  assert.equal(literalArrow.stats.edges, 1);
  assert.equal(literalArrow.diagram.edges[0].label, 'ready --> sent');

  const withContraction = parseMermaidToArchify("flowchart LR\n  A -- 'it's --> ok' --> B");
  assert.equal(withContraction.ok, true);
  assert.equal(withContraction.stats.nodes, 2);
  assert.equal(withContraction.stats.edges, 1);
  assert.equal(withContraction.diagram.edges[0].label, "it's --> ok");

  const withEscaped = parseMermaidToArchify("flowchart LR\n  A -- 'it\\'s --> ok' --> B");
  assert.equal(withEscaped.ok, true);
  assert.equal(withEscaped.stats.edges, 1);
  assert.equal(withEscaped.diagram.edges[0].label, "it's --> ok");

  const yearAndPossessiveChain = parseMermaidToArchify("flowchart LR\n  A -- Q4 '24 --> B -- match peers' --> C");
  assert.equal(yearAndPossessiveChain.ok, true);
  assert.equal(yearAndPossessiveChain.stats.nodes, 3);
  assert.equal(yearAndPossessiveChain.stats.edges, 2);
  assert.equal(yearAndPossessiveChain.diagram.edges[0].from, 'A');
  assert.equal(yearAndPossessiveChain.diagram.edges[0].to, 'B');
  assert.equal(yearAndPossessiveChain.diagram.edges[0].label, "Q4 '24");
  assert.equal(yearAndPossessiveChain.diagram.edges[1].from, 'B');
  assert.equal(yearAndPossessiveChain.diagram.edges[1].to, 'C');
  assert.equal(yearAndPossessiveChain.diagram.edges[1].label, "match peers'");

  const leadingYearAndPossessive = parseMermaidToArchify("flowchart LR\n  A -- '24 --> B -- match peers' --> C");
  assert.equal(leadingYearAndPossessive.ok, true);
  assert.equal(leadingYearAndPossessive.stats.nodes, 3);
  assert.equal(leadingYearAndPossessive.stats.edges, 2);
  assert.equal(leadingYearAndPossessive.diagram.edges[0].label, "'24");
  assert.equal(leadingYearAndPossessive.diagram.edges[1].label, "match peers'");

  const quotedWithArrowAndOpener = parseMermaidToArchify("flowchart LR\n  A -- 'A --> B -- retry' --> C");
  assert.equal(quotedWithArrowAndOpener.ok, true);
  assert.equal(quotedWithArrowAndOpener.stats.nodes, 2);
  assert.equal(quotedWithArrowAndOpener.stats.edges, 1);
  assert.equal(quotedWithArrowAndOpener.diagram.edges[0].label, 'A --> B -- retry');

  const prefixedQuotedArrow = parseMermaidToArchify("flowchart LR\n  A -- replay 'queued --> sent' --> B");
  assert.equal(prefixedQuotedArrow.ok, true);
  assert.equal(prefixedQuotedArrow.stats.nodes, 2);
  assert.equal(prefixedQuotedArrow.stats.edges, 1);
  assert.equal(prefixedQuotedArrow.diagram.edges[0].label, "replay 'queued --> sent'");
});

test('sequence honors titleOverride while keeping source title by default', () => {
  const source = 'sequenceDiagram\n  title Source Sequence Title\n  Client->>API: POST /login';
  const defaultRes = parseMermaidToArchify(source, { title: 'Preset Fallback' });
  assert.equal(defaultRes.ok, true);
  assert.equal(defaultRes.diagram.meta.title, 'Source Sequence Title');

  const overrideRes = parseMermaidToArchify(source, { title: 'Customer login', titleOverride: true });
  assert.equal(overrideRes.ok, true);
  assert.equal(overrideRes.diagram.meta.title, 'Customer login');
});

test('mermaid-share preserves optional titleOverride boolean', async () => {
  const withoutOverride = await encodeShareFragment({
    v: 1,
    source: 'sequenceDiagram\n  title Auth\n  Client->>API: POST /login',
    title: 'OAuth 2.0 Sequence',
  });
  assert.equal(withoutOverride.ok, true);
  const decodedWithout = await decodeShareFragment(withoutOverride.fragment);
  assert.equal(decodedWithout.ok, true);
  assert.equal(decodedWithout.state.title, 'OAuth 2.0 Sequence');
  assert.equal(decodedWithout.state.titleOverride, undefined);

  const withFalse = await encodeShareFragment({
    v: 1,
    source: 'sequenceDiagram\n  title Auth\n  Client->>API: POST /login',
    title: 'OAuth 2.0 Sequence',
    titleOverride: false,
  });
  assert.equal(withFalse.ok, true);
  const decodedFalse = await decodeShareFragment(withFalse.fragment);
  assert.equal(decodedFalse.ok, true);
  assert.equal(decodedFalse.state.title, 'OAuth 2.0 Sequence');
  assert.equal(decodedFalse.state.titleOverride, false);

  const withOverride = await encodeShareFragment({
    v: 1,
    source: 'sequenceDiagram\n  title Auth\n  Client->>API: POST /login',
    title: 'Customer login',
    titleOverride: true,
  });
  assert.equal(withOverride.ok, true);
  const decodedWith = await decodeShareFragment(withOverride.fragment);
  assert.equal(decodedWith.ok, true);
  assert.equal(decodedWith.state.title, 'Customer login');
  assert.equal(decodedWith.state.titleOverride, true);
});

test('flowchart clears provisional shortened label when node receives short explicit label', () => {
  const longId = 'very_long_provisional_service_identifier_node';
  const res = parseMermaidToArchify(`flowchart LR\n  ${longId} --> B\n  ${longId}[API]`);
  assert.equal(res.ok, true);
  const node = res.diagram.nodes.find((n) => n.label === 'API');
  assert.ok(node);
  assert.equal(res.report.shortenedLabels.length, 0);
  assert.equal(res.report.isLossy, false);
});

test('stateDiagram records skipped accTitle and accDescr as omitted annotations', () => {
  const res = parseMermaidToArchify('stateDiagram-v2\n  accTitle: Release states\n  accDescr: Tracks release lifecycle\n  A --> B');
  assert.equal(res.ok, true);
  assert.equal(res.report.omittedAnnotations.length, 2);
  assert.equal(res.report.omittedAnnotations.every((a) => a.kind === 'accessibility'), true);
  assert.equal(res.report.isLossy, true);
});

test('erDiagram converts entities, attributes, crow-foot cardinalities, FK refs, and non-identifying links', () => {
  const source = `erDiagram
    title Billing Schema
    direction LR
    accTitle: Billing ER
    ORG {
      uuid id PK
      string name UK
    }
    USER {
      uuid id PK
      uuid org_id FK "references ORG.id"
      uuid mystery_id FK
      string email UK
      string email UK
      decimal(10,2) balance
    }
    EMPTY_LOG {}
    "ORDER ITEM" {
      uuid order_id PK
    }
    ORG ||--o{ USER : employs
    USER |o..}| "ORDER ITEM" : drafts
    USER ||--o{ USER : manages`;
  const res = parseMermaidToArchify(source);
  assert.equal(res.ok, true);
  assert.equal(res.diagramType, 'erd');
  assert.equal(res.diagram.meta.title, 'Billing Schema');
  assert.equal(res.stats.entities, 4);
  assert.equal(res.stats.relationships, 2);
  assertSchemaValid(validateErdSchema, res.diagram, 'erDiagram-full');

  const user = res.diagram.entities.find((e) => e.id === 'USER');
  assert.ok(user);
  assert.equal(user.attributes.find((a) => a.name === 'org_id')?.key, 'fk');
  assert.equal(user.attributes.find((a) => a.name === 'org_id')?.references, 'ORG.id');
  assert.equal(user.attributes.find((a) => a.name === 'mystery_id')?.key, undefined);
  assert.equal(user.attributes.filter((a) => a.name === 'email').length, 1);

  const employs = res.diagram.relationships.find((r) => r.from === 'ORG' && r.to === 'USER');
  assert.equal(employs?.fromCardinality, 'one');
  assert.equal(employs?.fromOptional, undefined);
  assert.equal(employs?.toCardinality, 'many');
  assert.equal(employs?.toOptional, true);

  const drafts = res.diagram.relationships.find((r) => r.from === 'USER' && r.to === 'ORDER_ITEM');
  assert.equal(drafts?.fromCardinality, 'one');
  assert.equal(drafts?.fromOptional, true);
  assert.equal(drafts?.toCardinality, 'many');
  assert.equal(drafts?.toOptional, undefined);
  assert.equal(drafts?.identifying, false);
  assert.equal(drafts?.variant, 'dashed');

  assert.ok(res.warnings.some((w) => w.includes('self-referencing')));
  assert.ok(res.warnings.some((w) => w.includes('mystery_id')));
  assert.ok(res.warnings.some((w) => w.includes('duplicate attribute')));

  const compiled = compileErd(res.diagram, { template: '', discoverFixes: false });
  compiled.validate();
  assert.match(compiled.renderSvg(), /<svg\b/);
});

test('erDiagram handles empty, unterminated blocks, and titleOverride', () => {
  const empty = parseMermaidToArchify('erDiagram\n  %% empty');
  assert.equal(empty.ok, false);
  assert.equal(empty.code, 'EMPTY_ERD');

  const unterm = parseMermaidToArchify('erDiagram\n  USER {\n    uuid id PK');
  assert.equal(unterm.ok, false);
  assert.equal(unterm.code, 'UNSUPPORTED_SYNTAX');

  const titled = parseMermaidToArchify('erDiagram\n  title Source ER\n  A ||--|| B : links', {
    title: 'Override ER',
    titleOverride: true,
  });
  assert.equal(titled.ok, true);
  assert.equal(titled.diagram.meta.title, 'Override ER');
  assertSchemaValid(validateErdSchema, titled.diagram, 'erDiagram-title-override');
});

test('classDiagram converts stereotypes, members, all 6 relationship kinds, and semantic guards', () => {
  const source = `classDiagram
    title Domain Model
    namespace Billing {
      class Payable {
        <<interface>>
        +charge(amount: number) Receipt
      }
      class BaseAccount {
        <<abstract>>
        #String id
        +validate()* boolean
        +count$ number
      }
      class Status {
        <<enum>>
        ACTIVE
        CLOSED
      }
    }
    class Wallet {
      -balance: number
      +topUp(amount: number): void
    }
    class Ledger {
      +record(entry)
    }
    class Box~T~ {
      +value: T
    }
    Payable <|.. BaseAccount : implements
    BaseAccount <|-- Wallet : extends
    Wallet *-- Ledger : owns
    Ledger o-- Status : tracks
    Wallet "1" --> "*" Box~T~ : holds
    BaseAccount ..> Status : checks
    Wallet --> Wallet : self
    BaseAccount --|> Payable : promote
    Wallet ..|> ImplicitPort : autoInterface`;
  const res = parseMermaidToArchify(source);
  assert.equal(res.ok, true);
  assert.equal(res.diagramType, 'class');
  assert.equal(res.diagram.meta.title, 'Domain Model');
  assertSchemaValid(validateClassSchema, res.diagram, 'classDiagram-full');

  const byId = Object.fromEntries(res.diagram.types.map((t) => [t.id, t]));
  assert.equal(byId.Payable.kind, 'interface');
  assert.equal(byId.Payable.sublabel, 'Billing');
  assert.equal(byId.BaseAccount.kind, 'abstract');
  assert.equal(byId.Status.kind, 'enum');
  assert.equal(byId.Box_T.label, 'Box<T>');
  assert.equal(byId.ImplicitPort.kind, 'interface');

  const validateMethod = byId.BaseAccount.methods.find((m) => m.name === 'validate');
  assert.equal(validateMethod?.abstract, true);
  assert.equal(validateMethod?.returns, 'boolean');
  assert.equal(byId.BaseAccount.attributes.find((a) => a.name === 'count')?.static, true);
  assert.equal(byId.Wallet.attributes.find((a) => a.name === 'balance')?.visibility, 'private');

  assert.ok(res.diagram.relationships.some((r) => r.from === 'BaseAccount' && r.to === 'Payable' && r.kind === 'realization'));
  assert.ok(res.diagram.relationships.some((r) => r.from === 'Wallet' && r.to === 'BaseAccount' && r.kind === 'inheritance'));
  assert.ok(res.diagram.relationships.some((r) => r.from === 'Wallet' && r.to === 'Ledger' && r.kind === 'composition'));
  assert.ok(res.diagram.relationships.some((r) => r.from === 'Ledger' && r.to === 'Status' && r.kind === 'aggregation'));
  assert.ok(res.diagram.relationships.some((r) => r.from === 'Wallet' && r.to === 'Box_T' && r.kind === 'association' && r.label?.includes('1 : *')));
  assert.ok(res.diagram.relationships.some((r) => r.from === 'BaseAccount' && r.to === 'Status' && r.kind === 'dependency'));
  assert.ok(res.warnings.some((w) => w.includes('self-referencing')));
  assert.ok(res.warnings.some((w) => w.includes('ImplicitPort')));

  const html = renderClassViaCli(res.diagram);
  assert.match(html, /<svg\b/);
});

test('classDiagram reports inheritance cycles, empty input, and unterminated blocks', () => {
  const cycle = parseMermaidToArchify('classDiagram\n  A --|> B\n  B --|> A');
  assert.equal(cycle.ok, false);
  assert.equal(cycle.code, 'INVALID_CLASS_HIERARCHY');

  const empty = parseMermaidToArchify('classDiagram\n  %% none');
  assert.equal(empty.ok, false);
  assert.equal(empty.code, 'EMPTY_CLASS_DIAGRAM');

  const unterm = parseMermaidToArchify('classDiagram\n  class Order {\n    +id');
  assert.equal(unterm.ok, false);
  assert.equal(unterm.code, 'UNSUPPORTED_SYNTAX');
});

test('timeline uses #2095 date-only milestones without timezone and handles sections, continuations, and kinds', () => {
  const source = `timeline
    title Service Roadmap
    2026-01-05 : Charter drafted
    section Build
      2026-02 : Core API beta
      : Security review sign-off
      Q2 2026 : Public launch : Incident rollback test
    section Recovery
      May 2026 : Outage resolved`;
  const res = parseMermaidToArchify(source);
  assert.equal(res.ok, true);
  assert.equal(res.diagramType, 'timeline');
  assert.equal(res.diagram.meta.title, 'Service Roadmap');
  assert.equal(res.diagram.meta.evidence, 'illustrative');
  assert.equal(res.diagram.meta.timezone, undefined);
  assert.equal(res.stats.events, 6);
  assert.equal(res.stats.lanes, 3); // Overview + Build + Recovery
  assertSchemaValid(validateTimelineSchema, res.diagram, 'timeline-date-only');

  assert.equal(res.diagram.events[0].at, '2026-01-05');
  assert.equal(res.diagram.events[0].lane, 'overview');
  assert.equal(res.diagram.events[1].at, '2026-02-01');
  assert.equal(res.diagram.events[2].at, '2026-02-01');
  assert.equal(res.diagram.events[2].kind, 'action');
  assert.equal(res.diagram.events[3].at, '2026-04-01');
  assert.equal(res.diagram.events[3].kind, 'change');
  assert.equal(res.diagram.events[4].kind, 'alert');
  assert.equal(res.diagram.events[5].at, '2026-05-01');
  assert.equal(res.diagram.events[5].kind, 'recovery');

  const compiled = compileTimeline(res.diagram, { template: '', qualityProfile: 'standard', discoverFixes: false });
  assert.match(compiled.renderSvg(), /<svg\b/);
});

test('timeline accepts spaced and compact period separators without changing continuation text', () => {
  for (const separator of [' : ', ':', ': ']) {
    const result = parseMermaidToArchify(
      'timeline\n  2024' + separator + 'Event\n  2026-03-02' + separator + 'Launch\n  : 2026-03-03: Follow-up',
    );
    assert.equal(result.ok, true);
    assert.deepEqual(result.diagram.events.map(({ at, title }) => [at, title]), [
      ['2024-01-01', 'Event'],
      ['2026-03-02', 'Launch'],
      ['2026-03-02', '2026-03-03: Follow-up'],
    ]);

    const instant = '2026-03-02T14:30:00.007+05:30';
    const timed = parseMermaidToArchify('timeline\n  ' + instant + separator + 'Launch at 14:30 UTC');
    assert.equal(timed.ok, true);
    assert.equal(timed.diagram.events[0].at, instant);
    assert.equal(timed.diagram.events[0].title, 'Launch at 14:30 UTC');
  }
});

test('timeline normalizes mixed date/timestamp precision and rejects impossible dates', () => {
  const mixed = parseMermaidToArchify(`timeline
    2026-03-01 : Release freeze
    2026-03-02T14:30:00+08:00 : Production deploy`);
  assert.equal(mixed.ok, true);
  assert.equal(mixed.diagram.events[0].at, '2026-03-01T00:00:00Z');
  assert.equal(mixed.diagram.events[1].at, '2026-03-02T14:30:00+08:00');
  assert.ok(mixed.warnings.some((w) => w.includes('Mixed dates and timestamps')));
  assertSchemaValid(validateTimelineSchema, mixed.diagram, 'timeline-mixed');
  const compiled = compileTimeline(mixed.diagram, { template: '', qualityProfile: 'standard', discoverFixes: false });
  assert.match(compiled.renderSvg(), /<svg\b/);

  const nonDate = parseMermaidToArchify(`timeline
    Phase 1 : Discovery
    Phase 2 : Delivery`);
  assert.equal(nonDate.ok, true);
  assert.equal(nonDate.diagram.events[0].detail, 'Phase 1 — Discovery');
  assert.equal(nonDate.diagram.lanes, undefined);
  assertSchemaValid(validateTimelineSchema, nonDate.diagram, 'timeline-synthetic');

  const badDate = parseMermaidToArchify('timeline\n  2026-02-30 : Impossible day');
  assert.equal(badDate.ok, false);
  assert.equal(badDate.code, 'INVALID_DATE');

  const orphanCont = parseMermaidToArchify('timeline\n  : Missing period');
  assert.equal(orphanCont.ok, false);
  assert.equal(orphanCont.code, 'UNSUPPORTED_SYNTAX');

  const empty = parseMermaidToArchify('timeline\n  title Empty');
  assert.equal(empty.ok, false);
  assert.equal(empty.code, 'EMPTY_TIMELINE');
});

test('erDiagram, classDiagram, and timeline enforce topology budgets', () => {
  const manyEntities = ['erDiagram', ...Array.from({ length: PARSER_LIMITS.maxErdEntities + 1 }, (_, i) => `E${i}`)].join('\n');
  assert.equal(parseMermaidToArchify(manyEntities).code, 'TOPOLOGY_BUDGET_EXCEEDED');

  const manyTypes = ['classDiagram', ...Array.from({ length: PARSER_LIMITS.maxClassTypes + 1 }, (_, i) => `class C${i}`)].join('\n');
  assert.equal(parseMermaidToArchify(manyTypes).code, 'TOPOLOGY_BUDGET_EXCEEDED');

  const manyEvents = ['timeline', ...Array.from({ length: PARSER_LIMITS.maxTimelineEvents + 1 }, (_, i) => `2026-01-01 : Event ${i}`)].join('\n');
  assert.equal(parseMermaidToArchify(manyEvents).code, 'TOPOLOGY_BUDGET_EXCEEDED');
});

test('regression: timeline ignores prototype keys in MONTH_INDEX and preserves HH:MM followed by whitespace', () => {
  const protoKey = parseMermaidToArchify('timeline\n  constructor 2026 : Init\n  2026 toString : Next');
  assert.equal(protoKey.ok, true);
  assert.equal(protoKey.diagram.events[0].at, '2026-01-01');
  assert.equal(protoKey.diagram.events[0].detail, 'constructor 2026 — Init');
  assert.equal(protoKey.diagram.events[1].at, '2026-01-31');
  assert.equal(protoKey.diagram.events[1].detail, '2026 toString — Next');
  assertSchemaValid(validateTimelineSchema, protoKey.diagram, 'timeline-proto-key');

  const inlineClock = parseMermaidToArchify('timeline\n  2026-03-02T14:30:00Z : Event with 12:34 time : Follow-up');
  assert.equal(inlineClock.ok, true);
  assert.equal(inlineClock.stats.events, 2);
  assert.equal(inlineClock.diagram.events[0].title, 'Event with 12:34 time');
  assert.equal(inlineClock.diagram.events[1].title, 'Follow-up');
  assertSchemaValid(validateTimelineSchema, inlineClock.diagram, 'timeline-inline-clock');
});

test('regression: classDiagram deduplicates attributes and converts interface realization of explicit class/abstract', () => {
  const source = `classDiagram
    class Iface {
      <<interface>>
      +id: string
    }
    class Impl {
      <<abstract>>
      +id: string
      +id: string
    }
    Impl : +id: string
    Iface ..|> Impl : uses`;
  const res = parseMermaidToArchify(source);
  assert.equal(res.ok, true);
  assertSchemaValid(validateClassSchema, res.diagram, 'class-dup-and-realize');

  const impl = res.diagram.types.find((t) => t.id === 'Impl');
  assert.equal(impl.attributes.length, 1);
  assert.equal(res.report.omittedAnnotations.filter((a) => a.kind === 'duplicate-attribute').length, 2);
  assert.equal(res.diagram.relationships[0].kind, 'dependency');
  assert.ok(res.warnings.some((w) => w.includes('cannot realize')));
  assert.ok(res.warnings.some((w) => w.includes('duplicate attribute')));

  const html = renderClassViaCli(res.diagram);
  assert.match(html, /<svg\b/);
});

function parseRenderedSegmentLabels(svg) {
  return [...svg.matchAll(/<g data-graph-role="segment-label" data-segment-id="(\d+)"[^>]*>([\s\S]*?)<\/g>/g)].map((m) => {
    const rectTag = m[2].match(/<rect\b[^>]*>/)?.[0] || '';
    const x = Number(rectTag.match(/\bx="([^"]+)"/)?.[1]);
    const y = Number(rectTag.match(/\by="([^"]+)"/)?.[1]);
    const width = Number(rectTag.match(/\bwidth="([^"]+)"/)?.[1]);
    const height = Number(rectTag.match(/\bheight="([^"]+)"/)?.[1]);
    const text = m[2].match(/<text[^>]*>([^<]+)<\/text>/)?.[1] || '';
    return { id: Number(m[1]), x, y, width, height, text };
  });
}

test('sequenceDiagram preserves par/and vs alt/else semantics across IR, SVG, and editable HTML', () => {
  const templateHtml = fs.readFileSync(path.join(REPO_ROOT, 'archify', 'assets', 'template.html'), 'utf8');
  const buildInput = (openKw, midKw) => `sequenceDiagram
  participant S as 通知服务
  participant A as 手机端
  participant B as 网页端
  ${openKw} 手机端
    S->>A: 推送新消息
  ${midKw} 网页端
    S->>B: 推送新消息
  end`;

  const parRes = parseMermaidToArchify(buildInput('par', 'and'), { title: 'Notify PAR' });
  const altRes = parseMermaidToArchify(buildInput('alt', 'else'), { title: 'Notify ALT' });
  assert.equal(parRes.ok, true);
  assert.equal(altRes.ok, true);

  assert.deepEqual(parRes.diagram.segments.map((s) => s.label), ['PAR: 手机端', 'AND: 网页端']);
  assert.deepEqual(altRes.diagram.segments.map((s) => s.label), ['ALT: 手机端', 'ELSE: 网页端']);
  assert.deepEqual(
    parRes.diagram.messages.map((m) => [m.from, m.to, m.label]),
    [['S', 'A', '推送新消息'], ['S', 'B', '推送新消息']],
  );
  assert.deepEqual(
    altRes.diagram.messages.map((m) => [m.from, m.to, m.label]),
    [['S', 'A', '推送新消息'], ['S', 'B', '推送新消息']],
  );

  const parSvg = renderSequence(parRes.diagram, { discoverFixes: false, template: '', qualityProfile: 'standard' });
  const altSvg = renderSequence(altRes.diagram, { discoverFixes: false, template: '', qualityProfile: 'standard' });
  assert.deepEqual(parseRenderedSegmentLabels(parSvg).map((s) => s.text), ['PAR: 手机端', 'AND: 网页端']);
  assert.deepEqual(parseRenderedSegmentLabels(altSvg).map((s) => s.text), ['ALT: 手机端', 'ELSE: 网页端']);
  assert.notEqual(parSvg, altSvg);

  const parHtml = assembleEditableHtml({
    templateHtml, svg: parSvg, diagram: parRes.diagram, diagramType: 'sequence',
    title: 'Notify PAR', theme: 'light', preset: 'signal-flow', locale: 'zh', preview: false,
  });
  const altHtml = assembleEditableHtml({
    templateHtml, svg: altSvg, diagram: altRes.diagram, diagramType: 'sequence',
    title: 'Notify ALT', theme: 'light', preset: 'signal-flow', locale: 'zh', preview: false,
  });
  assert.match(parHtml, /PAR: 手机端/);
  assert.match(parHtml, /AND: 网页端/);
  assert.match(altHtml, /ALT: 手机端/);
  assert.match(altHtml, /ELSE: 网页端/);
  assert.notEqual(parHtml, altHtml);

  // Renamed participants + English labels.
  const enPar = parseMermaidToArchify(`sequenceDiagram
    participant Gateway as API Gateway
    participant iOS as Mobile Push
    participant Browser as Web Client
    par Mobile push
      Gateway->>iOS: send
    and Web socket
      Gateway->>Browser: emit
    end`);
  const enAlt = parseMermaidToArchify(`sequenceDiagram
    participant Gateway as API Gateway
    participant iOS as Mobile Push
    participant Browser as Web Client
    alt Mobile push
      Gateway->>iOS: send
    else Web socket
      Gateway->>Browser: emit
    end`);
  assert.deepEqual(enPar.diagram.segments.map((s) => s.label), ['PAR: Mobile push', 'AND: Web socket']);
  assert.deepEqual(enAlt.diagram.segments.map((s) => s.label), ['ALT: Mobile push', 'ELSE: Web socket']);
});

test('sequenceDiagram covers all control keywords, unlabeled/duplicate forms, and rect color omission', () => {
  const input = `sequenceDiagram
    participant A as Client
    participant B as Server
    alt cache miss
      A->>B: fetch
    else cache hit
      B-->>A: return
    end
    par PAR
      A->>B: notify
    and
      A->>B: audit
    end
    opt has token
      A->>B: attach
    end
    loop retry 3x
      A->>B: ping
    end
    critical charge
      A->>B: debit
    option timeout
      A->>B: rollback
    end
    break fatal
      B--xA: abort
    end
    rect rgb(240, 240, 240)
      A->>B: highlight
    end
    rect Payment Zone
      A->>B: settle
    end`;
  const res = parseMermaidToArchify(input);
  assert.equal(res.ok, true);
  assert.deepEqual(res.diagram.segments.map((s) => s.label), [
    'ALT: cache miss',
    'ELSE: cache hit',
    'PAR',
    'AND',
    'OPT: has token',
    'LOOP: retry 3x',
    'CRITICAL: charge',
    'OPTION: timeout',
    'BREAK: fatal',
    'RECT',
    'RECT: Payment Zone',
  ]);
  assert.equal(res.report.isLossy, true);
  assert.equal(res.report.omittedAnnotations.filter((a) => a.kind === 'rect-color').length, 1);
  assert.ok(res.warnings.some((w) => /rect/i.test(w) && /color/i.test(w)));
  const svg = renderSequence(res.diagram, { discoverFixes: false, template: '', qualityProfile: 'standard' });
  assert.match(svg, /<svg\b/);
});

test('sequenceDiagram preserves 32-char caption budget before OP prefix and disambiguates colliding block labels', () => {
  // 32-char caption with CRITICAL: prefix must NOT be truncated or reported as shortened.
  const exact32 = 'x'.repeat(32);
  const exactRes = parseMermaidToArchify(`sequenceDiagram
    A->>B: start
    critical ${exact32}
      A->>B: charge
    end`);
  assert.equal(exactRes.ok, true);
  assert.equal(exactRes.diagram.segments[0].label, `CRITICAL: ${exact32}`);
  assert.equal(exactRes.report.shortenedLabels.length, 0);
  const exactSvg = renderSequence(exactRes.diagram, { discoverFixes: false, template: '', qualityProfile: 'standard' });
  assert.deepEqual(parseRenderedSegmentLabels(exactSvg).map((s) => s.text), [`CRITICAL: ${exact32}`]);

  // Trailing comparators (>= 100 vs < 3) must remain distinct on canvas and synced in report.
  const cmpRes = parseMermaidToArchify(`sequenceDiagram
    critical when total active pending requests >= 100
      A->>B: shed
    option when total active pending requests < 3
      A->>B: admit
    end`);
  assert.equal(cmpRes.ok, true);
  const [cmp0, cmp1] = cmpRes.diagram.segments.map((s) => s.label);
  assert.notEqual(cmp0, cmp1);
  assert.match(cmp0, />= 100/);
  assert.match(cmp1, /< 3/);
  assert.equal(cmpRes.report.isLossy, true);
  assert.equal(cmpRes.report.shortenedLabels.length, 2);
  assert.deepEqual(
    cmpRes.report.shortenedLabels.map((e) => e.displayed),
    cmpRes.diagram.segments.map((s) => s.label),
  );
  assert.ok(cmpRes.report.shortenedLabels.every((e) => e.disambiguated === true));
  assert.ok(cmpRes.warnings.every((w) => !w.includes('details &')));
  assert.ok(cmpRes.warnings.some((w) => w.includes('Conversion Report')));

  // Identical-prefix different-suffix long labels under same operator.
  const prefixRes = parseMermaidToArchify(`sequenceDiagram
    par payment verification flow status check approved
      A->>B: ok
    and payment verification flow status check declined
      A->>B: fail
    end`);
  assert.equal(prefixRes.ok, true);
  assert.notEqual(prefixRes.diagram.segments[0].label, prefixRes.diagram.segments[1].label);
  assert.match(prefixRes.diagram.segments[0].label, /approved/);
  assert.match(prefixRes.diagram.segments[1].label, /declined/);
  assert.deepEqual(
    prefixRes.report.shortenedLabels.map((e) => e.displayed),
    prefixRes.diagram.segments.map((s) => s.label),
  );
});

test('sequenceDiagram keeps block headers clear of preceding messages and wide secondary branch labels above arrows', () => {
  // Normal message immediately before loop.
  const normalRes = parseMermaidToArchify(`sequenceDiagram
    C->>S: attempt = 1
    loop retry 3x
      S->>C: retry
    end`);
  assert.equal(normalRes.ok, true);
  const normalSvg = renderSequence(normalRes.diagram, { discoverFixes: false, template: '', qualityProfile: 'standard' });
  const normalSeg = parseRenderedSegmentLabels(normalSvg)[0];
  assert.ok(normalSeg, 'expected rendered loop segment label');
  assert.ok(
    normalSeg.y > normalRes.diagram.messages[0].y,
    `expected loop label y (${normalSeg.y}) > preceding message y (${normalRes.diagram.messages[0].y})`,
  );

  // Self-call message immediately before loop (loop height is 42px).
  const selfRes = parseMermaidToArchify(`sequenceDiagram
    C->>C: attempt = 1
    loop retry 3x
      C->>S: retry
    end`);
  assert.equal(selfRes.ok, true);
  const selfSvg = renderSequence(selfRes.diagram, { discoverFixes: false, template: '', qualityProfile: 'standard' });
  const selfSeg = parseRenderedSegmentLabels(selfSvg)[0];
  const selfBottom = selfRes.diagram.messages[0].y + 42;
  assert.ok(selfSeg, 'expected rendered loop segment label after self-call');
  assert.ok(
    selfSeg.y > selfBottom,
    `expected loop label y (${selfSeg.y}) > preceding self-call route bottom (${selfBottom})`,
  );

  // Wide secondary branch label must sit ABOVE its branch's first message arrow.
  const wideRes = parseMermaidToArchify(`sequenceDiagram
    participant S as 通知服务
    participant A as 手机端
    participant B as 网页端
    par 异常路径：先发离线推送至设备 A
      S->>A: 推送消息 A
    and 正常路径：推送到活跃终端设备 B
      S->>B: 推送消息 B
    end`);
  assert.equal(wideRes.ok, true);
  const wideSvg = renderSequence(wideRes.diagram, { discoverFixes: false, template: '', qualityProfile: 'standard' });
  const wideSegs = parseRenderedSegmentLabels(wideSvg);
  assert.equal(wideSegs.length, 2);
  assert.ok(
    wideSegs[1].y + wideSegs[1].height <= wideRes.diagram.messages[1].y,
    `expected branch 2 label bottom (${wideSegs[1].y + wideSegs[1].height}) <= message 2 y (${wideRes.diagram.messages[1].y})`,
  );

  // Ordinary sequence diagram without blocks keeps unchanged y coordinates.
  const plain = parseMermaidToArchify(`sequenceDiagram
    A->>B: one
    B-->>A: two
    A->>B: three`);
  assert.equal(plain.ok, true);
  assert.deepEqual(plain.diagram.messages.map((m) => m.y), [186, 230, 274]);

  // Consecutive sibling blocks (cross-op long titles) keep wide header labels above their first message arrow.
  const siblingRes = parseMermaidToArchify(`sequenceDiagram
    alt payment verification flow status check approved
      A->>B: ok
    end
    par payment verification flow status check declined
      A->>B: fail
    end`);
  assert.equal(siblingRes.ok, true);
  const siblingSvg = renderSequence(siblingRes.diagram, { discoverFixes: false, template: '', qualityProfile: 'standard' });
  const siblingSegs = parseRenderedSegmentLabels(siblingSvg);
  assert.equal(siblingSegs.length, 2);
  assert.ok(
    siblingSegs[1].y + siblingSegs[1].height <= siblingRes.diagram.messages[1].y,
    `expected sibling PAR label bottom (${siblingSegs[1].y + siblingSegs[1].height}) <= fail message y (${siblingRes.diagram.messages[1].y})`,
  );

  // Consecutive rect blocks (color-omitted hsla followed by labeled Payment Zone) keep header above first arrow.
  const rectSeqRes = parseMermaidToArchify(`sequenceDiagram
    rect rgb(240, 240, 240)
      A->>B: rgb
    end
    rect rgba(20, 40, 60, 0.2)
      A->>B: rgba
    end
    rect hsla(120, 50%, 50%, 0.1)
      A->>B: hsla
    end
    rect Payment Zone
      A->>B: zone
    end`);
  assert.equal(rectSeqRes.ok, true);
  const rectSeqSvg = renderSequence(rectSeqRes.diagram, { discoverFixes: false, template: '', qualityProfile: 'standard' });
  const rectSeqSegs = parseRenderedSegmentLabels(rectSeqSvg);
  assert.equal(rectSeqSegs.length, 4);
  assert.ok(
    rectSeqSegs[3].y + rectSeqSegs[3].height <= rectSeqRes.diagram.messages[3].y,
    `expected Payment Zone label bottom (${rectSeqSegs[3].y + rectSeqSegs[3].height}) <= zone message y (${rectSeqRes.diagram.messages[3].y})`,
  );

  // oauth2-sequence preset stays clean with ALT:/ELSE: labels above their branch arrows.
  const oauth = parseMermaidToArchify(MERMAID_PRESETS.find((p) => p.id === 'oauth2-sequence').code, { title: 'OAuth 2.0' });
  assert.equal(oauth.ok, true);
  assert.deepEqual(oauth.diagram.segments.map((s) => s.label), ['ALT: Valid access token', 'ELSE: Token expired']);
  const oauthSvg = renderSequence(oauth.diagram, { discoverFixes: false, template: '', qualityProfile: 'standard' });
  const oauthSegs = parseRenderedSegmentLabels(oauthSvg);
  assert.equal(oauthSegs.length, 2);
  assert.ok(oauthSegs[0].y > oauth.diagram.messages[8].y);
  assert.ok(oauthSegs[1].y + oauthSegs[1].height <= oauth.diagram.messages[11].y);
});

test('sequenceDiagram honestly reports nested block flattening and malformed/empty/unclosed control blocks', () => {
  // Nested block still emits staggered segments and reports hierarchy flattening as lossy.
  const nested = parseMermaidToArchify(`sequenceDiagram
    alt outer
      par inner
        A->>B: tick
      end
    end`);
  assert.equal(nested.ok, true);
  assert.equal(nested.diagram.segments.length, 2);
  assert.equal(nested.report.isLossy, true);
  assert.equal(nested.report.omittedAnnotations.filter((a) => a.kind === 'nested-block').length, 1);
  assert.ok(nested.warnings.some((w) => /nested/i.test(w) && /flatten/i.test(w)));

  // Empty branch with long (>32 char) caption is dropped and must NOT leave stale shortenedLabels or warnings.
  const empty = parseMermaidToArchify(`sequenceDiagram
    A->>B: ping
    alt very long empty branch condition that exceeds thirty two characters
    else fallback
      B-->>A: pong
    end`);
  assert.equal(empty.ok, true);
  assert.equal(empty.report.isLossy, true);
  assert.ok(empty.report.unsupportedSyntax.some((e) => /empty/i.test(e.reason)));
  assert.equal(empty.report.shortenedLabels.filter((e) => e.kind === 'block').length, 0);
  assert.equal(empty.warnings.some((w) => /shortened/i.test(w)), false);

  // Mismatched else inside par.
  const mismatch = parseMermaidToArchify(`sequenceDiagram
    par first
      A->>B: one
    else wrong
      A->>B: two
    end`);
  assert.equal(mismatch.ok, true);
  assert.equal(mismatch.report.isLossy, true);
  assert.ok(mismatch.report.unsupportedSyntax.some((e) => /mismatched/i.test(e.reason)));

  // Orphan end.
  const orphan = parseMermaidToArchify(`sequenceDiagram
    A->>B: one
    end`);
  assert.equal(orphan.ok, true);
  assert.equal(orphan.report.isLossy, true);
  assert.ok(orphan.report.unsupportedSyntax.some((e) => /orphan/i.test(e.reason)));

  // Unclosed opt.
  const unclosed = parseMermaidToArchify(`sequenceDiagram
    A->>B: one
    opt pending
      A->>B: two`);
  assert.equal(unclosed.ok, true);
  assert.equal(unclosed.report.isLossy, true);
  assert.ok(unclosed.report.unsupportedSyntax.some((e) => /unclosed/i.test(e.reason)));

  // Unclosed secondary branch with long (>32 char) caption must NOT emit stale shortened-label warning.
  const unclosedMid = parseMermaidToArchify(`sequenceDiagram
    alt ok
      A->>B: one
    else very long unclosed secondary branch condition exceeding thirty two chars
      A->>B: two`);
  assert.equal(unclosedMid.ok, true);
  assert.equal(unclosedMid.report.isLossy, true);
  assert.ok(unclosedMid.report.unsupportedSyntax.some((e) => /unclosed/i.test(e.reason)));
  assert.equal(unclosedMid.report.shortenedLabels.filter((e) => e.kind === 'block').length, 0);
  assert.equal(unclosedMid.warnings.some((w) => /shortened/i.test(w)), false);

  // Empty non-color rect block with long (>32 char) caption must NOT flush a stale shortened-label warning.
  const emptyRect = parseMermaidToArchify(`sequenceDiagram
    A->>B: ping
    rect payment settlement zone with extra descriptive text exceeding thirty two chars
    end`);
  assert.equal(emptyRect.ok, true);
  assert.equal(emptyRect.report.isLossy, true);
  assert.ok(emptyRect.report.unsupportedSyntax.some((e) => /empty/i.test(e.reason)));
  assert.equal(emptyRect.report.shortenedLabels.filter((e) => e.kind === 'block').length, 0);
  assert.equal(emptyRect.warnings.some((w) => /shortened/i.test(w)), false);
});

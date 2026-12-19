import assert from 'node:assert/strict';
import test from 'node:test';
import { parseMermaidToArchify, SUPPORTED_MERMAID_TYPES } from '../src/lib/mermaid-to-archify.mjs';
import { MERMAID_PRESETS } from '../src/lib/mermaid-presets.mjs';
import { compileWorkflow } from '../../archify/renderers/workflow/workflow-compiler.mjs';
import { renderSequence } from '../../archify/renderers/sequence/render-sequence.mjs';

test('supported Mermaid types list covers flowchart, sequence, and state diagrams', () => {
  assert.deepEqual(SUPPORTED_MERMAID_TYPES, [
    'flowchart / graph',
    'sequenceDiagram',
    'stateDiagram-v2 / stateDiagram',
  ]);
});

test('all three starter presets parse cleanly into valid Archify IR', () => {
  assert.equal(MERMAID_PRESETS.length, 3);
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

  const erd = parseMermaidToArchify('erDiagram\n  USER ||--o{ ORDER : places');
  assert.equal(erd.ok, false);
  assert.equal(erd.code, 'UNSUPPORTED_DIAGRAM_TYPE');
  assert.equal(erd.detectedType, 'erDiagram');
  assert.match(erd.hint, /10 native diagram types/);

  const cls = parseMermaidToArchify('classDiagram\n  class Order');
  assert.equal(cls.ok, false);
  assert.equal(cls.detectedType, 'classDiagram');

  const bad = parseMermaidToArchify('not a mermaid diagram');
  assert.equal(bad.ok, false);
  assert.equal(bad.code, 'UNRECOGNIZED_HEADER');
});

export const types = ['architecture', 'lifecycle', 'sequence', 'workflow', 'erd', 'class', 'dataflow', 'tree', 'timeline', 'waterfall'];
const corpora = [
  ['提交订单', '核对库存', '通知仓库', '确认收款', '更新记录', '校验身份'],
  ['Order API', 'Index files', 'Read events', 'Verify', 'Sync status', 'Save receipt'],
  ['订单 API', 'OAuth 登录', '保存 HTML', '构建索引', 'Search 检索', 'ID 校验'],
  ['src/api.ts', 'getOrderById', 'queue.v2', 'a_b-c.log', 'POST /orders', 'OrderDAO'],
  ['A & B', 'size < 20', 'x > y', '確認する', '発送処理', '記録する'],
];
const tails = [
  '检查订单的付款记录并向对应的库存服务发送更新确认通知同时保留历史记录以供后续复核',
  'Store a durable copy of the payment confirmation before authorizing shipment',
  '订单处理服务 /v2/orders/settlement/complete?verify=true&retry=once',
  'https://example.org/src/OrderPaymentSettlementWorker/process_batch-v2.ts',
  'OrderPaymentSettlementWorkerFetchAuthorizedReceiptByInternalIdentifier',
];

export function seededDiagram(type, seed) {
  let state = seed ^ 0x72f3419;
  function random(max) {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return Math.floor(state / 4294967296 * max);
  }
  const corpus = seed % 5, topology = Math.floor(seed / 5) % 7;
  const short = () => corpora[corpus][random(6)];
  // Reserve a second, short-text stratum to measure geometry independently.
  const phrase = () => seed >= 200 || random(5) ? short() : tails[corpus];
  const spine = 3 + (seed >= 200 ? seed % 7 : random(7));
  const count = type === 'lifecycle' ? spine * 2 : topology < 2 ? 7 + random(7) : 6 + random(5);
  const nodes = Array.from({ length: count }, (_, i) => ({
    id: 'n' + i, label: type === 'lifecycle' ? short() : phrase(),
    ...(random(3) ? { sublabel: type === 'lifecycle' ? short() : phrase() } : {}),
    ...(i === 1 && seed % 11 === 0 ? { change: 'modified' } : {}),
  }));
  const edges = [];
  function add(a, b) {
    edges.push({ id: 'e' + edges.length, from: 'n' + a, to: 'n' + b, label: phrase() });
  }
  for (let i = 1; i < count; i++) {
    if (type === 'lifecycle') add(i < spine ? i - 1 : random(spine - 1), i);
    else if (topology === 0) add(0, i);
    else if (topology === 1) add(i, 0);
    else if (topology === 2) add(Math.floor((i - 1) / 2), i);
    else add(Math.min(count - 4, i - 1), i);
  }
  if (topology === 2 && type !== 'lifecycle') add(2, 3);
  if (topology === 3) add(1, 0);
  if (topology === 4) add(0, 1);
  if (topology === 5 && ['architecture', 'lifecycle'].includes(type)) add(1, 1);
  const meta = { title: short(), output: 'result.html', quality_profile: 'showcase',
    locale: ['zh-CN', 'en', 'zh-CN', 'en', 'ja'][corpus] };
  const base = {
    schema_version: type === 'lifecycle' ? 3 : type === 'workflow' ? 2 : 1, diagram_type: type, meta,
    ...(!random(4) ? { cards: [{ dot: 'cyan', title: short(), items: [phrase()] }] } : {}),
  };
  const services = nodes.map((node, i) => ({
    ...node, type: ['frontend', 'backend', 'security', 'database', 'messagebus', 'external'][i % 6],
    ...(seed % 13 === 0 && i === 1 ? { brand: 'github' } : {}),
  }));
  const groups = Array.from({ length: 3 }, (_, i) => ({ id: 'g' + i, label: short() }));
  const ids = nodes.map(n => n.id);
  switch (type) {
    case 'architecture': return {
      ...base, layout: { mode: 'auto' }, components: services, connections: edges,
      ...(topology === 6 ? { boundaries: [
        { kind: 'region', label: short(), wraps: ids.slice(0, 5) },
        { kind: 'security-group', label: short(), wraps: ids.slice(1, 3) },
      ] } : {}),
    };
    case 'lifecycle': return {
      ...base, mainPath: ids.slice(0, spine),
      states: nodes.map((node, i) => ({ ...node, type: i === 0 ? 'start' : i < spine ? 'active' : 'failure',
        ...(i === 0 ? { tag: 'entry' } : {}) })),
      transitions: edges.map(edge => ({ ...edge, ...(random(3) ? {} : { note: phrase() }) })),
    };
    case 'sequence': {
      let y = 170;
      const messages = edges.map(e => ({ ...e, y: y += 17 + random(26), ...(random(2) ? { note: phrase() } : {}) }));
      if (topology === 4) messages[1].y = messages[0].y;
      return { ...base, participants: services, messages, ...(seed % 2 ? {} : {
        segments: [{ from: 150, to: y + 30, label: short() }],
        activations: [{ participant: 'n0', from: 165, to: y + 8 }],
      }) };
    }
    case 'workflow': return {
      ...base, lanes: groups, edges, nodes: services.map((n, i) => ({ ...n, lane: groups[i % 3].id, col: Math.floor(i / 3) })),
      ...(topology === 6 ? { phases: [{ id: 'p', label: short(), fromCol: 0, toCol: 1 }],
        groups: [{ id: 'grp', lane: 'g0', label: short(), fromCol: 0, toCol: 1 }] } : {}),
    };
    case 'erd': return {
      ...base, entities: nodes.map((n, i) => ({ ...n, ...(seed % 3 === 0 ? { tag: i < 3 ? 'Order' : 'Stock' } : {}),
        attributes: Array.from({ length: 5 + random(14) }, (_, j) => ({ name: 'field_' + j, type: 'int' })) })),
      relationships: edges.map(e => ({ ...e, fromCardinality: 'many', toCardinality: 'one' })),
    };
    case 'class': return {
      ...base, types: nodes.map(n => ({ ...n, kind: 'class', methods: Array.from({ length: 5 + random(11) },
        (_, j) => ({ name: 'read' + j, parameters: 'id: int', returns: 'List<Order>' })) })),
      relationships: edges.map((e, i) => ({ ...e, kind: ['association', 'composition', 'dependency'][i % 3] })),
    };
    case 'dataflow': return { ...base, stages: groups.map(({ label }) => ({ label })), flows: edges,
      nodes: services.map((node, i) => ({ ...node, stage: Math.floor(i * 3 / count) })) };
    case 'tree': return { ...base, nodes: nodes.map((node, i) => i ? { ...node, parent: ids[topology ? Math.floor((i - 1) / 2) : 0] } : node) };
    case 'timeline': return { ...base, meta: { ...meta, evidence: 'illustrative' }, lanes: groups,
      events: nodes.map(({ id, label, sublabel }, i) => ({ id, title: label, detail: sublabel,
        lane: groups[i % 3].id, at: new Date(Date.UTC(2025, 0, i + 1)).toISOString() })) };
    case 'waterfall': return { ...base, meta: { ...meta, evidence: 'illustrative', unit: 'ms' },
      spans: nodes.map(({ id, label, sublabel }, i) => ({ id, name: label, detail: sublabel,
        start: i * 10, duration: i ? 15 : count * 10 + 20, ...(i ? { parent: 'n0' } : {}) })) };
    default: throw new Error(type);
  }
}

// Each size gets a plain chain, phased actor handoffs, a fan-in and a
// native ranked workflow. Last three nodes are mutually exclusive exits.
export function stressWorkflow(seed) {
  let state = seed + 719;
  const pick = n => Math.floor(((state = (1664525 * state + 1013904223) >>> 0) / 2 ** 32) * n);
  const sizes = [[6, 26, 36], [5, 20, 30], [7, 33, 46], [8, 40, 55], [6, 30, 43]];
  const [actors, count, transitions] = sizes[Math.floor(seed / 4) % sizes.length];
  const kind = seed % 4;
  const lanes = Array.from({ length: actors }, (_, i) => ({
    id: 'lane' + i, label: ['请求入口', '参数校验', '资源分配', '后台处理', '结果核对', '通知服务', '审计记录', '任务结束'][i],
  }));
  const steps = count - 3;
  const nodes = Array.from({ length: count }, (_, i) => {
    const lane = i >= steps ? actors - 1 : kind === 1 ? i % (actors - 1) : Math.floor(i * (actors - 1) / steps);
    return {
      id: 'step' + i, lane: lanes[lane].id, type: 'backend',
      label: i >= steps ? ['正常完成', '退回申请', '终止操作'][i - steps] : '核对请求并更新任务记录 ' + i,
      sublabel: '保留原始请求编号和处理状态，便于后续追踪',
    };
  });
  const edges = [];
  function add(from, to) {
    edges.push({ id: 'edge' + edges.length, from: nodes[from].id, to: nodes[to].id,
      label: ['审核通过后通知下游服务继续处理并确认结果', '如果校验失败则退回上一步重新核对原始记录', '写入处理结果并等待后台服务确认'][pick(3)] });
  }
  for (let i = 1; i < steps; i++) add(i - 1, i);
  for (let i = steps; i < count; i++) add(steps - 1, i);
  while (edges.length < transitions) {
    const from = 2 + pick(steps - 2);
    const to = kind === 2 ? 1 : pick(from);
    if (nodes[from].lane !== nodes[to].lane) add(from, to);
  }
  const workflow = { diagram_type: 'workflow', schema_version: 2, layout: { mode: 'auto' },
    meta: { title: '任务处理流程', output: 'flow.html', quality_profile: 'showcase' }, lanes, nodes, edges };
  if (kind === 1) {
    workflow.mainPath = nodes.slice(0, steps + 1).map(n => n.id);
    workflow.phases = ['接收', '执行', '核验', '结束'].map((label, i) => ({
      id: 'phase' + i, label, nodeIds: nodes.filter((_, j) => Math.floor(j * 4 / count) === i).map(n => n.id),
    }));
  }
  if (kind === 3) {
    delete workflow.layout;
    const next = new Map();
    for (const node of nodes) {
      node.col = next.get(node.lane) ?? 0;
      next.set(node.lane, node.col + 1);
    }
    workflow.groups = [{ id: 'checks', label: '内部检查', lane: lanes[1].id, fromCol: 1, toCol: 3 }];
  }
  return workflow;
}

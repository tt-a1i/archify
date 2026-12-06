import fs from 'node:fs';
import path from 'node:path';

let repositoryRoot = process.cwd();
while (!fs.existsSync(path.join(repositoryRoot, 'docs/gallery/manifest.json'))) {
  const parent = path.dirname(repositoryRoot);
  if (parent === repositoryRoot) throw new Error('Cannot locate docs/gallery/manifest.json');
  repositoryRoot = parent;
}
const docsRoot = path.join(repositoryRoot, 'docs');
export const galleryManifest = JSON.parse(fs.readFileSync(path.join(docsRoot, 'gallery/manifest.json'), 'utf8'));

export const taskCases = [
  {
    slug: 'cache-miss-flow',
    page: 'cases/cache-miss-flow',
    galleryId: 'web-app',
    diagramType: 'architecture',
    en: {
      title: 'Cache miss flow: Redis to PostgreSQL and back — Archify',
      description: 'How does a cache miss reach PostgreSQL and refill Redis? Read the verified API, cache, and database paths, then see what this architecture cannot prove.',
      question: 'How does a cache miss query the database and refill Redis?',
      shortAnswer: [
        'In this architecture, the API Server connects to Redis with a read-through path and to PostgreSQL with SQL. A cache miss follows the API-to-database path for the source data, then the application can write the result back to Redis.',
        'The diagram proves those authored module connections, not production timeout values, cache-stampede locking, or an SLA.',
      ],
      path: [
        { heading: '1. Reach the application', paragraphs: ['Users connect to CloudFront over HTTPS, then CloudFront connects to the Load Balancer, and the Load Balancer connects to the API Server. The cache lookup belongs behind the API in this topology; the diagram does not claim that CloudFront itself is the Redis cache.'] },
        { heading: '2. Read Redis, then use the SQL path on a miss', paragraphs: ['The API Server has a Redis connection labeled read-through and a separate PostgreSQL connection labeled SQL. Read those as the two relevant data paths: consult Redis first, and use PostgreSQL when the requested value is absent. The JSON does not contain a conditional branch or request trace, so the miss decision is an interpretation of the read-through contract rather than an observed execution.'] },
        { heading: '3. Refill Redis through the application', paragraphs: ['No cache-write arrow is drawn separately from the bidirectional API-to-Redis relationship. The safe conclusion is that the API owns cache access and can refill Redis after obtaining data from PostgreSQL; the exact write command, TTL, serialization, and failure handling are not specified.'] },
      ],
      limits: [
        'Direct evidence: ten components, nine connections, the Redis read-through label, and the PostgreSQL SQL label in the architecture JSON.',
        'Not proved: production cache-hit ratio, database latency, request timeout, TTL policy, retry behavior, or a service-level objective.',
        'Not proved: a cache-stampede lock, single-flight behavior, stale-while-revalidate, or protection against concurrent refills. Those require implementation code or runtime evidence.',
        'SQS and Worker are present for asynchronous jobs, but no edge in this source connects them to the cache-miss response path.',
      ],
      starterPrompt: 'Use this web-app architecture as the source of truth. Draw the cache-miss read path from API Server to Redis, then API Server to PostgreSQL, and show the API refilling Redis. Label the refill as an application behavior inferred from read-through, and list TTL, locking, timeout, and retry policy as unknowns rather than inventing them.',
    },
    zh: {
      title: '缓存未命中如何回源数据库并回填 Redis？Archify 图解',
      description: '缓存未命中时，Web 请求怎样回源 PostgreSQL 并回填 Redis？沿 API、缓存与数据库的真实连线拆解读路径，同时看清这张架构图不能证明的生产超时、防击穿锁与服务等级目标 SLA。',
      question: '缓存未命中时，Web 请求怎样回源数据库并回填缓存？',
      shortAnswer: [
        '这张架构中，API Server 通过标注 read-through 的路径访问 Redis，并通过标注 SQL 的路径访问 PostgreSQL。缓存未命中时，请求沿 API 到数据库的路径取源数据，随后由应用把结果写回 Redis。',
        '图直接证明的是模块拓扑与读/写路径，不证明生产超时、防击穿锁或 SLA。',
      ],
      path: [
        { heading: '1. 先进入应用层', paragraphs: ['Users 通过 HTTPS 连接 CloudFront，CloudFront 连接 Load Balancer，Load Balancer 再连接 API Server。Redis 缓存访问位于 API 之后；不能把 CloudFront 直接当成 Redis，源文件没有这样的连线。'] },
        { heading: '2. 先读 Redis，未命中再走 SQL', paragraphs: ['API Server 到 Redis 的连线标注 read-through，到 PostgreSQL 的连线标注 SQL。应把两者理解为相关数据路径：先查 Redis，值不存在时向 PostgreSQL 取源数据。JSON 没有条件分支或请求 trace，因此“未命中”是对 read-through 契约的解读，不是一次被记录的生产执行。'] },
        { heading: '3. 由应用回填 Redis', paragraphs: ['源文件没有单独绘制缓存写入箭头，API 与 Redis 的关系是双向连接。可以稳妥地判断 API 负责缓存访问，并在取得 PostgreSQL 数据后回填；具体写命令、TTL、序列化方式与失败处理均未给出。'] },
      ],
      limits: [
        '直接证据：架构 JSON 中的 10 个组件、9 条连接、Redis 的 read-through 标注与 PostgreSQL 的 SQL 标注。',
        '不能证明：生产缓存命中率、数据库延迟、请求超时、TTL 策略、重试行为或服务等级目标。',
        '不能证明：缓存击穿锁、single-flight、stale-while-revalidate 或并发回填保护；这些需要实现代码或运行时证据。',
        'SQS 与 Worker 确实存在，但源文件没有把它们连入缓存未命中的响应路径。',
      ],
      starterPrompt: '以这份 Web 应用架构为唯一事实源，画出缓存未命中路径：API Server 先访问 Redis，再访问 PostgreSQL，最后回到 Redis。把回填标为从 read-through 契约推断的应用行为，并将 TTL、锁、超时与重试策略列为未知项，不要自行补造。',
    },
  },
  {
    slug: 'event-stream-delivery',
    page: 'cases/event-stream-delivery',
    galleryId: 'event-stream',
    diagramType: 'dataflow',
    en: {
      title: 'Event stream delivery through broker to DLQ — Archify',
      description: 'Trace order and payment events from producers through named topics to processors, consumers, and the dead-letter queue, with source-backed limits.',
      question: 'How do events flow from producers through a broker to downstream consumers and DLQ?',
      shortAnswer: [
        'Checkout API publishes OrderPlaced to orders.v1, while Billing API publishes PaymentCaptured to payments.v2. Order Validate and Payment Enrich process those topics and write Order State, which feeds Fulfillment and Analytics.',
        'Invalid or poison events go to events.dlq; On-call inspects failure samples and Replay Tool handles approved replay. The source defines topology and delivery labels, not measured throughput or end-to-end latency.',
      ],
      path: [
        { heading: '1. Producers and transit topics', paragraphs: ['The Producers stage contains Checkout API and Billing API. Their emphasis edges carry OrderPlaced with schema v1 to orders.v1, and PaymentCaptured with schema v2 to payments.v2. The topic nodes declare 12 and 8 partitions respectively, both tagged key: order_id.'] },
        { heading: '2. Processors and shared state', paragraphs: ['orders.v1 sends ordered orders to Order Validate in the fulfillment consumer group. payments.v2 sends payment facts to Payment Enrich with an at-least-once label. Order Validate sends valid order and Payment Enrich sends enriched payment into the idempotent Order State materialized view.'] },
        { heading: '3. Consumers and recovery', paragraphs: ['Order State sends ready orders to Fulfillment and non-PII order facts to Analytics. Order Validate sends invalid event, and Payment Enrich sends poison event, to events.dlq. The DLQ node declares 7-day retention; failure sample goes to On-call, while approved replay goes to Replay Tool as an audited batch.'] },
      ],
      limits: [
        'Direct evidence: five stages, twelve nodes, twelve labeled flows, partition counts, consumer-group ownership, and idempotent/at-least-once/dead-letter classifications in the JSON.',
        'Not proved: broker implementation, schema-registry enforcement, actual ordering across partitions, throughput, lag, delivery latency, or operational success.',
        'The at-least-once label does not prove exactly-once delivery. Idempotent state writes are an authored requirement, not evidence that every consumer is duplicate-safe.',
        'Replay is shown as an approved, audited batch. The source does not specify replay tooling, authorization implementation, retry limits, or disaster-recovery objectives.',
      ],
      starterPrompt: 'Create a dataflow from this event-stream JSON only. Show Checkout API to orders.v1 to Order Validate, Billing API to payments.v2 to Payment Enrich, both processors writing Order State, and Order State feeding Fulfillment and Analytics. Add invalid and poison edges to events.dlq, then On-call and approved replay. Mark throughput, lag, broker choice, and delivery latency as unknown.',
    },
    zh: {
      title: '事件流如何经消息队列投递到消费者与死信队列？Archify 图解',
      description: '事件流怎样从上游生产者经消息队列投递到下游消费者与死信队列？按真实节点和边拆解订单、支付、处理、状态与恢复路径，并说明吞吐、延迟、至少一次投递语义以及实际线上生产运维表现的适用边界。',
      question: '事件流如何从上游生产者经消息队列投递到下游消费者与死信队列？',
      shortAnswer: [
        'Checkout API 把 OrderPlaced 发到 orders.v1，Billing API 把 PaymentCaptured 发到 payments.v2。Order Validate 与 Payment Enrich 处理事件并写入 Order State，再由状态层供给 Fulfillment 与 Analytics。',
        '无效或毒事件进入 events.dlq，由 On-call 查看失败样本，Replay Tool 执行经批准的重放。源文件定义拓扑和投递标签，不提供实测吞吐或端到端延迟。',
      ],
      path: [
        { heading: '1. 生产者与传输主题', paragraphs: ['Producers 阶段包含 Checkout API 与 Billing API。两条强调边分别把 schema v1 的 OrderPlaced 送到 orders.v1，把 schema v2 的 PaymentCaptured 送到 payments.v2。主题节点分别声明 12 和 8 个分区，并都标注 key: order_id。'] },
        { heading: '2. 处理器与共享状态', paragraphs: ['orders.v1 把 ordered orders 交给 fulfillment 消费组的 Order Validate；payments.v2 把 payment facts 交给标注 at-least-once 的 Payment Enrich。两者分别把 valid order 与 enriched payment 写入幂等的 Order State 物化视图。'] },
        { heading: '3. 消费者与恢复路径', paragraphs: ['Order State 把 ready orders 发给 Fulfillment，把非 PII 的 order facts 发给 Analytics。Order Validate 的 invalid event 与 Payment Enrich 的 poison event 都进入 events.dlq；DLQ 标注 7-day retention。failure sample 流向 On-call，approved replay 则以 audited batch 方式流向 Replay Tool。'] },
      ],
      limits: [
        '直接证据：JSON 中的 5 个阶段、12 个节点、12 条带标签的流，以及分区数、消费组、幂等、至少一次和死信分类。',
        '不能证明：具体消息队列实现、schema 注册中心强制校验、跨分区实际顺序、吞吐、积压、投递延迟或运维成功率。',
        'at-least-once 不等于恰好一次。状态写入标注幂等是设计要求，不证明每个消费者都已实现重复事件保护。',
        '重放被描述为经批准且可审计的批次；源文件没有规定重放工具、授权实现、重试上限或灾难恢复目标。',
      ],
      starterPrompt: '只依据这份事件流 JSON 画数据流：Checkout API 到 orders.v1 再到 Order Validate，Billing API 到 payments.v2 再到 Payment Enrich；两个处理器写入 Order State，再供给 Fulfillment 与 Analytics。补上 invalid 和 poison 到 events.dlq、On-call 查看样本及批准重放路径。吞吐、积压、队列选型与投递延迟全部标为未知。',
    },
  },
  {
    slug: 'checkout-request-waterfall',
    page: 'cases/checkout-request-waterfall',
    galleryId: 'checkout-request',
    diagramType: 'waterfall',
    en: {
      title: 'Checkout request waterfall: serial waits vs parallel calls — Archify',
      description: 'Learn to read serial waits, parallel calls, and the checkout critical path in an illustrative waterfall. The timing is teaching data, not production APM.',
      question: 'How to read a checkout request waterfall to separate serial waits from parallel calls?',
      shortAnswer: [
        'Read each span by its start offset and duration, not by adding parent and child durations. Authenticate caller finishes at 100 ms; Look up inventory and Calculate discount then overlap from 100 ms, with inventory lasting longer until 400 ms.',
        'Charge payment runs from 400–1050 ms and Write order from 1050–1200 ms, forming the illustrative critical chain. These timings are teaching data, not a production APM trace sample.',
      ],
      path: [
        { heading: '1. Establish the parent window', paragraphs: ['POST /checkout is the parent span from 0 to 1200 ms. Its own detail says the parent duration is not added to its children. All five child spans belong to request, so adding 1200 ms to the child durations would double-count the request.'] },
        { heading: '2. Find overlap and serial waits', paragraphs: ['Authenticate caller runs 0–100 ms. Look up inventory runs 100–400 ms while Calculate discount runs 100–300 ms: they start together and overlap, so that 300 ms window is not 500 ms of serial work. The inventory lookup is the longer branch and determines when the shared window can end at 400 ms. Charge payment cannot be read as starting until 400 ms, followed by Write order at 1050 ms.'] },
        { heading: '3. Separate the critical chain from slack', paragraphs: ['The illustrative no-gap chain is Authenticate caller (100 ms), Look up inventory (300 ms), Charge payment (650 ms), then Write order (150 ms), totaling the 1200 ms parent. Calculate discount finishes at 300 ms, 100 ms before payment starts, so it has slack in this scenario. This is a reading of the supplied offsets, not proof of real dependencies or scheduling.'] },
      ],
      limits: [
        'Direct evidence: six spans, explicit start offsets or durations, parent/child ownership, service names, and the source metadata evidence: illustrative with unit ms.',
        'The 1200 ms request and every child duration are teaching values. They are not production APM trace samples, percentiles, benchmarks, or an SLA.',
        'The source does not include database queries, network retries, queue waits, trace IDs, clock skew, or sampled production traffic.',
        'The apparent critical chain follows the supplied timings. The JSON does not prove causal dependencies, thread pools, or that payment was technically blocked by inventory.',
      ],
      starterPrompt: 'Use this checkout waterfall JSON to explain timing without inventing traces. Show POST /checkout as a 0–1200 ms parent, mark inventory and discount as overlapping from 100 ms, and identify the no-gap chain through authentication, inventory, payment, and order write. State prominently that all timings are illustrative teaching data, not production APM.',
    },
    zh: {
      title: '结算请求瀑布图：串行等待、并行调用与关键路径 — Archify',
      description: '怎样用结算请求瀑布图区分串行等待、并行调用与关键路径？按真实起止偏移读取父跨度、重叠区间和余量，并明确图中耗时只是教学示意场景，不是真实生产 APM 追踪采样、基准测试或 SLA。',
      question: '怎样用请求瀑布图区分串行等待、并行调用与关键路径？',
      shortAnswer: [
        '应按每个跨度的开始偏移和持续时间读图，不能把父跨度与子跨度相加。身份验证在 100 ms 结束；库存查询与折扣计算从 100 ms 开始重叠，库存查询持续更久，到 400 ms 才结束。',
        '支付从 400–1050 ms，写订单从 1050–1200 ms，构成示意场景中的关键链。图中耗时为教学示意场景，不是生产 APM 追踪采样。',
      ],
      path: [
        { heading: '1. 先确定父跨度窗口', paragraphs: ['POST /checkout 是 0–1200 ms 的父跨度，源文件明确说明父跨度时长不能与子跨度相加。五个子跨度都属于 request，若把 1200 ms 再加到子跨度上就会重复计算整个请求。'] },
        { heading: '2. 找重叠区间与串行等待', paragraphs: ['Authenticate caller 在 0–100 ms。Look up inventory 在 100–400 ms，Calculate discount 在 100–300 ms：两者同时开始并重叠，因此这 300 ms 窗口不是 500 ms 串行工作。库存查询是较长分支，共同窗口到 400 ms 才结束；Charge payment 从 400 ms 开始，Write order 随后从 1050 ms 开始。'] },
        { heading: '3. 区分关键链与余量', paragraphs: ['示意场景中的无空隙链为身份验证 100 ms、库存查询 300 ms、支付 650 ms、写订单 150 ms，总计父跨度的 1200 ms。折扣计算在 300 ms 结束，比支付开始早 100 ms，因此在该场景中有余量。这里只是按给定偏移读数，不证明真实依赖或调度关系。'] },
      ],
      limits: [
        '直接证据：6 个跨度、明确的开始偏移或持续时间、父子归属、服务名，以及 evidence: illustrative 和 unit: ms 元数据。',
        '1200 ms 请求和所有子耗时都是教学数值，不是生产 APM 追踪采样、百分位基准或 SLA。',
        '源文件没有数据库查询、网络重试、排队等待、trace ID、时钟偏差或生产流量采样。',
        '表面关键链来自所给时序；JSON 不证明因果依赖、线程池配置，也不能证明支付在技术上确实被库存查询阻塞。',
      ],
      starterPrompt: '用这份结算瀑布 JSON 解释时序，不要补造 trace。把 POST /checkout 画成 0–1200 ms 父跨度，标出库存查询与折扣计算从 100 ms 开始重叠，并指出经身份验证、库存、支付、写订单的无空隙链并醒目注明所有耗时仅为教学示意，不是生产 APM 数据。',
    },
  },
];

export function galleryEntryFor(galleryId, manifest = galleryManifest) {
  return manifest.entries.find(entry => entry.id === galleryId);
}

export const taskCasePages = taskCases.map(item => item.page);

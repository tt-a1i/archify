export const sourceCases = [
  {
    slug: 'astron-agent-runtime',
    page: 'cases/astron-agent-runtime',
    artifact: 'cases/astron-agent-runtime.architecture.html',
    input: 'cases/astron-agent-runtime.architecture.json',
    diagramType: 'architecture',
    repository: {
      name: 'iflytek/astron-agent',
      url: 'https://github.com/iflytek/astron-agent',
      revision: 'a77c92a9dcd15dc55f5c2b19f778e643cb2e41f1',
    },
    en: {
      title: 'Astron Agent Runtime: Cross-service Source Map — Archify',
      description: "Trace Astron Agent's Console, Agent, Workflow, Knowledge, plugin, Kafka, and storage boundaries against pinned source permalinks, with static-analysis limits.",
      question: 'Which cross-service edges does Astron Agent actually wire, and which architecture assumptions mislead?',
      shortAnswer: [
        'At pinned commit a77c92a, the deployment and client code support eleven cross-service evidence edges: browser-to-console, console-to-API, API-to-Agent, Agent-to-plugins, plugins-to-external AI, API-to-tenant, API-to-workflow, Agent-to-knowledge, workflow-to-knowledge, workflow-to-event bus, and knowledge-to-state storage.',
        'Two boundaries are easy to misread: Workflow also has a public nginx route that bypasses Console Backend, while Kafka is an optional capability because KAFKA_ENABLE defaults to 0 and its service block is commented out. This is independent static source analysis, not upstream endorsement or a runtime trace.',
      ],
      path: [
        { heading: '1. Start at the edge, not only at the Console', paragraphs: ['The default nginx listener proxies port 80 to console-frontend:1881. The frontend Axios client uses a /console-api/ base path, which nginx forwards to console-hub:8080. This establishes the normal browser-to-Console path, but it is not the only public route into the platform.'] },
        { heading: '2. Follow service ownership across HTTP and configuration', paragraphs: ['Console Backend reaches Tenant and Workflow through concrete HTTP clients, while the Agent URL is supplied by deployment configuration rather than one localized direct call. Agent Service reads RUN_LINK_URL for plugin calls and CHUNK_QUERY_URL for knowledge retrieval. Plugin Services then make external HTTP calls through Link and AiTools.'] },
        { heading: '3. Separate workflow, events, and durable state', paragraphs: ['Workflow calls Knowledge through its knowledge node client and can produce events through Kafka middleware. Knowledge depends on configured state stores, but this review does not claim a one-to-one client call for every configured database. The evidence table preserves that difference between a direct call and deployment wiring.'] },
      ],
      evidence: [
        { from: 'users', to: 'console_ui', kind: 'config / deployment wiring', summary: 'Port 80 proxies by default to console-frontend:1881.', sources: [{ path: 'docker/astronAgent/nginx/nginx.conf', line: 46 }, { path: 'docker/astronAgent/nginx/nginx.conf', line: 232, endLine: 234 }] },
        { from: 'console_ui', to: 'console_api', kind: 'direct HTTP/RPC call', summary: 'Axios baseURL and /console-api/ proxy connect the UI to console-hub:8080.', sources: [{ path: 'console/frontend/src/utils/http.ts', line: 463, endLine: 484 }, { path: 'docker/astronAgent/nginx/nginx.conf', line: 218, endLine: 220 }] },
        { from: 'console_api', to: 'agent_service', kind: 'config / deployment wiring', summary: 'AGENT_URL=http://core-agent:${CORE_AGENT_PORT}; no single direct call site was located.', sources: [{ path: 'docker/astronAgent/docker-compose.yaml', line: 850, endLine: 857 }] },
        { from: 'agent_service', to: 'plugin_services', kind: 'direct HTTP/RPC call', summary: 'RUN_LINK_URL is read and session.post targets core-link:18888.', sources: [{ path: 'core/agent/service/plugin/link.py', line: 149, endLine: 158 }, { path: 'docker/astronAgent/docker-compose.yaml', line: 583, endLine: 585 }] },
        { from: 'plugin_services', to: 'external_ai', kind: 'direct HTTP/RPC call', summary: 'Link external HTTP tools and AiTools async HTTP client cross the external boundary.', sources: [{ path: 'core/plugin/link/service/community/tools/http/execution_server.py', line: 637, endLine: 645 }, { path: 'core/plugin/aitools/common/clients/aiohttp_client.py', line: 166, endLine: 172 }] },
        { from: 'console_api', to: 'tenant_service', kind: 'direct HTTP/RPC call', summary: 'HttpTenantGatewayAuthClient POSTs to verifyAppAuthUrl.', sources: [{ path: 'console/backend/hub/src/main/java/com/iflytek/astron/console/hub/service/gateway/impl/HttpTenantGatewayAuthClient.java', line: 64, endLine: 73 }, { path: 'docker/astronAgent/docker-compose.yaml', line: 878 }] },
        { from: 'console_api', to: 'workflow_service', kind: 'direct HTTP/RPC call', summary: 'WorkflowClient uses OkHttp POST and SSE against the configured workflow service.', sources: [{ path: 'console/backend/commons/src/main/java/com/iflytek/astron/console/commons/workflow/WorkflowClient.java', line: 67, endLine: 85 }, { path: 'docker/astronAgent/docker-compose.yaml', line: 850, endLine: 852 }] },
        { from: 'agent_service', to: 'knowledge_service', kind: 'direct HTTP/RPC call', summary: 'Agent posts CHUNK_QUERY_URL to core-knowledge:20010.', sources: [{ path: 'core/agent/service/plugin/knowledge.py', line: 96, endLine: 105 }, { path: 'docker/astronAgent/docker-compose.yaml', line: 588 }] },
        { from: 'workflow_service', to: 'knowledge_service', kind: 'direct HTTP/RPC call', summary: 'The knowledge node asynchronously posts to KNOWLEDGE_BASE_URL or KNOWLEDGE_PRO_BASE_URL.', sources: [{ path: 'core/workflow/engine/nodes/knowledge/knowledge_client.py', line: 89, endLine: 106 }, { path: 'docker/astronAgent/docker-compose.yaml', line: 730, endLine: 731 }] },
        { from: 'workflow_service', to: 'event_bus', kind: 'async event / broker', summary: 'Celery Kafka configuration names the Confluent topic and manager calls producer.produce.', sources: [{ path: 'core/workflow/extensions/middleware/asynchronous/celery_app.py', line: 29, endLine: 34 }, { path: 'core/workflow/extensions/middleware/kafka/manager.py', line: 58, endLine: 68 }] },
        { from: 'knowledge_service', to: 'state_storage', kind: 'config / deployment wiring', summary: 'Redis/MySQL configuration and PostgreSQL, Redis, and MinIO dependencies are declared; individual client calls are not enumerated here.', sources: [{ path: 'docker/astronAgent/docker-compose.yaml', line: 642, endLine: 659 }] },
      ],
      boundaries: [
        { heading: 'Workflow is not reachable only through Console Backend', paragraphs: ['nginx maps the public /workflow/v1/chat/completions route directly to core-workflow:7880. A diagram that shows Console Backend as the sole workflow entrance omits this source-backed public path.'], sources: [{ path: 'docker/astronAgent/nginx/nginx.conf', line: 98, endLine: 105 }] },
        { heading: 'Kafka is optional, not a default deployment dependency', paragraphs: ['KAFKA_ENABLE defaults to 0 in the reviewed configuration, and the Kafka service block is commented out by default. The event-bus edge describes an available capability, not proof that every default deployment starts Kafka.'], sources: [{ path: 'docker/astronAgent/docker-compose.yaml', line: 235, endLine: 251 }, { path: 'docker/astronAgent/docker-compose.yaml', line: 726, endLine: 729 }] },
      ],
      limits: [
        'This article is independent static source analysis. It is not endorsed by the upstream maintainers, and conclusions are limited to iflytek/astron-agent commit a77c92a9dcd15dc55f5c2b19f778e643cb2e41f1.',
        'Direct-call evidence and deployment wiring are labeled separately. In particular, AGENT_URL configuration does not identify one complete caller set, and state-storage wiring does not enumerate every database client.',
        'The eleven edges are a finite reviewed evidence set, not a complete runtime dependency graph. Dynamic discovery, generated clients, external network policy, retries, authentication, and production traffic are outside this review.',
        'No claim is made that the default deployment enables Kafka, that every public route is authenticated in the same way, or that the diagram represents an observed request trace.',
      ],
      starterPrompt: 'Audit Astron Agent only at commit a77c92a9dcd15dc55f5c2b19f778e643cb2e41f1. Rebuild the cross-service evidence table from the eleven cited permalinks, distinguish direct HTTP/RPC calls from deployment wiring, preserve the public nginx workflow route, and mark Kafka optional because KAFKA_ENABLE defaults to 0. Do not infer a complete caller set or runtime trace.',
    },
    zh: {
      title: 'Astron Agent 运行时跨服务源码证据地图 — Archify',
      description: '对照固定提交的 GitHub 永久链接，梳理 Astron Agent 的 Console、Agent、Workflow、Knowledge、插件、Kafka 与存储边界，并明确静态分析不能证明的运行时事实。',
      question: 'Astron Agent 实际连接了哪些跨服务边界，哪些架构图假设最容易误读？',
      shortAnswer: [
        '在固定提交 a77c92a 中，部署配置与客户端代码支持 11 条跨服务证据边：用户到 Console、Console 到 API、API 到 Agent、Agent 到插件、插件到外部 AI、API 到租户、API 到 Workflow、Agent 到 Knowledge、Workflow 到 Knowledge、Workflow 到事件总线，以及 Knowledge 到状态存储。',
        '两大边界最易误读：Workflow 还有一条绕过 Console Backend 的公开 nginx 路由；Kafka 则是可选能力，因为 KAFKA_ENABLE 默认为 0，且 Kafka 服务块默认被注释。本文是独立静态源码分析，不代表上游背书，也不是运行时 trace。',
      ],
      path: [
        { heading: '1. 从边缘入口开始，但不要只看 Console', paragraphs: ['默认 nginx 监听端口 80 并代理到 console-frontend:1881；前端 Axios 使用 /console-api/ 基础路径，由 nginx 转发到 console-hub:8080。这证明常规浏览器到 Console 的路径，但平台入口并不只有这一条。'] },
        { heading: '2. 按服务归属区分 HTTP 直调与配置连线', paragraphs: ['Console Backend 通过具体 HTTP 客户端访问 Tenant 与 Workflow；Agent URL 则来自部署配置，而不是一个已定位的单一直调点。Agent Service 读取 RUN_LINK_URL 调用插件，并通过 CHUNK_QUERY_URL 检索知识；插件服务再由 Link 与 AiTools 发起外部 HTTP 调用。'] },
        { heading: '3. 分开理解 Workflow、事件与持久状态', paragraphs: ['Workflow 通过知识节点客户端访问 Knowledge，也可经 Kafka 中间件产生事件。Knowledge 依赖配置的状态存储，但本轮审查没有把每个配置数据库都虚构为一个客户端调用点；证据表明确区分直接调用与部署 wiring。'] },
      ],
      evidence: [
        { from: 'users', to: 'console_ui', kind: 'config / deployment wiring', summary: '80 端口默认代理到 console-frontend:1881。', sources: [{ path: 'docker/astronAgent/nginx/nginx.conf', line: 46 }, { path: 'docker/astronAgent/nginx/nginx.conf', line: 232, endLine: 234 }] },
        { from: 'console_ui', to: 'console_api', kind: 'direct HTTP/RPC call', summary: 'Axios baseURL 与 /console-api/ 代理把 UI 连到 console-hub:8080。', sources: [{ path: 'console/frontend/src/utils/http.ts', line: 463, endLine: 484 }, { path: 'docker/astronAgent/nginx/nginx.conf', line: 218, endLine: 220 }] },
        { from: 'console_api', to: 'agent_service', kind: 'config / deployment wiring', summary: '配置 AGENT_URL=http://core-agent:${CORE_AGENT_PORT}；静态分析未定位单一直调点。', sources: [{ path: 'docker/astronAgent/docker-compose.yaml', line: 850, endLine: 857 }] },
        { from: 'agent_service', to: 'plugin_services', kind: 'direct HTTP/RPC call', summary: '读取 RUN_LINK_URL 后，以 session.post 访问 core-link:18888。', sources: [{ path: 'core/agent/service/plugin/link.py', line: 149, endLine: 158 }, { path: 'docker/astronAgent/docker-compose.yaml', line: 583, endLine: 585 }] },
        { from: 'plugin_services', to: 'external_ai', kind: 'direct HTTP/RPC call', summary: 'Link 外部 HTTP 工具与 AiTools 异步 HTTP 客户端跨越外部边界。', sources: [{ path: 'core/plugin/link/service/community/tools/http/execution_server.py', line: 637, endLine: 645 }, { path: 'core/plugin/aitools/common/clients/aiohttp_client.py', line: 166, endLine: 172 }] },
        { from: 'console_api', to: 'tenant_service', kind: 'direct HTTP/RPC call', summary: 'HttpTenantGatewayAuthClient 向 verifyAppAuthUrl 发起 POST。', sources: [{ path: 'console/backend/hub/src/main/java/com/iflytek/astron/console/hub/service/gateway/impl/HttpTenantGatewayAuthClient.java', line: 64, endLine: 73 }, { path: 'docker/astronAgent/docker-compose.yaml', line: 878 }] },
        { from: 'console_api', to: 'workflow_service', kind: 'direct HTTP/RPC call', summary: 'WorkflowClient 使用 OkHttp 向配置的 Workflow 服务发起 POST 与 SSE。', sources: [{ path: 'console/backend/commons/src/main/java/com/iflytek/astron/console/commons/workflow/WorkflowClient.java', line: 67, endLine: 85 }, { path: 'docker/astronAgent/docker-compose.yaml', line: 850, endLine: 852 }] },
        { from: 'agent_service', to: 'knowledge_service', kind: 'direct HTTP/RPC call', summary: 'Agent 将 CHUNK_QUERY_URL POST 到 core-knowledge:20010。', sources: [{ path: 'core/agent/service/plugin/knowledge.py', line: 96, endLine: 105 }, { path: 'docker/astronAgent/docker-compose.yaml', line: 588 }] },
        { from: 'workflow_service', to: 'knowledge_service', kind: 'direct HTTP/RPC call', summary: '知识节点异步 POST 到 KNOWLEDGE_BASE_URL 或 KNOWLEDGE_PRO_BASE_URL。', sources: [{ path: 'core/workflow/engine/nodes/knowledge/knowledge_client.py', line: 89, endLine: 106 }, { path: 'docker/astronAgent/docker-compose.yaml', line: 730, endLine: 731 }] },
        { from: 'workflow_service', to: 'event_bus', kind: 'async event / broker', summary: 'Celery Kafka 配置声明 Confluent topic，manager 调用 producer.produce。', sources: [{ path: 'core/workflow/extensions/middleware/asynchronous/celery_app.py', line: 29, endLine: 34 }, { path: 'core/workflow/extensions/middleware/kafka/manager.py', line: 58, endLine: 68 }] },
        { from: 'knowledge_service', to: 'state_storage', kind: 'config / deployment wiring', summary: '配置 Redis/MySQL，并依赖 PostgreSQL、Redis、MinIO；本轮未逐项列出客户端调用点。', sources: [{ path: 'docker/astronAgent/docker-compose.yaml', line: 642, endLine: 659 }] },
      ],
      boundaries: [
        { heading: 'Workflow 并非只能经 Console Backend 访问', paragraphs: ['nginx 将公开 /workflow/v1/chat/completions 直接代理到 core-workflow:7880。如果架构图把 Console Backend 画成唯一 Workflow 入口，就遗漏了这条有源码支撑的公开路径。'], sources: [{ path: 'docker/astronAgent/nginx/nginx.conf', line: 98, endLine: 105 }] },
        { heading: 'Kafka 是可选能力，不是默认部署依赖', paragraphs: ['所审查配置中的 KAFKA_ENABLE 默认为 0，Kafka 服务块也默认被注释。事件总线边描述可用能力，不证明每个默认部署都会启动 Kafka。'], sources: [{ path: 'docker/astronAgent/docker-compose.yaml', line: 235, endLine: 251 }, { path: 'docker/astronAgent/docker-compose.yaml', line: 726, endLine: 729 }] },
      ],
      limits: [
        '本文是独立静态源码分析，不代表上游维护者背书；结论仅限 iflytek/astron-agent 固定提交 a77c92a9dcd15dc55f5c2b19f778e643cb2e41f1。',
        '直接调用证据与部署 wiring 已分别标注。尤其不能把 AGENT_URL 配置当成完整 caller 集合，也不能把状态存储 wiring 当成每个数据库的客户端调用清单。',
        '11 条边是有限审查证据集，不是完整运行时依赖图；动态发现、生成客户端、外部网络策略、重试、鉴权与生产流量均不在本轮审查范围内。',
        '本文不声称默认部署启用 Kafka，不声称所有公开路由采用相同鉴权，也不声称架构图代表一次真实请求 trace。',
      ],
      starterPrompt: '只审查 Astron Agent 固定提交 a77c92a9dcd15dc55f5c2b19f778e643cb2e41f1。依据 11 组固定 GitHub Permalink 重建跨服务证据表，区分直接 HTTP/RPC 调用与部署 wiring，保留 nginx 公开 Workflow 路由，并把 KAFKA_ENABLE 默认 0 的 Kafka 标为可选。不要推断完整 caller 集合或运行时 trace。',
    },
  },
  {
    slug: 'cobra-genman',
    page: 'cases/cobra-genman',
    artifact: 'cases/cobra-genman.architecture.html',
    input: 'cases/cobra-genman.architecture.json',
    diagramType: 'architecture',
    repository: {
      name: 'spf13/cobra',
      url: 'https://github.com/spf13/cobra',
      revision: 'e392f3204db0445f1f4ad47448b04d8c8ad04c2a',
    },
    en: {
      title: 'Cobra GenMan Call Graph and io.Writer Boundary — Archify',
      description: "Follow Cobra's GenMan callers, fillHeader ownership of DisableAutoGenTag, and the exact point where static analysis stops at an unknown io.Writer.",
      question: "How is Cobra's doc.GenMan called, who writes the man header, and where does static analysis stop?",
      shortAnswer: [
        'At pinned commit e392f32, doc_test.ExampleGenMan calls doc.GenMan at doc/man_examples_test.go:33, and doc.GenManTreeFromOpts calls GenMan directly at doc/man_docs.go:78. GenMan is defined at line 104 and calls fillHeader at line 108 with cmd.DisableAutoGenTag.',
        'fillHeader at line 117 constructs the man header and honors DisableAutoGenTag. GenMan then evaluates w.Write(md2man.Render(b)) at line 113, but w is an io.Writer interface: static source analysis cannot determine the concrete runtime writer or the complete caller set, so the diagram ends at an explicit unknown boundary.',
      ],
      path: [
        { heading: '1. Two verified ways into GenMan', paragraphs: ['The external example passes a bytes.Buffer named out to doc.GenMan. The internal tree generator opens a file, copies the supplied header, and passes that file to GenMan. These are two observed call sites, not proof that no other callers exist in downstream programs.'] },
        { heading: '2. GenMan owns orchestration; fillHeader owns header policy', paragraphs: ['GenMan normalizes a nil header, calls fillHeader with the command and its DisableAutoGenTag value, then generates the man body. fillHeader is the function that constructs the header fields and decides whether the automatic generation tag is included.'] },
        { heading: '3. Rendering is known; interface dispatch is not', paragraphs: ['The expression w.Write(md2man.Render(b)) establishes that Markdown is rendered before the bytes are handed to io.Writer.Write. It does not reveal the dynamic type of w. A buffer, an open file, a network wrapper, or a downstream custom writer are all compatible with the static signature.'] },
      ],
      evidence: [
        { from: 'doc_test.ExampleGenMan', to: 'doc.GenMan', kind: 'direct call', summary: 'The example calls doc.GenMan(cmd, header, out).', sources: [{ path: 'doc/man_examples_test.go', line: 33 }] },
        { from: 'doc.GenManTreeFromOpts', to: 'doc.GenMan', kind: 'direct internal call', summary: 'The tree generator returns GenMan(cmd, &headerCopy, f).', sources: [{ path: 'doc/man_docs.go', line: 78 }] },
        { from: 'doc.GenMan', to: 'orchestration', kind: 'definition', summary: 'GenMan accepts *cobra.Command, *GenManHeader, and io.Writer.', sources: [{ path: 'doc/man_docs.go', line: 104 }] },
        { from: 'doc.GenMan', to: 'fillHeader', kind: 'direct call', summary: 'GenMan passes cmd.DisableAutoGenTag into fillHeader.', sources: [{ path: 'doc/man_docs.go', line: 108 }] },
        { from: 'doc.GenMan', to: 'md2man.Render / w.Write', kind: 'render + interface write', summary: 'GenMan renders the generated man body and writes it to io.Writer.', sources: [{ path: 'doc/man_docs.go', line: 113 }] },
        { from: 'fillHeader', to: 'man header', kind: 'header construction', summary: 'fillHeader builds the header and respects DisableAutoGenTag.', sources: [{ path: 'doc/man_docs.go', line: 117 }] },
        { from: 'md2man.Render / w.Write', to: 'concrete io.Writer target', kind: 'static unknown', summary: 'The runtime writer implementation and complete downstream caller set cannot be resolved from this interface call.', sources: [{ path: 'doc/man_docs.go', line: 113 }] },
      ],
      boundaries: [
        { heading: 'Known caller set is finite, not exhaustive', paragraphs: ['The example at line 33 and tree generator at line 78 are verified direct references. Other tests and downstream consumers may call the exported API, so these two arrows must not be read as a complete whole-program caller graph.'], sources: [{ path: 'doc/man_examples_test.go', line: 33 }, { path: 'doc/man_docs.go', line: 78 }] },
        { heading: 'Static unknown: concrete io.Writer target', paragraphs: ['The io.Writer parameter is interface-typed. Source inspection proves the Write call site, but it cannot select a concrete implementation, prove the final filesystem path, or enumerate every runtime caller. The dashed edge is deliberately unresolved.'], sources: [{ path: 'doc/man_docs.go', line: 113 }] },
      ],
      limits: [
        'This article is independent static source analysis, not an endorsement by the Cobra maintainers. Conclusions are limited to spf13/cobra commit e392f3204db0445f1f4ad47448b04d8c8ad04c2a.',
        'The two shown callers are verified source references, not a complete caller set for the exported API. Downstream callers and runtime-selected implementations are outside the fixed repository evidence.',
        'The final io.Writer implementation, filesystem destination, write success, permissions, and runtime side effects are unknown. The diagram does not claim that GenMan always writes a file or always writes to stdout.',
        'The source anchors establish call structure and header policy; they do not prove generated man-page correctness for every command tree or Cobra version.',
      ],
      starterPrompt: 'Audit only spf13/cobra commit e392f3204db0445f1f4ad47448b04d8c8ad04c2a. Trace ExampleGenMan:33 and GenManTreeFromOpts:78 into GenMan:104, show fillHeader:117 receiving DisableAutoGenTag from line 108, and stop at w.Write(md2man.Render(b)):113 with a dashed static-unknown io.Writer edge. Never invent a concrete writer, filesystem path, or complete caller set.',
    },
    zh: {
      title: 'Cobra GenMan 调用图与 io.Writer 未知边界 — Archify',
      description: '沿着固定提交的精确源码锚点，追踪 Cobra GenMan 的调用方、fillHeader 对 DisableAutoGenTag 的处理，以及静态分析在 io.Writer 接口处必须停止的原因。',
      question: 'Cobra 的 doc.GenMan 如何被调用、谁写 man 页头部，静态分析又在哪里停止？',
      shortAnswer: [
        '在固定提交 e392f32 中，doc_test.ExampleGenMan 于 doc/man_examples_test.go:33 调用 doc.GenMan，doc.GenManTreeFromOpts 于 doc/man_docs.go:78 直接调用 GenMan。GenMan 定义在第 104 行，并在第 108 行把 cmd.DisableAutoGenTag 传给 fillHeader。',
        'fillHeader 位于第 117 行，负责构造 man 页头部并尊重 DisableAutoGenTag。随后 GenMan 在第 113 行执行 w.Write(md2man.Render(b))；但 w 是 io.Writer 接口，静态源码分析无法确定运行时具体 writer 或完整 caller 集合，因此交互图在显式未知边界处停止。',
      ],
      path: [
        { heading: '1. 两条已核证的 GenMan 入口', paragraphs: ['外部示例把名为 out 的 bytes.Buffer 传给 doc.GenMan；内部树生成器打开文件、复制传入 header，再把文件传给 GenMan。这两条是已观察到的调用点，不代表下游程序不存在其他调用方。'] },
        { heading: '2. GenMan 负责编排，fillHeader 负责头部策略', paragraphs: ['GenMan 先把 nil header 规范化，再携带命令及其 DisableAutoGenTag 值调用 fillHeader，随后生成 man 正文。fillHeader 才负责构造头部字段，并决定是否包含自动生成标签。'] },
        { heading: '3. 渲染可知，接口派发不可知', paragraphs: ['w.Write(md2man.Render(b)) 证明 Markdown 先被渲染，再把字节交给 io.Writer.Write；但它没有暴露 w 的动态类型。buffer、打开的文件、网络包装器或下游自定义 writer 都符合静态签名。'] },
      ],
      evidence: [
        { from: 'doc_test.ExampleGenMan', to: 'doc.GenMan', kind: 'direct call', summary: '示例调用 doc.GenMan(cmd, header, out)。', sources: [{ path: 'doc/man_examples_test.go', line: 33 }] },
        { from: 'doc.GenManTreeFromOpts', to: 'doc.GenMan', kind: 'direct internal call', summary: '树生成器返回 GenMan(cmd, &headerCopy, f)。', sources: [{ path: 'doc/man_docs.go', line: 78 }] },
        { from: 'doc.GenMan', to: 'orchestration', kind: 'definition', summary: 'GenMan 接收 *cobra.Command、*GenManHeader 与 io.Writer。', sources: [{ path: 'doc/man_docs.go', line: 104 }] },
        { from: 'doc.GenMan', to: 'fillHeader', kind: 'direct call', summary: 'GenMan 将 cmd.DisableAutoGenTag 传入 fillHeader。', sources: [{ path: 'doc/man_docs.go', line: 108 }] },
        { from: 'doc.GenMan', to: 'md2man.Render / w.Write', kind: 'render + interface write', summary: 'GenMan 渲染 man 正文并写入 io.Writer。', sources: [{ path: 'doc/man_docs.go', line: 113 }] },
        { from: 'fillHeader', to: 'man header', kind: 'header construction', summary: 'fillHeader 构造头部并尊重 DisableAutoGenTag。', sources: [{ path: 'doc/man_docs.go', line: 117 }] },
        { from: 'md2man.Render / w.Write', to: 'concrete io.Writer target', kind: 'static unknown', summary: '仅凭该接口调用，无法解析运行时 writer 实现或完整下游 caller 集合。', sources: [{ path: 'doc/man_docs.go', line: 113 }] },
      ],
      boundaries: [
        { heading: '已核证 caller 集合是有限证据，不是穷举', paragraphs: ['第 33 行的示例与第 78 行的树生成器都是已核证直接引用；但其他测试和下游消费者仍可调用这个导出 API，因此两条箭头不能读成完整全程序 caller 图。'], sources: [{ path: 'doc/man_examples_test.go', line: 33 }, { path: 'doc/man_docs.go', line: 78 }] },
        { heading: 'Static unknown：具体 io.Writer 目标', paragraphs: ['io.Writer 参数是接口类型。源码检查能证明 Write 调用点，却不能选出具体实现、证明最终文件路径，或枚举所有运行时调用方；图中的虚线边刻意保持未解析。'], sources: [{ path: 'doc/man_docs.go', line: 113 }] },
      ],
      limits: [
        '本文是独立静态源码分析，不代表 Cobra 维护者背书；结论仅限 spf13/cobra 固定提交 e392f3204db0445f1f4ad47448b04d8c8ad04c2a。',
        '图中两个调用方是已核证源码引用，不是导出 API 的完整 caller 集合；下游调用方与运行时实现选择不在固定仓库证据范围内。',
        '最终 io.Writer 实现、文件系统落点、写入成功与否、权限和运行时副作用均未知；本文不声称 GenMan 总是写文件或总是写到 stdout。',
        '源码锚点证明调用结构与头部策略，不证明每个命令树或 Cobra 版本生成的 man 页都正确。',
      ],
      starterPrompt: '只审查 spf13/cobra 固定提交 e392f3204db0445f1f4ad47448b04d8c8ad04c2a。追踪 ExampleGenMan:33 与 GenManTreeFromOpts:78 到 GenMan:104，展示 fillHeader:117 接收第 108 行的 DisableAutoGenTag，并在 w.Write(md2man.Render(b)):113 处以虚线静态未知 io.Writer 边停止。不要虚构具体 writer、文件路径或完整 caller 集合。',
    },
  },
  {
    slug: 'dify-plugin-sandbox',
    page: 'cases/dify-plugin-sandbox',
    artifact: 'cases/dify-plugin-sandbox.architecture.html',
    input: 'cases/dify-plugin-sandbox.architecture.json',
    diagramType: 'architecture',
    repository: {
      name: 'langgenius/dify',
      url: 'https://github.com/langgenius/dify',
      revision: '8394eb190b16544e0d6c8b005fd18d7f07a00e71',
    },
    en: {
      title: 'Dify Plugin Daemon & Sandbox SSRF Boundaries — Archify',
      description: "Inspect Dify's Nginx /e/ route, plugin_daemon trust_env=False client, sandbox network isolation, and dual Squid SSRF proxies at pinned commit 8394eb1.",
      question: 'How do Dify API, Plugin Daemon, Code Sandbox, and SSRF proxies actually isolate traffic, and which assumptions mislead?',
      shortAnswer: [
        'At pinned commit 8394eb1, Dify wires two distinct ingress paths through Nginx: /console/api, /api, and /v1 route to api:5001, while /e/ proxies directly to plugin_daemon:5002 with Dify-Hook-Url. Internally, API and Celery workers call plugin_daemon via a pooled httpx client that explicitly sets trust_env=False, whereas CodeExecutor calls sandbox:8194 without disabling environment proxy inheritance.',
        'Two network boundaries are easy to misread: sandbox sits solely on the internal-only ssrf_proxy_network and relies on ssrf_proxy:3128 for outbound requests, whereas plugin_daemon attaches to both ssrf_proxy_network and default; and Dify also runs a separate local_sandbox (shellctl:5004) with its own dedicated agent_ssrf_proxy:3128. This is independent static source analysis, not upstream endorsement or a runtime trace.',
      ],
      path: [
        { heading: '1. Nginx splits public traffic between API and Plugin Daemon', paragraphs: ['docker/nginx/conf.d/default.conf.template sends /console/api, /api, and /v1 to api:5001, while location /e/ proxies directly to plugin_daemon:5002 and injects Dify-Hook-Url. Plugin endpoints therefore do not pass through the Python API container on ingress.'] },
        { heading: '2. Asymmetric httpx proxy handling inside Dify API & Workers', paragraphs: ['BasePluginClient builds its pooled httpx.Client with trust_env=False (max_connections=100, max_keepalive_connections=50) and authenticates with X-Api-Key from PLUGIN_DAEMON_KEY. By contrast, _build_code_executor_client constructs httpx.Client without trust_env=False when posting to /v1/sandbox/run with enable_network=True.'] },
        { heading: '3. Two isolated sandbox networks and two Squid proxies', paragraphs: ['The code-execution sandbox attaches only to ssrf_proxy_network (internal: true) and configures HTTP_PROXY/HTTPS_PROXY to http://ssrf_proxy:3128, where Squid blocks to_private_networks and allows .marketplace.dify.ai. Separately, local_sandbox runs shellctl on port 5004 with HTTP_PROXY/HTTPS_PROXY pointed to agent_ssrf_proxy:3128 over local_sandbox_proxy_network.'] },
      ],
      evidence: [
        { from: 'nginx', to: 'api_worker', kind: 'config / deployment wiring', summary: 'Nginx routes /console/api, /api, and /v1 to api:5001.', sources: [{ path: 'docker/nginx/conf.d/default.conf.template', line: 8, endLine: 33 }] },
        { from: 'nginx', to: 'plugin_daemon', kind: 'config / deployment wiring', summary: 'Nginx proxies /e/ directly to plugin_daemon:5002 with Dify-Hook-Url.', sources: [{ path: 'docker/nginx/conf.d/default.conf.template', line: 47, endLine: 52 }] },
        { from: 'api_worker', to: 'plugin_daemon', kind: 'direct HTTP/RPC call', summary: 'Pooled httpx.Client uses PLUGIN_DAEMON_URL, X-Api-Key, and explicit trust_env=False.', sources: [{ path: 'api/core/plugin/impl/base.py', line: 52, endLine: 79 }, { path: 'api/core/plugin/impl/base.py', line: 154, endLine: 187 }] },
        { from: 'plugin_daemon', to: 'api_worker', kind: 'config / deployment wiring', summary: 'Plugin Daemon configures DIFY_INNER_API_URL=http://api:5001 and shares both ssrf_proxy_network and default.', sources: [{ path: 'docker/envs/core-services/plugin-daemon.defaults', line: 69, endLine: 82 }, { path: 'docker/docker-compose.yaml', line: 657, endLine: 678 }] },
        { from: 'api_worker', to: 'sandbox', kind: 'direct HTTP/RPC call', summary: 'CodeExecutor posts to /v1/sandbox/run with enable_network=True using an httpx.Client that omits trust_env=False.', sources: [{ path: 'api/core/helper/code_executor/code_executor.py', line: 19, endLine: 47 }, { path: 'api/core/helper/code_executor/code_executor.py', line: 81, endLine: 105 }] },
        { from: 'sandbox', to: 'ssrf_proxy', kind: 'config / deployment wiring', summary: 'sandbox attaches only to internal ssrf_proxy_network and routes HTTP(S)_PROXY to ssrf_proxy:3128; Squid denies to_private_networks.', sources: [{ path: 'docker/docker-compose.yaml', line: 604, endLine: 620 }, { path: 'docker/envs/core-services/sandbox.defaults', line: 5, endLine: 25 }, { path: 'docker/ssrf_proxy/squid.conf.template', line: 3, endLine: 17 }] },
        { from: 'local_sandbox', to: 'agent_ssrf_proxy', kind: 'config / deployment wiring', summary: 'local_sandbox runs shellctl on 5004 with HTTP(S)_PROXY set to dedicated agent_ssrf_proxy:3128 over local_sandbox_proxy_network.', sources: [{ path: 'docker/docker-compose.yaml', line: 631, endLine: 643 }, { path: 'docker/docker-compose.yaml', line: 813, endLine: 815 }, { path: 'docker/docker-compose.yaml', line: 1421, endLine: 1435 }] },
      ],
      boundaries: [
        { heading: 'Plugin client disables env proxies (trust_env=False), while CodeExecutor does not', paragraphs: ['api/core/plugin/impl/base.py explicitly passes trust_env=False to its pooled httpx.Client so container HTTP_PROXY settings do not hijack api-to-plugin_daemon calls. api/core/helper/code_executor/code_executor.py omits trust_env=False, so misconfigured container proxy environment variables can intercept sandbox calls unless NO_PROXY excludes sandbox.'], sources: [{ path: 'api/core/plugin/impl/base.py', line: 76, endLine: 79 }, { path: 'api/core/helper/code_executor/code_executor.py', line: 43, endLine: 47 }] },
        { heading: 'sandbox is internal-only, whereas plugin_daemon attaches to default and /e/ bypasses api', paragraphs: ['sandbox connects only to ssrf_proxy_network (internal: true), forcing egress through Squid ssrf_proxy:3128. By contrast, plugin_daemon connects to both ssrf_proxy_network and default, and Nginx exposes /e/ directly to plugin_daemon:5002 without traversing api:5001.'], sources: [{ path: 'docker/docker-compose.yaml', line: 619, endLine: 620 }, { path: 'docker/docker-compose.yaml', line: 676, endLine: 678 }, { path: 'docker/nginx/conf.d/default.conf.template', line: 47, endLine: 52 }] },
      ],
      limits: [
        'This article is independent static source analysis, not an endorsement by the Dify maintainers. Conclusions are limited to langgenius/dify commit 8394eb190b16544e0d6c8b005fd18d7f07a00e71.',
        'Direct Python HTTP client calls and Docker Compose / Nginx deployment wiring are labeled separately. Runtime overrides in docker/.env, custom Squid templates, Kubernetes manifests, or external reverse proxies can alter effective routing.',
        'The seven evidence edges cover the Nginx, API/worker, Plugin Daemon, Code Sandbox, Local Sandbox, and Squid SSRF proxy boundary; database, vector store, Redis, and model-provider edges are intentionally outside this scope.',
        'Static source review does not prove live SSRF enforcement, container firewall rules, or production request latency.',
      ],
      starterPrompt: 'Audit only langgenius/dify commit 8394eb190b16544e0d6c8b005fd18d7f07a00e71. Map the Nginx /e/ direct route to plugin_daemon:5002, contrast trust_env=False in api/core/plugin/impl/base.py against code_executor.py, separate internal-only sandbox + ssrf_proxy from dual-network plugin_daemon, and distinguish local_sandbox + agent_ssrf_proxy. Do not infer runtime firewall behavior or undocumented call sites.',
    },
    zh: {
      title: 'Dify Plugin Daemon、Sandbox 与 SSRF 代理源码边界 — Archify',
      description: '对照固定提交 8394eb1 源码永久链接，拆解 Dify 的 Nginx /e/ 直连 plugin_daemon、httpx 代理不对称行为、sandbox 内部隔离网与双 Squid SSRF 代理边界，并明确静态分析范围。',
      question: 'Dify 的 API、Plugin Daemon、Code Sandbox 与 SSRF 代理实际如何隔离流量，哪些架构假设最容易误读？',
      shortAnswer: [
        '在固定提交 8394eb1 中，Nginx 存在两条不同入口：/console/api、/api 与 /v1 代理到 api:5001，而 /e/ 直接代理到 plugin_daemon:5002 并注入 Dify-Hook-Url。在 Python 客户端内部，API/Worker 调用 plugin_daemon 时显式设置 trust_env=False 禁用环境代理，而 CodeExecutor 调用 sandbox:8194 时未关闭环境代理继承。',
        '两大网络边界最易误读：sandbox 仅挂接 internal: true 的 ssrf_proxy_network，出网必须经 ssrf_proxy:3128，而 plugin_daemon 同时挂接 ssrf_proxy_network 与 default；此外 Dify 还单独运行面向 Agent shell 的 local_sandbox（shellctl:5004）及专属 agent_ssrf_proxy:3128。本文为独立静态源码分析，不代表上游背书，也不是运行时 trace。',
      ],
      path: [
        { heading: '1. Nginx 在入口就把 /e/ 直接分流给 Plugin Daemon', paragraphs: ['docker/nginx/conf.d/default.conf.template 将 /console/api、/api、/v1 转发至 api:5001，但 location /e/ 直接代理到 plugin_daemon:5002 并附加 Dify-Hook-Url。插件端点入站流量并不经过 Python API 容器。'] },
        { heading: '2. API/Worker 内部两个 httpx 客户端对代理的处理并不对称', paragraphs: ['BasePluginClient 使用连接池 httpx.Client 时显式声明 trust_env=False（max_connections=100、max_keepalive_connections=50）并携带 PLUGIN_DAEMON_KEY；而 _build_code_executor_client 向 /v1/sandbox/run 发送 enable_network=True 请求时，没有传入 trust_env=False。'] },
        { heading: '3. 两套独立的沙箱隔离网与两台 Squid 代理', paragraphs: ['代码执行 sandbox 仅接入 internal: true 的 ssrf_proxy_network，通过 HTTP_PROXY/HTTPS_PROXY 指向 ssrf_proxy:3128，由 Squid 拦截 to_private_networks 并放行 .marketplace.dify.ai。另一侧 local_sandbox 运行 shellctl:5004，通过 local_sandbox_proxy_network 接入专属 agent_ssrf_proxy:3128。'] },
      ],
      evidence: [
        { from: 'nginx', to: 'api_worker', kind: 'config / deployment wiring', summary: 'Nginx 将 /console/api、/api 与 /v1 路由至 api:5001。', sources: [{ path: 'docker/nginx/conf.d/default.conf.template', line: 8, endLine: 33 }] },
        { from: 'nginx', to: 'plugin_daemon', kind: 'config / deployment wiring', summary: 'Nginx 将 /e/ 直接代理至 plugin_daemon:5002 并设置 Dify-Hook-Url。', sources: [{ path: 'docker/nginx/conf.d/default.conf.template', line: 47, endLine: 52 }] },
        { from: 'api_worker', to: 'plugin_daemon', kind: 'direct HTTP/RPC call', summary: '连接池 httpx.Client 使用 PLUGIN_DAEMON_URL、X-Api-Key，并显式设置 trust_env=False。', sources: [{ path: 'api/core/plugin/impl/base.py', line: 52, endLine: 79 }, { path: 'api/core/plugin/impl/base.py', line: 154, endLine: 187 }] },
        { from: 'plugin_daemon', to: 'api_worker', kind: 'config / deployment wiring', summary: 'Plugin Daemon 配置 DIFY_INNER_API_URL=http://api:5001，同时接入 ssrf_proxy_network 与 default。', sources: [{ path: 'docker/envs/core-services/plugin-daemon.defaults', line: 69, endLine: 82 }, { path: 'docker/docker-compose.yaml', line: 657, endLine: 678 }] },
        { from: 'api_worker', to: 'sandbox', kind: 'direct HTTP/RPC call', summary: 'CodeExecutor 向 /v1/sandbox/run 发起 POST（enable_network=True），其 httpx.Client 未设 trust_env=False。', sources: [{ path: 'api/core/helper/code_executor/code_executor.py', line: 19, endLine: 47 }, { path: 'api/core/helper/code_executor/code_executor.py', line: 81, endLine: 105 }] },
        { from: 'sandbox', to: 'ssrf_proxy', kind: 'config / deployment wiring', summary: 'sandbox 仅接入内部 ssrf_proxy_network，经 ssrf_proxy:3128 出网；Squid 拒绝 to_private_networks。', sources: [{ path: 'docker/docker-compose.yaml', line: 604, endLine: 620 }, { path: 'docker/envs/core-services/sandbox.defaults', line: 5, endLine: 25 }, { path: 'docker/ssrf_proxy/squid.conf.template', line: 3, endLine: 17 }] },
        { from: 'local_sandbox', to: 'agent_ssrf_proxy', kind: 'config / deployment wiring', summary: 'local_sandbox 在 5004 运行 shellctl，通过 local_sandbox_proxy_network 走专属 agent_ssrf_proxy:3128。', sources: [{ path: 'docker/docker-compose.yaml', line: 631, endLine: 643 }, { path: 'docker/docker-compose.yaml', line: 813, endLine: 815 }, { path: 'docker/docker-compose.yaml', line: 1421, endLine: 1435 }] },
      ],
      boundaries: [
        { heading: 'Plugin 客户端显式禁用环境代理（trust_env=False），CodeExecutor 未禁用', paragraphs: ['api/core/plugin/impl/base.py 在创建连接池 httpx.Client 时显式传入 trust_env=False，避免容器内的 HTTP_PROXY 劫持 api 到 plugin_daemon 的内网请求；而 api/core/helper/code_executor/code_executor.py 未传入该参数，若容器配置了全局代理且 NO_PROXY 漏掉 sandbox，代码执行调用可能被代理拦截。'], sources: [{ path: 'api/core/plugin/impl/base.py', line: 76, endLine: 79 }, { path: 'api/core/helper/code_executor/code_executor.py', line: 43, endLine: 47 }] },
        { heading: 'sandbox 仅在内部隔离网，而 plugin_daemon 双网挂接且 /e/ 绕过 api', paragraphs: ['sandbox 仅连接 internal: true 的 ssrf_proxy_network，出网必须经过 Squid ssrf_proxy:3128；但 plugin_daemon 同时挂接 ssrf_proxy_network 与 default，且 Nginx 直接把 /e/ 暴露给 plugin_daemon:5002，不经 api:5001。'], sources: [{ path: 'docker/docker-compose.yaml', line: 619, endLine: 620 }, { path: 'docker/docker-compose.yaml', line: 676, endLine: 678 }, { path: 'docker/nginx/conf.d/default.conf.template', line: 47, endLine: 52 }] },
      ],
      limits: [
        '本文是独立静态源码分析，不代表 Dify 维护者背书；结论仅限 langgenius/dify 固定提交 8394eb190b16544e0d6c8b005fd18d7f07a00e71。',
        'Python 直接 HTTP 调用与 Docker Compose / Nginx 部署连线已分别标注；docker/.env 覆写、自定义 Squid 模板、K8s 部署或外部反向代理都可能改变实际流量路径。',
        '7 条证据边聚焦 Nginx、API/Worker、Plugin Daemon、Code Sandbox、Local Sandbox 与 Squid SSRF 代理边界；数据库、向量库、Redis 与模型供应商调用不在本轮范围内。',
        '静态源码核对不能证明运行期 SSRF 拦截生效、容器防火墙规则或生产请求延迟。',
      ],
      starterPrompt: '只审查 langgenius/dify 固定提交 8394eb190b16544e0d6c8b005fd18d7f07a00e71。梳理 Nginx /e/ 直连 plugin_daemon:5002，对比 api/core/plugin/impl/base.py 的 trust_env=False 与 code_executor.py 的差异，区分仅挂内部网的 sandbox + ssrf_proxy 与双网 plugin_daemon，并单独标出 local_sandbox + agent_ssrf_proxy。不要推断运行期防火墙行为或未核证调用点。',
    },
  },
];

export const sourceCasePages = sourceCases.map(item => item.page);

export function githubPermalink(repository, source) {
  const range = source.endLine && source.endLine !== source.line ? `L${source.line}-L${source.endLine}` : `L${source.line}`;
  return `${repository.url}/blob/${repository.revision}/${source.path}#${range}`;
}

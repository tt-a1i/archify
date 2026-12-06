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
];

export const sourceCasePages = sourceCases.map(item => item.page);

export function githubPermalink(repository, source) {
  const range = source.endLine && source.endLine !== source.line ? `L${source.line}-L${source.endLine}` : `L${source.line}`;
  return `${repository.url}/blob/${repository.revision}/${source.path}#${range}`;
}

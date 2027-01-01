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
      title: 'Astron Agent Architecture Diagram: Cross-service Map — Archify',
      description: "Astron Agent architecture diagram: trace Console, Agent, Workflow, Knowledge, plugin, Kafka, and storage boundaries via pinned permalinks at a77c92a.",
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
      title: 'Astron Agent 架构图：跨服务源码证据与边界 — Archify',
      description: 'Astron Agent 架构图：对照固定提交 a77c92a 永久链接，梳理 Console、Agent、Workflow、Knowledge、插件、Kafka 与存储边界，并明确静态分析不能证明的运行时事实。',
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
      title: 'Cobra GenMan Architecture Diagram: Call Graph — Archify',
      description: "Cobra GenMan architecture diagram: follow callers, fillHeader ownership of DisableAutoGenTag, and where static analysis stops at io.Writer (e392f32).",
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
      title: 'Cobra 架构图：GenMan 调用图与 io.Writer 边界 — Archify',
      description: 'Cobra GenMan 架构图：沿固定提交 e392f32 源码锚点，追踪调用方、fillHeader 对 DisableAutoGenTag 的处理，以及静态分析在 io.Writer 接口处停止的原因。',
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
      title: 'Dify Architecture Diagram: Plugin & SSRF Proxy — Archify',
      description: 'Dify architecture diagram at 8394eb1: trace how Plugin Daemon and Code Sandbox handle HTTP proxy settings and which network enforces SSRF isolation.',
      question: 'Why do Dify Plugin Daemon and Code Sandbox use different proxy settings, and where is SSRF isolation enforced?',
      shortAnswer: [
        'At Dify commit 8394eb1, check which client sent the request. The API and workers call Plugin Daemon with trust_env=False, ignoring environment proxies. The Code Sandbox client leaves environment proxy discovery enabled.',
        'Then check container networks. Code Sandbox sits only on ssrf_proxy_network and uses ssrf_proxy:3128 for outbound traffic. Plugin Daemon also joins the default network. These settings alone cannot establish the route a live request took.',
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
      title: 'Dify 架构图：插件与代码沙箱 SSRF 代理排查 — Archify',
      description: 'Dify 架构图：从固定提交 8394eb1 排查 Plugin Daemon 与 Code Sandbox 代理差异，核对 httpx trust_env 设置、容器网络与 SSRF 代理隔离边界。',
      question: 'Dify Plugin Daemon 和 Code Sandbox 为何走不同代理？SSRF 隔离在哪一层生效？',
      shortAnswer: [
        '先查发起请求的客户端。在 Dify 固定提交 8394eb1 中，API 和 Worker 调用 Plugin Daemon 时设置 trust_env=False，忽略环境代理。调用 Code Sandbox 的客户端则保留了环境代理继承。',
        '再查容器出网。Code Sandbox 只接入内部网络 ssrf_proxy_network，通过 ssrf_proxy:3128 出网。Plugin Daemon 还接入 default 网络。仅凭这些配置无法确认某次请求实际走了哪条路径。',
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
  {
    slug: 'browser-use-repl-guard',
    page: 'cases/browser-use-repl-guard',
    artifact: 'cases/browser-use-repl-guard.architecture.html',
    input: 'cases/browser-use-repl-guard.architecture.json',
    diagramType: 'architecture',
    repository: {
      name: 'browser-use/browser-use',
      url: 'https://github.com/browser-use/browser-use',
      revision: '30dffbb9285e7bd8d2c81698d8a4712d5953ada5',
    },
    en: {
      title: 'Browser-Use Architecture Diagram: REPL & Guard — Archify',
      description: "Browser-Use 1.0 architecture diagram: trace Pydantic AI Python REPL, browser-harness daemon buffer, and CDP Fetch.enable domain guard at 30dffbb.",
      question: 'How does Browser-Use 1.0 execute cells over browser-harness, and where do its domain guard and event buffer stop?',
      shortAnswer: [
        'At pinned commit 30dffbb, Browser-Use 1.0 replaces 0.x action-dict tool calling and security_watchdog.py with a Pydantic AI agent loop calling one sequential python tool. The host Repl parent runs worker.py in its own subprocess group over a local socket, and the worker drives Chrome through the browser-harness daemon while killing only the worker process tree on cell timeouts so workspace files and Chrome survive.',
        'Two runtime boundaries are easy to misread: domains.Guard is explicitly a guard for an aligned model rather than a sandbox—Fetch.enable filters only Document requests (iframes, fetch, and images pass), the REPL subprocess has its own Python networking outside the browser, and setting allowed_domains ignores prohibited_domains; and ax.AxHelpers polls a 500-event buffer shared by every client of one BU_NAME daemon. This is independent static source analysis, not upstream endorsement or a runtime trace.',
      ],
      path: [
        { heading: '1. Sequential Python REPL cells replace 0.x action schemas', paragraphs: ['browser_use/agent/loop.py wires a Pydantic AI Agent with Tool(python, sequential=True) plus finish and finish_from_repl. Each cell executes through Repl.call("exec", code, ...), while Repl spawns worker.py with python -P in its own process group so _kill_tree can terminate runaway child processes without tearing down Chrome.'] },
        { heading: '2. Worker IPC and the shared browser-harness event buffer', paragraphs: ['Inside worker.py, check_url() rejects disallowed URLs before helper calls navigate, and ultrafast mode wraps cdp() in ax.AxHelpers (bu). A background thread polls EVENT_BUFFER = 500 from the browser-harness daemon; because every client on the same BU_NAME daemon shares that buffer, concurrent agents or CLI sessions on one daemon can drop each other’s dialog and network events.'] },
        { heading: '3. Three-layer domain enforcement and its explicit non-sandbox ceiling', paragraphs: ['Browser attaches domains.Guard on its own CDP WebSocket, calling Fetch.enable with resourceType="Document" and failing disallowed main-frame navigations with Fetch.failRequest(errorReason="BlockedByClient"), followed by post-cell sweep() tab resets. As documented in domains.py, subresources and iframes are unfiltered, Python networking in the REPL bypasses the browser guard, and allowed_domains supersedes prohibited_domains.'] },
      ],
      evidence: [
        { from: 'agent_loop', to: 'repl_parent', kind: 'direct call', summary: 'Pydantic AI Agent exposes sequential python() tool that invokes repl.call("exec", code, timeout).', sources: [{ path: 'browser_use/agent/loop.py', line: 176, endLine: 214 }, { path: 'browser_use/agent/loop.py', line: 1209, endLine: 1228 }] },
        { from: 'repl_parent', to: 'repl_worker', kind: 'process / socket IPC', summary: 'Repl spawns python -P worker.py in its own process group over a local socket and uses _kill_tree on timeout.', sources: [{ path: 'browser_use/repl/session.py', line: 222, endLine: 235 }, { path: 'browser_use/repl/session.py', line: 304, endLine: 412 }] },
        { from: 'repl_worker', to: 'harness_daemon', kind: 'IPC relay', summary: 'worker.py loads browser_harness helpers, enforces check_url(), and wires ax.AxHelpers(cdp) against the daemon IPC.', sources: [{ path: 'browser_use/repl/worker.py', line: 525, endLine: 595 }, { path: 'browser_use/repl/worker.py', line: 969 }] },
        { from: 'harness_daemon', to: 'chrome_cdp', kind: 'shared event buffer', summary: 'ax.py polls EVENT_BUFFER=500 from the daemon buffer shared across every client on one BU_NAME daemon.', sources: [{ path: 'browser_use/ax.py', line: 1, endLine: 9 }, { path: 'browser_use/ax.py', line: 38, endLine: 39 }] },
        { from: 'domain_guard', to: 'chrome_cdp', kind: 'separate CDP Fetch guard', summary: 'Browser instantiates Guard(ws, self.domains) with Fetch.enable (Document only), BlockedByClient failures, and _sweep().', sources: [{ path: 'browser_use/browser/browser.py', line: 1001, endLine: 1012 }, { path: 'browser_use/browser/browser.py', line: 1088, endLine: 1090 }, { path: 'browser_use/domains.py', line: 356, endLine: 456 }] },
        { from: 'domain_guard', to: 'policy_limits', kind: 'policy boundary', summary: 'allowed_domains ignores prohibited_domains; iframes, subresources, and REPL Python networking are not filtered.', sources: [{ path: 'browser_use/domains.py', line: 14, endLine: 19 }, { path: 'browser_use/domains.py', line: 206, endLine: 208 }] },
      ],
      boundaries: [
        { heading: 'domains.Guard is an aligned-model guard, not a network sandbox', paragraphs: ['Fetch.enable intercepts only resourceType: "Document" on main frames. Subresources (fetch, images, iframes) pass unfiltered, Python code inside the REPL subprocess can open network sockets outside Chrome, and setting allowed_domains causes prohibited_domains to be ignored with only a warning log.'], sources: [{ path: 'browser_use/domains.py', line: 14, endLine: 19 }, { path: 'browser_use/domains.py', line: 206, endLine: 208 }, { path: 'browser_use/domains.py', line: 356 }] },
        { heading: 'One browser-harness daemon shares its 500-event buffer across all clients', paragraphs: ['Ultrafast mode reads CDP dialogs and network events from the browser-harness daemon buffer (EVENT_BUFFER = 500) via a background thread. Sharing one BU_NAME daemon between two agents or an external browser-harness CLI can cause one client to drain events needed by another.'], sources: [{ path: 'browser_use/ax.py', line: 3, endLine: 8 }, { path: 'browser_use/ax.py', line: 39 }] },
      ],
      limits: [
        'This article is independent static source analysis, not an endorsement by the Browser-Use maintainers. Conclusions are limited to browser-use/browser-use commit 30dffbb9285e7bd8d2c81698d8a4712d5953ada5.',
        'The six evidence rows cover the Pydantic AI loop, REPL subprocess lifecycle, browser-harness event buffer, and domains.py Guard; cloud browser provisioning, proxy rotation, and external browser-harness daemon internals are outside this scope.',
        'Static source review does not prove OS-level container isolation, Chrome version-specific CDP behavior, or runtime race outcomes when a CDP WebSocket drops.',
        'Readers migrating from 0.x should verify against MIGRATING.md and their pinned package version rather than assuming 0.x watchdog classes still exist.',
      ],
      starterPrompt: 'Audit only browser-use/browser-use commit 30dffbb9285e7bd8d2c81698d8a4712d5953ada5. Map the Pydantic AI sequential python() tool in loop.py, Repl process-group lifecycle in session.py, worker.py + browser-harness shared EVENT_BUFFER=500 in ax.py, and domains.py Guard (Document-only Fetch.enable, allowed_domains ignoring prohibited_domains, unfiltered subresources and REPL Python networking). Do not infer 0.x watchdog classes or external daemon internals.',
    },
    zh: {
      title: 'Browser-Use 架构图：REPL、守护进程与域名守卫 — Archify',
      description: 'Browser-Use 1.0 架构图：对照固定提交 30dffbb 永久链接，拆解 Python REPL、browser-harness 共享事件缓冲与 CDP 域名守卫非沙箱边界。',
      question: 'Browser-Use 1.0 如何经由 Python REPL 与 browser-harness 驱动浏览器，其域名守卫与事件缓冲又在哪里停下？',
      shortAnswer: [
        '在固定提交 30dffbb 中，Browser-Use 1.0 已用 Pydantic AI 单一串行 python 工具取代 0.x 的动作字典调用与 security_watchdog.py。宿主 Repl 通过本地 Socket 启动独立进程组内的 worker.py 子进程，由 worker 经 browser-harness 守护进程操控 Chrome；单步超时时仅用 _kill_tree 杀掉 worker 进程树，工作区文件与 Chrome 实例保持存活。',
        '两大运行边界最易误读：domains.Guard 明确只是面向对齐模型的守卫而非安全沙箱——Fetch.enable 仅拦截主文档（Document），iframe 与 fetch/图片子资源直接放行，REPL 内的 Python 网络请求也不经浏览器，且设置 allowed_domains 时会忽略 prohibited_domains；同时 ax.AxHelpers 轮询单个 BU_NAME 守护进程下所有客户端共享的 500 条事件缓冲。本文为独立静态源码分析，不代表上游背书，也不是运行时 trace。',
      ],
      path: [
        { heading: '1. 串行 Python REPL 单元格取代 0.x 动作 Schema', paragraphs: ['browser_use/agent/loop.py 为 Pydantic AI Agent 绑定 Tool(python, sequential=True) 与 finish/finish_from_repl。每步代码经 Repl.call("exec", code, ...) 发送给以 python -P 启动的独立进程组 worker.py，超时由 _kill_tree 清理子进程树而不关闭浏览器。'] },
        { heading: '2. Worker IPC 与共享的 browser-harness 事件缓冲', paragraphs: ['worker.py 先用 check_url() 在导航前拦截违规 URL，并在 ultrafast 模式下用 ax.AxHelpers(cdp)（即 bu）封装操作。后台线程从 browser-harness 守护进程读取 EVENT_BUFFER = 500 缓冲区；由于同一 BU_NAME 守护进程的所有客户端共享该缓冲，多 Agent 或 CLI 共用同一守护进程会导致弹窗与网络事件漏读。'] },
        { heading: '3. 三层域名守卫及其明确的非沙箱上限', paragraphs: ['Browser 在独立 CDP WebSocket 上启动 domains.Guard，启用 resourceType="Document" 的 Fetch.enable，对违规主文档返回 BlockedByClient，并在每个单元格结束后执行 sweep() 重置残留标签页。源码同时明确指出：子资源与 iframe 不过滤、REPL 自身 Python 联网不受浏览器约束，且配置 allowed_domains 后 prohibited_domains 会被忽略。'] },
      ],
      evidence: [
        { from: 'agent_loop', to: 'repl_parent', kind: '直接调用', summary: 'Pydantic AI Agent 注册串行 python() 工具，通过 repl.call("exec", code, timeout) 执行代码单元。', sources: [{ path: 'browser_use/agent/loop.py', line: 176, endLine: 214 }, { path: 'browser_use/agent/loop.py', line: 1209, endLine: 1228 }] },
        { from: 'repl_parent', to: 'repl_worker', kind: '进程 / Socket IPC', summary: 'Repl 在独立进程组内以 python -P 启动 worker.py 并通过本地 Socket 通信，超时执行 _kill_tree。', sources: [{ path: 'browser_use/repl/session.py', line: 222, endLine: 235 }, { path: 'browser_use/repl/session.py', line: 304, endLine: 412 }] },
        { from: 'repl_worker', to: 'harness_daemon', kind: 'IPC 中继', summary: 'worker.py 加载 browser_harness helpers、执行 check_url() 预检，并构造 ax.AxHelpers(cdp) 对接守护进程。', sources: [{ path: 'browser_use/repl/worker.py', line: 525, endLine: 595 }, { path: 'browser_use/repl/worker.py', line: 969 }] },
        { from: 'harness_daemon', to: 'chrome_cdp', kind: '共享事件缓冲', summary: 'ax.py 后台线程从同一 BU_NAME 守护进程共享的 EVENT_BUFFER=500 缓冲中读取 CDP 事件。', sources: [{ path: 'browser_use/ax.py', line: 1, endLine: 9 }, { path: 'browser_use/ax.py', line: 38, endLine: 39 }] },
        { from: 'domain_guard', to: 'chrome_cdp', kind: '独立 CDP Fetch 守卫', summary: 'Browser 启动 Guard(ws, self.domains)，通过仅限 Document 的 Fetch.enable、BlockedByClient 与 _sweep() 拦截违规主文档。', sources: [{ path: 'browser_use/browser/browser.py', line: 1001, endLine: 1012 }, { path: 'browser_use/browser/browser.py', line: 1088, endLine: 1090 }, { path: 'browser_use/domains.py', line: 356, endLine: 456 }] },
        { from: 'domain_guard', to: 'policy_limits', kind: '策略边界', summary: '设置 allowed_domains 会忽略 prohibited_domains；iframe、子资源与 REPL 的 Python 联网均不被拦截。', sources: [{ path: 'browser_use/domains.py', line: 14, endLine: 19 }, { path: 'browser_use/domains.py', line: 206, endLine: 208 }] },
      ],
      boundaries: [
        { heading: 'domains.Guard 是对齐模型守卫，而非网络沙箱', paragraphs: ['Fetch.enable 仅拦截主框架的 Document 请求；fetch、图片、iframe 等子资源全部放行，worker 子进程里的 Python 代码可直接发起非浏览器网络请求，且同时配置 allowed_domains 与 prohibited_domains 时后者会被忽略（仅打印 warning）。'], sources: [{ path: 'browser_use/domains.py', line: 14, endLine: 19 }, { path: 'browser_use/domains.py', line: 206, endLine: 208 }, { path: 'browser_use/domains.py', line: 356 }] },
        { heading: '单个 browser-harness 守护进程的 500 条事件缓冲由所有客户端共享', paragraphs: ['ultrafast 模式通过后台线程从守护进程的 EVENT_BUFFER = 500 缓冲区读取弹窗与网络事件。若多个 Agent 或 browser-harness CLI 共用同一个 BU_NAME 守护进程，一方读走缓冲事件会导致另一方漏掉弹窗或网络通知。'], sources: [{ path: 'browser_use/ax.py', line: 3, endLine: 8 }, { path: 'browser_use/ax.py', line: 39 }] },
      ],
      limits: [
        '本文是独立静态源码分析，不代表 Browser-Use 维护者背书；结论仅限 browser-use/browser-use 固定提交 30dffbb9285e7bd8d2c81698d8a4712d5953ada5。',
        '6 条证据覆盖 Pydantic AI 主循环、REPL 子进程生命周期、browser-harness 事件缓冲与 domains.py 守卫；云浏览器调度、代理轮换及外部 browser-harness 守护进程内部实现不在本轮范围内。',
        '静态源码核对不能证明操作系统级容器隔离、特定 Chrome 版本的 CDP 细节，或 CDP WebSocket 断连瞬间的竞态结果。',
        '从 0.x 迁移的读者应结合 MIGRATING.md 与实际锁定版本核对，切勿把旧版 watchdog 架构直接套用到 1.0。',
      ],
      starterPrompt: '只审查 browser-use/browser-use 固定提交 30dffbb9285e7bd8d2c81698d8a4712d5953ada5。梳理 loop.py 的串行 python() 工具、session.py 的 Repl 进程组生命周期、worker.py 与 ax.py 的共享 EVENT_BUFFER=500，以及 domains.py Guard（仅拦截 Document 的 Fetch.enable、allowed_domains 忽略 prohibited_domains、不过滤子资源与 REPL Python 联网）。不要套用 0.x watchdog 类或虚构外部守护进程内部实现。',
    },
  },
  {
    slug: 'cline-plugin-hook-sandbox',
    page: 'cases/cline-plugin-hook-sandbox',
    artifact: 'cases/cline-plugin-hook-sandbox.architecture.html',
    input: 'cases/cline-plugin-hook-sandbox.architecture.json',
    diagramType: 'architecture',
    repository: {
      name: 'cline/cline',
      url: 'https://github.com/cline/cline',
      revision: 'fa6a3452b84b64cf6b04c59aebdb42f1386c540a',
    },
    en: {
      title: 'Cline Architecture Diagram: Plugin & Hook Sandbox — Archify',
      description: "Cline architecture diagram: trace PluginRegistry worker transport, WorkerSandbox non-security boundary, detached hooks, and CLI tool policies (fa6a345).",
      question: 'How does Cline isolate plugins, workspace hooks, and tool approvals in its SDK and CLI runtime—and where do those boundaries stop?',
      shortAnswer: [
        'At pinned commit fa6a345, Cline’s core SDK builds each session runtime through RuntimeBuilder: merging toolPolicies["*"] with per-tool rules, injecting a Plan-mode beforeTool command guard, and separating agent-plugin MCP clients (with restrictConfiguredHeadersToOrigin: true) from user settings MCP servers. For plugins, loadSandboxedPlugins() defaults to SubprocessSandbox and refuses to fall back onto the host main thread when plugin-sandbox-bootstrap.js is missing—yet PluginRegistry.startWorkerCopy() explicitly selects transport: "worker".',
        'Three boundaries are easy to misread from naming alone: WorkerSandbox runs in a node:worker_threads Worker and explicitly documents that it shares the host process (memory limit, cwd, env snapshot, native addons), making it fault isolation rather than a security boundary; agent_start and agent_resume workspace hooks run fire-and-forget detached with ignored stdio by default (unless blockingRunStartHooks is enabled), whereas tool_call hooks block with env: process.env; and toggling CLI interactive auto-approve off still keeps 7 SAFE_AUTO_APPROVE_TOOL_NAMES approved unless explicitly overridden. This is independent static source analysis, not upstream endorsement or a runtime trace.',
      ],
      path: [
        { heading: '1. RuntimeBuilder merges tool policies, Plan-mode guards, and origin-locked plugin MCP clients', paragraphs: ['sdk/packages/core/src/runtime/orchestration/runtime-builder.ts evaluates tool enablement by merging toolPolicies["*"] with per-tool overrides, injects createPlanModeCommandGuardExtension() as a beforeTool extension whenever mode === "plan" so read-only investigation still blocks file-editing run_commands, and routes agent-plugin MCP servers through a separate client factory with restrictConfiguredHeadersToOrigin: true.'] },
        { heading: '2. PluginRegistry selects WorkerSandbox despite SubprocessSandbox being the lower-level default', paragraphs: ['Although loadSandboxedPlugins() defaults to SubprocessSandbox (spawning node/bun or a compiled Bun binary via BUN_BE_BUN=1) and fails closed with PluginBootstrapMissingError if no bootstrap exists, PluginRegistry.startWorkerCopy() explicitly passes transport: "worker" with a 5-failure circuit breaker and 30-minute idle reclaim. WorkerSandbox isolates module graphs and timers and can terminate() hung plugins, but shares the host process memory limit, cwd, env snapshot, and native addons.'] },
        { heading: '3. Blocking tool_call hooks vs detached run-start hooks, and CLI vs desktop approval gates', paragraphs: ['hook-file-hooks.ts spawns workspace hook scripts with env: process.env: tool_call hooks run blocking (120s timeout) and parse HOOK_CONTROL\\t JSON with a 1-second EXIT_OUTPUT_GRACE_MS pipe cleanup so lingering grandchildren do not hang the host, while agent_start and agent_resume stay fire-and-forget detached unless blockingRunStartHooks is turned on. On the approval side, CLI interactive mode keeps 7 read/ask/skills tools auto-approved when toggled off, and desktop approval falls back to 200ms JSON file polling that fails closed after 5 minutes.'] },
      ],
      evidence: [
        { from: 'runtime_builder', to: 'plugin_registry', kind: 'extension & MCP wiring', summary: 'RuntimeBuilder wires extensions and routes agent-plugin MCP servers through a separate factory with restrictConfiguredHeadersToOrigin: true.', sources: [{ path: 'sdk/packages/core/src/runtime/orchestration/runtime-builder.ts', line: 234, endLine: 243 }, { path: 'sdk/packages/core/src/runtime/orchestration/runtime-builder.ts', line: 595, endLine: 598 }, { path: 'sdk/packages/core/src/runtime/orchestration/runtime-builder.ts', line: 615, endLine: 633 }] },
        { from: 'plugin_registry', to: 'worker_sandbox', kind: 'worker_threads transport', summary: 'PluginRegistry.startWorkerCopy explicitly passes transport: "worker" (5-failure breaker); WorkerSandbox shares host process memory, cwd, env, and native addons.', sources: [{ path: 'sdk/packages/core/src/extensions/plugin/plugin-registry.ts', line: 34, endLine: 40 }, { path: 'sdk/packages/core/src/extensions/plugin/plugin-registry.ts', line: 549, endLine: 560 }, { path: 'sdk/packages/core/src/runtime/tools/worker-sandbox.ts', line: 80, endLine: 90 }] },
        { from: 'plugin_registry', to: 'subprocess_sandbox', kind: 'alternate child transport', summary: 'loadSandboxedPlugins defaults to SubprocessSandbox (node/bun or BUN_BE_BUN=1) and fails closed if plugin-sandbox-bootstrap.js is missing, but PluginRegistry overrides it to worker.', sources: [{ path: 'sdk/packages/core/src/extensions/plugin/plugin-sandbox.ts', line: 351, endLine: 366 }, { path: 'sdk/packages/core/src/extensions/plugin/plugin-sandbox.ts', line: 500, endLine: 521 }, { path: 'sdk/packages/core/src/runtime/tools/subprocess-sandbox.ts', line: 101, endLine: 186 }] },
        { from: 'runtime_builder', to: 'tool_policy_gate', kind: 'policy & file-IPC approval', summary: 'RuntimeBuilder merges toolPolicies["*"]; CLI keeps 7 SAFE_AUTO_APPROVE_TOOL_NAMES approved when toggled off; desktop IPC polls JSON files every 200ms up to 5 minutes.', sources: [{ path: 'sdk/packages/core/src/runtime/orchestration/runtime-builder.ts', line: 76, endLine: 87 }, { path: 'apps/cli/src/runtime/tool-policies.ts', line: 3, endLine: 48 }, { path: 'sdk/packages/core/src/runtime/tools/tool-approval.ts', line: 29, endLine: 102 }] },
        { from: 'runtime_builder', to: 'hook_runner', kind: 'Plan guard & hook dispatch', summary: 'Plan mode injects createPlanModeCommandGuardExtension() as a beforeTool hook; hook-file-hooks.ts leaves agent_start/agent_resume detached unless blockingRunStartHooks is set.', sources: [{ path: 'sdk/packages/core/src/runtime/orchestration/runtime-builder.ts', line: 585, endLine: 598 }, { path: 'sdk/packages/core/src/hooks/hook-file-hooks.ts', line: 102, endLine: 111 }, { path: 'sdk/packages/core/src/hooks/hook-file-hooks.ts', line: 771, endLine: 858 }] },
        { from: 'hook_runner', to: 'hook_child_proc', kind: 'OS child spawn', summary: 'runSubprocessEvent spawns workspace hooks with process.env, parses HOOK_CONTROL\\t JSON on blocking hooks, and drops pipes after EXIT_OUTPUT_GRACE_MS=1000.', sources: [{ path: 'sdk/packages/core/src/hooks/subprocess-runner.ts', line: 21, endLine: 21 }, { path: 'sdk/packages/core/src/hooks/subprocess-runner.ts', line: 68, endLine: 97 }, { path: 'sdk/packages/core/src/hooks/subprocess-runner.ts', line: 195, endLine: 281 }] },
      ],
      boundaries: [
        { heading: 'PluginRegistry runs plugins in WorkerSandbox, which is fault isolation rather than a security boundary', paragraphs: ['Although loadSandboxedPlugins() defaults to SubprocessSandbox, PluginRegistry.startWorkerCopy() explicitly passes transport: "worker". As documented in worker-sandbox.ts, a worker thread isolates its module graph and can be terminated mid-loop, but it shares the host process memory limit, cwd, env snapshot, and native addons.'], sources: [{ path: 'sdk/packages/core/src/extensions/plugin/plugin-registry.ts', line: 549, endLine: 551 }, { path: 'sdk/packages/core/src/runtime/tools/worker-sandbox.ts', line: 86, endLine: 90 }] },
        { heading: 'Run-start hooks ignore cancel and contextModification by default while tool hooks inherit process.env', paragraphs: ['In hook-file-hooks.ts, blockingRunStartHooks is off by default, so agent_start and agent_resume hooks spawn detached with ignored stdio and cannot cancel runs or inject context unless the host opts in. Blocking tool_call hooks receive env: process.env and rely on EXIT_OUTPUT_GRACE_MS (1,000 ms) to destroy stdio pipes if a hook leaves a grandchild running.'], sources: [{ path: 'sdk/packages/core/src/hooks/hook-file-hooks.ts', line: 102, endLine: 111 }, { path: 'sdk/packages/core/src/hooks/hook-file-hooks.ts', line: 799, endLine: 817 }, { path: 'sdk/packages/core/src/hooks/subprocess-runner.ts', line: 195, endLine: 201 }, { path: 'sdk/packages/core/src/hooks/subprocess-runner.ts', line: 273, endLine: 281 }] },
      ],
      limits: [
        'This article is independent static source analysis, not an endorsement by the Cline maintainers. Conclusions are limited to cline/cline commit fa6a3452b84b64cf6b04c59aebdb42f1386c540a.',
        'The six evidence rows cover sdk/packages/core runtime orchestration, plugin sandbox transports, workspace hook execution, and CLI/desktop tool policy gates; the legacy VS Code extension webview host (apps/vscode), JetBrains packaging, and cloud session endpoints are outside this scope.',
        'Static source review does not prove OS-level container sandboxing, filesystem permissions on approvalDir, or runtime behavior of third-party plugins and user-supplied hook scripts.',
        'Default values such as blockingRunStartHooks, CLINE_PLUGIN_IDLE_TIMEOUT_MS, or per-tool policies can be overridden by specific host integrations or runtime configuration.',
      ],
      starterPrompt: 'Audit only cline/cline commit fa6a3452b84b64cf6b04c59aebdb42f1386c540a. Trace RuntimeBuilder policy merging, Plan-mode beforeTool guard, and agent-plugin MCP origin locking in runtime-builder.ts; verify why PluginRegistry.startWorkerCopy forces transport: "worker" onto WorkerSandbox (fault isolation, not a security boundary) instead of SubprocessSandbox; contrast detached agent_start hooks vs blocking tool_call hooks with process.env and EXIT_OUTPUT_GRACE_MS=1000; and map CLI SAFE_AUTO_APPROVE_TOOL_NAMES alongside desktop file-IPC approval. Do not infer apps/vscode legacy handlers or cloud services.',
    },
    zh: {
      title: 'Cline 架构图：插件 Worker 沙箱与 Hook 策略 — Archify',
      description: 'Cline 架构图：对照固定提交 fa6a345 永久链接，拆解 PluginRegistry worker 传输、WorkerSandbox 非安全边界、默认分离的启动 Hook 与 CLI 工具策略。',
      question: 'Cline 在 SDK 与 CLI 运行时中如何隔离插件、Hook 与工具审批，这些边界又在哪里停下？',
      shortAnswer: [
        '在固定提交 fa6a345 中，Cline 核心 SDK 通过 RuntimeBuilder 组装会话运行时：合并 toolPolicies["*"] 与单工具策略，在 Plan 模式下注入 beforeTool 命令守卫，并将 agent-plugin 注册的 MCP 客户端（开启 restrictConfiguredHeadersToOrigin: true）与用户设置 MCP 隔离开。插件层面，loadSandboxedPlugins() 底层默认采用 SubprocessSandbox，且在缺少 plugin-sandbox-bootstrap.js 时拒绝回退到宿主主线程——但 PluginRegistry.startWorkerCopy() 显式传入了 transport: "worker"。',
        '三条边界最容易因命名产生误判：WorkerSandbox 运行在 node:worker_threads 中，源码明确注明它与宿主共享进程内存上限、cwd、环境变量快照和原生模块，因此只是故障隔离而非安全边界；agent_start 与 agent_resume Hook 默认以 detached + 忽略 stdio 方式异步启动（除非显式开启 blockingRunStartHooks），而 tool_call Hook 阻塞执行并继承 env: process.env；CLI 交互模式关闭自动审批后，7 个 SAFE_AUTO_APPROVE_TOOL_NAMES 工具默认仍保持自动放行。本文为独立静态源码分析，不代表上游背书，也不是运行时 trace。',
      ],
      path: [
        { heading: '1. RuntimeBuilder 合并工具策略、Plan 模式守卫与同源锁定的插件 MCP', paragraphs: ['sdk/packages/core/src/runtime/orchestration/runtime-builder.ts 先合并 toolPolicies["*"] 与单工具规则判断工具是否启用；在 mode === "plan" 时注入 createPlanModeCommandGuardExtension() 作为 beforeTool 扩展，让只读调研保留 run_commands 但拒绝写文件命令；同时为 agent-plugin 带来的 MCP 服务器启用独立的 restrictConfiguredHeadersToOrigin: true 客户端工厂。'] },
        { heading: '2. PluginRegistry 强制选择 WorkerSandbox，而非底层默认的 SubprocessSandbox', paragraphs: ['虽然 loadSandboxedPlugins() 默认回落到 SubprocessSandbox（派生 node/bun 或通过 BUN_BE_BUN=1 复用编译版 Bun 二进制），且缺失 bootstrap 时直接抛 PluginBootstrapMissingError 绝不落回主线程，但 PluginRegistry.startWorkerCopy() 显式指定了 transport: "worker"，并配 5 次连续失败熔断与 30 分钟空闲回收。WorkerSandbox 能独立模块图并用 terminate() 强停卡死插件，但仍与宿主共享进程资源与环境。'] },
        { heading: '3. 阻塞式 tool_call Hook 对比默认分离的启动 Hook，以及 CLI/桌面审批机制', paragraphs: ['hook-file-hooks.ts 通过 spawn 传递 env: process.env 执行工作区 Hook：tool_call 阻塞运行（默认 120 秒超时），解析 HOOK_CONTROL\\t JSON 并在子进程退出 1 秒后（EXIT_OUTPUT_GRACE_MS）强拆 stdio 管道，防止后台孙进程拖死宿主；而 agent_start/agent_resume 默认 detached 运行，其 cancel 与 contextModification 输出会被忽略。审批侧，CLI 关闭自动审批时仍默认放行 7 个安全读取/提问/Skill 工具，桌面端则用每 200ms 轮询 JSON 文件的 IPC，5 分钟超时自动拒绝。'] },
      ],
      evidence: [
        { from: 'runtime_builder', to: 'plugin_registry', kind: '扩展与 MCP 装配', summary: 'RuntimeBuilder 装配扩展，并为 agent-plugin MCP 单独使用 restrictConfiguredHeadersToOrigin: true 客户端工厂。', sources: [{ path: 'sdk/packages/core/src/runtime/orchestration/runtime-builder.ts', line: 234, endLine: 243 }, { path: 'sdk/packages/core/src/runtime/orchestration/runtime-builder.ts', line: 595, endLine: 598 }, { path: 'sdk/packages/core/src/runtime/orchestration/runtime-builder.ts', line: 615, endLine: 633 }] },
        { from: 'plugin_registry', to: 'worker_sandbox', kind: 'worker_threads 传输', summary: 'PluginRegistry.startWorkerCopy 显式传入 transport: "worker"（5 次连续失败熔断）；WorkerSandbox 共享宿主内存、cwd、env 与原生模块。', sources: [{ path: 'sdk/packages/core/src/extensions/plugin/plugin-registry.ts', line: 34, endLine: 40 }, { path: 'sdk/packages/core/src/extensions/plugin/plugin-registry.ts', line: 549, endLine: 560 }, { path: 'sdk/packages/core/src/runtime/tools/worker-sandbox.ts', line: 80, endLine: 90 }] },
        { from: 'plugin_registry', to: 'subprocess_sandbox', kind: '备选子进程传输', summary: 'loadSandboxedPlugins 默认走 SubprocessSandbox（node/bun 或 BUN_BE_BUN=1）且缺失 bootstrap 即失败，但被 PluginRegistry 覆写为 worker。', sources: [{ path: 'sdk/packages/core/src/extensions/plugin/plugin-sandbox.ts', line: 351, endLine: 366 }, { path: 'sdk/packages/core/src/extensions/plugin/plugin-sandbox.ts', line: 500, endLine: 521 }, { path: 'sdk/packages/core/src/runtime/tools/subprocess-sandbox.ts', line: 101, endLine: 186 }] },
        { from: 'runtime_builder', to: 'tool_policy_gate', kind: '策略与文件 IPC 审批', summary: 'RuntimeBuilder 合并 toolPolicies["*"]；CLI 保留 7 个 SAFE_AUTO_APPROVE_TOOL_NAMES 默认放行；桌面端每 200ms 轮询 JSON 审批文件（5 分钟超时关闭）。', sources: [{ path: 'sdk/packages/core/src/runtime/orchestration/runtime-builder.ts', line: 76, endLine: 87 }, { path: 'apps/cli/src/runtime/tool-policies.ts', line: 3, endLine: 48 }, { path: 'sdk/packages/core/src/runtime/tools/tool-approval.ts', line: 29, endLine: 102 }] },
        { from: 'runtime_builder', to: 'hook_runner', kind: 'Plan 守卫与 Hook 调度', summary: 'Plan 模式注入 createPlanModeCommandGuardExtension()；hook-file-hooks.ts 默认让 agent_start/agent_resume 异步分离运行。', sources: [{ path: 'sdk/packages/core/src/runtime/orchestration/runtime-builder.ts', line: 585, endLine: 598 }, { path: 'sdk/packages/core/src/hooks/hook-file-hooks.ts', line: 102, endLine: 111 }, { path: 'sdk/packages/core/src/hooks/hook-file-hooks.ts', line: 771, endLine: 858 }] },
        { from: 'hook_runner', to: 'hook_child_proc', kind: 'OS 子进程派生', summary: 'runSubprocessEvent 透传 process.env 派生工作区 Hook，阻塞模式解析 HOOK_CONTROL\\t JSON 并在退出 1 秒后释放 stdio 管道。', sources: [{ path: 'sdk/packages/core/src/hooks/subprocess-runner.ts', line: 21, endLine: 21 }, { path: 'sdk/packages/core/src/hooks/subprocess-runner.ts', line: 68, endLine: 97 }, { path: 'sdk/packages/core/src/hooks/subprocess-runner.ts', line: 195, endLine: 281 }] },
      ],
      boundaries: [
        { heading: 'PluginRegistry 实际采用 WorkerSandbox，它是故障隔离而非安全边界', paragraphs: ['尽管 loadSandboxedPlugins() 底层默认 transport 为 subprocess，PluginRegistry.startWorkerCopy() 显式写死了 transport: "worker"。worker-sandbox.ts 明确标注：worker 线程拥有独立模块图且可被 terminate() 中断，但与宿主共享同一进程的内存上限、cwd、环境变量快照和原生扩展，不能当作安全沙箱。'], sources: [{ path: 'sdk/packages/core/src/extensions/plugin/plugin-registry.ts', line: 549, endLine: 551 }, { path: 'sdk/packages/core/src/runtime/tools/worker-sandbox.ts', line: 86, endLine: 90 }] },
        { heading: '启动类 Hook 默认丢弃控制输出，阻塞式工具 Hook 继承宿主 process.env', paragraphs: ['hook-file-hooks.ts 默认关闭 blockingRunStartHooks，因此 agent_start 与 agent_resume 以 detached 且忽略 stdio 的方式启动，无法通过输出取消运行或注入上下文。阻塞执行的 tool_call Hook 直接继承 env: process.env，并在退出 1,000 ms 后通过 EXIT_OUTPUT_GRACE_MS 强关管道，避免后台孙进程挂死宿主。'], sources: [{ path: 'sdk/packages/core/src/hooks/hook-file-hooks.ts', line: 102, endLine: 111 }, { path: 'sdk/packages/core/src/hooks/hook-file-hooks.ts', line: 799, endLine: 817 }, { path: 'sdk/packages/core/src/hooks/subprocess-runner.ts', line: 195, endLine: 201 }, { path: 'sdk/packages/core/src/hooks/subprocess-runner.ts', line: 273, endLine: 281 }] },
      ],
      limits: [
        '本文是独立静态源码分析，不代表 Cline 维护者背书；结论仅限 cline/cline 固定提交 fa6a3452b84b64cf6b04c59aebdb42f1386c540a。',
        '6 条证据聚焦 sdk/packages/core 运行时装配、插件沙箱传输层、工作区 Hook 执行器与 CLI/桌面审批门禁；旧版 VS Code 扩展 Webview（apps/vscode）、JetBrains 打包及云端会话接口不在本轮范围内。',
        '静态源码核对不能证明操作系统级容器隔离、approvalDir 目录的文件系统权限，或第三方插件与用户自定义 Hook 脚本的运行期行为。',
        'blockingRunStartHooks、CLINE_PLUGIN_IDLE_TIMEOUT_MS 与逐工具策略等默认值可能被具体宿主集成或本地配置覆写。',
      ],
      starterPrompt: '只审查 cline/cline 固定提交 fa6a3452b84b64cf6b04c59aebdb42f1386c540a。梳理 runtime-builder.ts 的策略合并、Plan 模式 beforeTool 守卫与 agent-plugin MCP 同源头限制；核对为何 PluginRegistry.startWorkerCopy 强制走 WorkerSandbox（故障隔离、非安全边界）而非 SubprocessSandbox；对比默认 detached 的 agent_start Hook 与继承 process.env、1 秒管道清理的阻塞式 tool_call Hook；并对照 CLI 的 SAFE_AUTO_APPROVE_TOOL_NAMES 与桌面端文件 IPC 审批。不要推断 apps/vscode 旧逻辑或云端服务。',
    },
  },
  {
    slug: 'opencode-permission-policy-auth',
    page: 'cases/opencode-permission-policy-auth',
    artifact: 'cases/opencode-permission-policy-auth.architecture.html',
    input: 'cases/opencode-permission-policy-auth.architecture.json',
    diagramType: 'architecture',
    repository: {
      name: 'anomalyco/opencode',
      url: 'https://github.com/anomalyco/opencode',
      revision: '7d1900c27b1e838970d1c8360990ef7bde981236',
    },
    en: {
      title: 'OpenCode Architecture Diagram: Auth & Permission — Archify',
      description: "OpenCode architecture diagram: trace optional server auth, deny-gated opaque shell scanner, ManagedPolicy, and permission lattice at commit 7d1900c.",
      question: 'How does OpenCode evaluate server auth, shell commands, org policies, and saved approvals—and where do those boundaries stop?',
      shortAnswer: [
        'At pinned commit 7d1900c, OpenCode separates HTTP/WebSocket ingress authentication from a 6-stage core permission pipeline. In packages/server, authorizationLayer becomes a no-op whenever no server password is set; when a password is configured, it validates Basic auth, ?auth_token=, or a port-scoped same-origin session cookie while letting ticketed PTY, MCP, browser-tunnel, machine-link upgrades, and 1-hour path-bound file tickets pass to their own handlers.',
        'Inside packages/core, three rules are easy to misread: ShellPermissions.requests() throws UnverifiableError on opaque commands (such as eval) only when a shell deny rule exists—otherwise it emits external_directory: ["*"] and an unsavable raw shell ask; ManagedPolicy can disable both auto-approval and saved "Allow always" replay via experimental.permission.save; and PermissionPolicy separates override from fallback while excluding artifact_publish from blanket allow rules and applying OS-aware path casing. This is independent static source analysis, not upstream endorsement or a runtime trace.',
      ],
      path: [
        { heading: '1. Optional server auth with port-scoped cookies and scoped WebSocket/file tickets', paragraphs: ['packages/server/src/middleware/authorization.ts returns a pass-through layer when ServerAuth.required(config) is false. When a password is set, ServerAuth.authorized() accepts either the password or an HMAC-signed 30-day session token derived from that password (so password rotation revokes every session and 1-hour path-bound file ticket), while WebSocket upgrade routes authenticate via route-specific tickets or handshakes.'] },
        { heading: '2. Portable shell scanning fails closed on opaque commands only when a shell deny rule exists', paragraphs: ['packages/core/src/shell/permissions.ts parses shell commands via ShellParse.scan() into subcommands and resolved directory targets. When scanning fails, it checks PermissionPolicy.hasDeny(policy, "shell"): if true, it aborts with UnverifiableError because deny patterns cannot be checked; if false, it falls back to requesting external_directory: ["*"] and the raw shell command with save: undefined.'] },
        { heading: '3. Six-stage permission lattice, org ManagedPolicy overrides, and Unattended fail-closed settlement', paragraphs: ['packages/core/src/permission.ts evaluates base agent+session rules first (a missing agent fails closed to deny *:*), then org ManagedPolicy (tool.use deny outranks experimental.tool.auto deny, and experimental.permission.save skips saved approvals), then PermissionPolicy.fallback(base, saved) under deny > ask > allow (with explicitActions blocking blanket allow on artifact_publish and ignoresCase handling macOS/Windows vs POSIX wrk_ sandboxes), followed by permission.evaluate plugin hooks and Unattended fail-closed checks before suspending on a Deferred UI prompt.'] },
      ],
      evidence: [
        { from: 'server_auth', to: 'permission_engine', kind: 'HTTP / WS auth middleware', summary: 'authorizationLayer is a no-op without a password; when set, Basic/cookie auth runs alongside signed 1-hour file tickets and ticketed WS bypasses.', sources: [{ path: 'packages/server/src/auth.ts', line: 16, endLine: 81 }, { path: 'packages/server/src/middleware/authorization.ts', line: 98, endLine: 155 }] },
        { from: 'shell_scanner', to: 'permission_engine', kind: 'shell AST scan & fallback', summary: 'Opaque commands throw UnverifiableError only if PermissionPolicy.hasDeny(policy, "shell") is true; otherwise they emit external_directory:* and an unsavable shell ask.', sources: [{ path: 'packages/core/src/shell/permissions.ts', line: 9, endLine: 15 }, { path: 'packages/core/src/shell/permissions.ts', line: 28, endLine: 45 }] },
        { from: 'permission_engine', to: 'managed_policy', kind: 'org policy precedence', summary: 'Earliest-loaded config/org policies win: tool.use deny blocks, experimental.tool.auto and opaque shells force ask, and experimental.permission.save skips saved approvals.', sources: [{ path: 'packages/core/src/managed-policy.ts', line: 11, endLine: 39 }, { path: 'packages/core/src/managed-policy.ts', line: 53, endLine: 100 }] },
        { from: 'permission_engine', to: 'policy_lattice', kind: 'lattice & fallback evaluation', summary: 'override is last-match-wins while fallback(base, saved) only settles ask; evaluateAll applies deny > ask > allow and explicitActions guards artifact_publish.', sources: [{ path: 'packages/core/src/permission.ts', line: 29, endLine: 29 }, { path: 'packages/core/src/permission.ts', line: 248, endLine: 257 }, { path: 'packages/core/src/permission/policy.ts', line: 62, endLine: 148 }] },
        { from: 'permission_engine', to: 'plugin_hooks_approval', kind: 'hooks, Unattended & Deferred', summary: 'Plugin permission.evaluate hooks run after lattice evaluation, cannot clear ManagedPolicy ask, and Unattended runs fail closed to deny before creating a Deferred prompt.', sources: [{ path: 'packages/core/src/permission.ts', line: 258, endLine: 294 }, { path: 'packages/core/src/permission.ts', line: 325, endLine: 360 }] },
        { from: 'managed_policy', to: 'policy_lattice', kind: 'shared path case normalization', summary: 'ManagedPolicy calls ignoresCase() so macOS/Windows path rules match case-insensitively while POSIX wrk_ workspace sandboxes stay case-sensitive.', sources: [{ path: 'packages/core/src/managed-policy.ts', line: 60, endLine: 62 }, { path: 'packages/core/src/permission/policy.ts', line: 20, endLine: 43 }] },
      ],
      boundaries: [
        { heading: 'Opaque shell commands fail closed only when a shell deny rule is configured', paragraphs: ['ShellPermissions.requests() calls PermissionPolicy.hasDeny(policy, "shell") when ShellParse.scan() cannot analyze dynamic constructs like eval. Only when a shell deny rule exists does it throw UnverifiableError; without one, it emits external_directory: ["*"] and a raw shell ask with save: undefined (and ManagedPolicy separately forces ask if an org shell deny applies).'], sources: [{ path: 'packages/core/src/shell/permissions.ts', line: 35, endLine: 45 }, { path: 'packages/core/src/managed-policy.ts', line: 74, endLine: 90 }] },
        { heading: 'Server auth is optional by default, while ManagedPolicy and explicitActions cap blanket allow', paragraphs: ['When ServerAuth.Config carries no password, authorizationLayer passes requests straight through. Inside the permission engine, however, blanket allow rules cannot grant artifact_publish, saved "Allow always" rules only settle ask via fallback() (and are skipped entirely when experimental.permission.save denies), and Unattended mode fails closed to deny whenever approval is still required.'], sources: [{ path: 'packages/server/src/middleware/authorization.ts', line: 107, endLine: 112 }, { path: 'packages/core/src/permission/policy.ts', line: 62, endLine: 67 }, { path: 'packages/core/src/permission.ts', line: 255, endLine: 293 }] },
      ],
      limits: [
        'This article is independent static source analysis, not an endorsement by the OpenCode maintainers. Conclusions are limited to anomalyco/opencode commit 7d1900c27b1e838970d1c8360990ef7bde981236.',
        'The six evidence rows cover server authorization middleware, HMAC session/file tickets, portable shell permission scanning, org ManagedPolicy, PermissionPolicy lattice evaluation, and Deferred approval handling; full ShellParse.scan grammar internals, codemode REPL execution, and desktop/TUI frontends are outside this scope.',
        'Static source review does not prove OS-level container isolation, reverse-proxy TLS configuration, or runtime behavior of third-party plugins attached to permission.evaluate hooks.',
        'Effective runtime behavior depends on the active ServerAuth password, loaded organization integration documents, agent rulesets, and whether Unattended context is provided.',
      ],
      starterPrompt: 'Audit only anomalyco/opencode commit 7d1900c27b1e838970d1c8360990ef7bde981236. Map ServerAuth password-derived HMAC sessions/file tickets and optional authorizationLayer bypasses in packages/server; verify why ShellPermissions.requests throws UnverifiableError only when PermissionPolicy.hasDeny(policy, "shell") is true; trace the 6-stage evaluateInput pipeline in packages/core/src/permission.ts across ManagedPolicy (tool.use, experimental.tool.auto, experimental.permission.save), PermissionPolicy override vs fallback and explicitActions/ignoresCase, plugin evaluate hooks, and Unattended fail-closed settlement. Do not infer codemode REPL or UI layers.',
    },
    zh: {
      title: 'OpenCode 架构图：鉴权、Shell 扫描与权限策略 — Archify',
      description: 'OpenCode 架构图：对照固定提交 7d1900c 永久链接，拆解可选服务端鉴权、不可分析 Shell 命令 deny 触发边界、组织 ManagedPolicy 与权限格规则。',
      question: 'OpenCode 如何衔接服务端鉴权、Shell 命令扫描、组织策略与持久化审批，这些边界又在哪里停下？',
      shortAnswer: [
        '在固定提交 7d1900c 中，OpenCode 将 HTTP/WebSocket 入口鉴权与 6 阶段核心权限评估清晰解耦。packages/server 下的 authorizationLayer 在未配置服务端密码时直接透传；配置密码后校验 Basic 认证、?auth_token= 或按端口隔离的同源 Session Cookie，同时允许携带签发票据的 PTY、MCP、浏览器隧道、机器链路 WebSocket 升级以及 1 小时路径绑定文件票据直达各自处理器验证。',
        '在 packages/core 内部，三条边界最容易被误读：ShellPermissions.requests() 对 eval 等不可静态分析命令仅在存在 shell deny 规则时抛出 UnverifiableError，否则回落为 external_directory: ["*"] 与不可保存的原始 shell 询问；组织级 ManagedPolicy 可通过 experimental.permission.save 彻底跳过已保存的“始终允许”规则；PermissionPolicy 区分 override 与 fallback，并禁止通配 allow 放行 artifact_publish、按宿主与 wrk_ 沙箱差异处理路径大小写。本文为独立静态源码分析，不代表上游背书，也不是运行时 trace。',
      ],
      path: [
        { heading: '1. 可选服务端鉴权、按端口隔离 Cookie 与单用途票据', paragraphs: ['packages/server/src/middleware/authorization.ts 在 ServerAuth.required(config) 为假时返回空操作中间件。设置密码后，ServerAuth.authorized() 接受原密码或基于密码派生的 30 天 HMAC 会话令牌（改密码即同步吊销全部会话与 1 小时路径绑定文件票据），而 WebSocket 升级路径按路由消费各自短时票据或握手密钥。'] },
        { heading: '2. 不可分析 Shell 命令仅在配置了 shell deny 规则时硬拦截', paragraphs: ['packages/core/src/shell/permissions.ts 先用 ShellParse.scan() 提取子命令与目录参数。扫描失败时检查 PermissionPolicy.hasDeny(policy, "shell")：存在 shell deny 规则才抛出 UnverifiableError 阻断执行；否则降级为请求 external_directory: ["*"] 和原始命令，且把 save 置为 undefined 禁止保存为长期放行模式。'] },
        { heading: '3. 六阶段权限格、组织 ManagedPolicy 与无人值守默认拒绝', paragraphs: ['packages/core/src/permission.ts 按顺序执行：基础 Agent+Session 规则（缺失 Agent 默认拒绝 *:*）→ 组织 ManagedPolicy（tool.use deny 优先于 experimental.tool.auto，且 experimental.permission.save 跳过历史“始终允许”）→ PermissionPolicy.fallback(base, saved) 按 deny > ask > allow 合并（explicitActions 拦住对 artifact_publish 的通配放行，ignoresCase 区分 macOS/Windows 与 POSIX wrk_ 沙箱）→ 插件 permission.evaluate Hook → 无人值守 Unattended 默认拒绝，最后才挂起 Deferred 等待人工审批。'] },
      ],
      evidence: [
        { from: 'server_auth', to: 'permission_engine', kind: 'HTTP / WS 鉴权中间件', summary: '未设密码时 authorizationLayer 直接透传；设密码后校验 Basic/端口 Cookie，同时放行 1 小时路径文件票据与带票据 WS 升级。', sources: [{ path: 'packages/server/src/auth.ts', line: 16, endLine: 81 }, { path: 'packages/server/src/middleware/authorization.ts', line: 98, endLine: 155 }] },
        { from: 'shell_scanner', to: 'permission_engine', kind: 'Shell 扫描与降级', summary: '不可分析命令仅在 PermissionPolicy.hasDeny(policy, "shell") 为真时抛 UnverifiableError，否则发出 external_directory:* 与不可保存的 shell 询问。', sources: [{ path: 'packages/core/src/shell/permissions.ts', line: 9, endLine: 15 }, { path: 'packages/core/src/shell/permissions.ts', line: 28, endLine: 45 }] },
        { from: 'permission_engine', to: 'managed_policy', kind: '组织策略优先', summary: '最早加载的配置/组织策略胜出：tool.use deny 直接阻断，experimental.tool.auto 与不可分析 Shell 强制 ask，experimental.permission.save 禁用历史放行回放。', sources: [{ path: 'packages/core/src/managed-policy.ts', line: 11, endLine: 39 }, { path: 'packages/core/src/managed-policy.ts', line: 53, endLine: 100 }] },
        { from: 'permission_engine', to: 'policy_lattice', kind: '权限格与回退评估', summary: 'override 后匹配胜出，fallback(base, saved) 仅结算 ask 不覆盖 deny/allow；evaluateAll 按 deny > ask > allow 合并且 explicitActions 保护 artifact_publish。', sources: [{ path: 'packages/core/src/permission.ts', line: 29, endLine: 29 }, { path: 'packages/core/src/permission.ts', line: 248, endLine: 257 }, { path: 'packages/core/src/permission/policy.ts', line: 62, endLine: 148 }] },
        { from: 'permission_engine', to: 'plugin_hooks_approval', kind: 'Hook、无人值守与挂起审批', summary: '插件 permission.evaluate Hook 无法绕过 ManagedPolicy 强制 ask；无人值守模式遇未明确放行的 ask 直接拒绝，交互模式挂起 Deferred 并广播 Event.Asked。', sources: [{ path: 'packages/core/src/permission.ts', line: 258, endLine: 294 }, { path: 'packages/core/src/permission.ts', line: 325, endLine: 360 }] },
        { from: 'managed_policy', to: 'policy_lattice', kind: '共享路径大小写规则', summary: 'ManagedPolicy 调用 ignoresCase()：macOS/Windows 路径不区分大小写，POSIX wrk_ 工作区沙箱在任何宿主机均严格区分大小写。', sources: [{ path: 'packages/core/src/managed-policy.ts', line: 60, endLine: 62 }, { path: 'packages/core/src/permission/policy.ts', line: 20, endLine: 43 }] },
      ],
      boundaries: [
        { heading: '不可分析的 Shell 命令只在配置了 shell deny 规则时硬拒绝', paragraphs: ['当 ShellParse.scan() 遇到 eval 等无法静态分析的动态命令时，ShellPermissions.requests() 先查 PermissionPolicy.hasDeny(policy, "shell")：只有在存在 shell deny 规则时才抛 UnverifiableError 阻断；否则降级为 external_directory: ["*"] 与不可保存的原始 shell 询问（若命中组织 shell 策略，ManagedPolicy 也会强制 ask）。'], sources: [{ path: 'packages/core/src/shell/permissions.ts', line: 35, endLine: 45 }, { path: 'packages/core/src/managed-policy.ts', line: 74, endLine: 90 }] },
        { heading: '服务端默认无密码透传，而 ManagedPolicy 与 explicitActions 限制了通配放行', paragraphs: ['未配置 ServerAuth 密码时 authorizationLayer 不拦截请求。但在核心权限引擎内，通配 allow 永远无法放行 artifact_publish；已保存的“始终允许”只能经 fallback() 结算 ask（且一旦命中 experimental.permission.save deny 会整层跳过）；无人值守 Unattended 场景下凡仍需确认的请求一律默认拒绝。'], sources: [{ path: 'packages/server/src/middleware/authorization.ts', line: 107, endLine: 112 }, { path: 'packages/core/src/permission/policy.ts', line: 62, endLine: 67 }, { path: 'packages/core/src/permission.ts', line: 255, endLine: 293 }] },
      ],
      limits: [
        '本文是独立静态源码分析，不代表 OpenCode 维护者背书；结论仅限 anomalyco/opencode 固定提交 7d1900c27b1e838970d1c8360990ef7bde981236。',
        '6 条证据聚焦服务端鉴权中间件、HMAC 会话/文件票据、可移植 Shell 权限扫描、组织 ManagedPolicy、PermissionPolicy 权限格与 Deferred 审批；ShellParse.scan 词法细节、codemode REPL 与桌面/TUI 前端不在本轮范围内。',
        '静态源码核对不能证明操作系统级容器隔离、反向代理 TLS 配置，或挂载在 permission.evaluate Hook 上的第三方插件运行期行为。',
        '实际运行结果取决于是否设置了 ServerAuth 密码、加载的组织策略文档、Agent 规则集以及是否处于 Unattended 无人值守上下文。',
      ],
      starterPrompt: '只审查 anomalyco/opencode 固定提交 7d1900c27b1e838970d1c8360990ef7bde981236。梳理 packages/server 中密码派生的 HMAC 会话/文件票据与无密码透传及带票据 WS 升级；核对为何 ShellPermissions.requests 仅在 PermissionPolicy.hasDeny(policy, "shell") 为真时抛 UnverifiableError；追踪 packages/core/src/permission.ts 的 6 阶段 evaluateInput 链路（ManagedPolicy、override vs fallback、explicitActions/ignoresCase、插件 evaluate Hook 与 Unattended 默认拒绝）。不要推断 codemode REPL 或前端 UI 逻辑。',
    },
  },
  {
    slug: 'mcp-ts-sdk-http-auth-session',
    page: 'cases/mcp-ts-sdk-http-auth-session',
    artifact: 'cases/mcp-ts-sdk-http-auth-session.architecture.html',
    input: 'cases/mcp-ts-sdk-http-auth-session.architecture.json',
    diagramType: 'architecture',
    repository: {
      name: 'modelcontextprotocol/typescript-sdk',
      url: 'https://github.com/modelcontextprotocol/typescript-sdk',
      revision: 'afbf9de8303246c7af7a60fa5baa5c85fe6e20db',
    },
    en: {
      title: 'MCP TS SDK Architecture Diagram: HTTP & OAuth — Archify',
      description: "MCP TS SDK architecture diagram: trace Streamable HTTP transport, opt-in Host header guard, Bearer expiresAt checks, and SSE replay at afbf9de.",
      question: 'How does the MCP TypeScript SDK enforce DNS rebinding guards, OAuth Bearer tokens, and Streamable HTTP sessions—and where do defaults stop?',
      shortAnswer: [
        'At pinned commit afbf9de, the MCP TypeScript SDK centers HTTP serving on WebStandardStreamableHTTPServerTransport (with NodeStreamableHTTPServerTransport bridging Node.js via @hono/node-server). Request authentication and discovery live in composable Web Standard helpers: hostHeaderValidationResponse() checks Host headers port-agnostically, oauthMetadataResponse() serves RFC 9728 / RFC 8414 discovery JSON with permissive CORS, and requireBearerAuth() verifies access tokens before handing AuthInfo into handleRequest().',
        'Three deployment boundaries are easy to miss: built-in enableDnsRebindingProtection on the transport is deprecated and defaults to false (leaving Host/Origin unchecked unless external middleware is wired); passing a pre-parsed parsedBody (such as Express req.body) bypasses the transport’s 4 MiB maxRequestBodySize 413 guard; and verifyBearerToken() hard-rejects tokens missing expiresAt while skipping AuthInfo.resource audience comparison unless expectedResource is explicitly set. This is independent static source analysis, not upstream endorsement or a runtime trace.',
      ],
      path: [
        { heading: '1. Opt-in Host header guard and lazy OAuth discovery validation', paragraphs: ['packages/server/src/server/middleware/hostHeaderValidation.ts parses req.headers.get("host") port-agnostically against an allowlist such as localhostAllowedHostnames(), answering 403 JSON-RPC on mismatch. Meanwhile oauthMetadata.ts serves path-aware /.well-known/oauth-protected-resource[/<path>] and /.well-known/oauth-authorization-server documents, validating HTTPS issuers outside localhost only when a discovery route matches (or when buildOAuthProtectedResourceMetadata() is called at startup).'] },
        { heading: '2. Bearer token verification, expiresAt enforcement, and Node adapter bridging', paragraphs: ['packages/server/src/server/middleware/bearerAuth.ts reads the first comma-segment of Authorization so Fetch and Node adapters agree, rejects missing/NaN/expired expiresAt with 401 invalid_token, checks expectedResource only when configured, and stamps resourceMetadataUrl onto AuthInfo for downstream 403 scope challenges. On Node.js, NodeStreamableHTTPServerTransport bridges IncomingMessage/ServerResponse via @hono/node-server (overrideGlobalObjects: false) and forwards req.auth, parsedBody, supportedProtocolVersions, and scopeChallengeResolver.'] },
        { heading: '3. Streamable HTTP session/body gates, pre-SSE 403 challenges, and EventStore replay', paragraphs: ['packages/server/src/server/streamableHttp.ts enforces single-use stateless mode (throwing on a second request when sessionIdGenerator is unset), validates Accept (application/json + text/event-stream) and Content-Type, applies a 4 MiB body cap only when reading raw request bodies (not parsedBody), validates Mcp-Session-Id and Mcp-Protocol-Version after initialize, runs _checkScopeChallenge() before opening SSE so insufficient scopes return HTTP 403, and emits empty-data SSE priming events only for supported protocol versions >= 2025-11-25 with an EventStore.'] },
      ],
      evidence: [
        { from: 'host_guard', to: 'bearer_auth', kind: 'opt-in Host allowlist', summary: 'validateHostHeader parses Host port-agnostically and returns 403 JSON-RPC via hostHeaderValidationResponse; transport built-in DNS rebinding protection defaults to false.', sources: [{ path: 'packages/server/src/server/middleware/hostHeaderValidation.ts', line: 17, endLine: 68 }, { path: 'packages/server/src/server/streamableHttp.ts', line: 296, endLine: 296 }, { path: 'packages/server/src/server/streamableHttp.ts', line: 389, endLine: 416 }] },
        { from: 'oauth_metadata', to: 'bearer_auth', kind: 'RFC 9728 / 8414 discovery', summary: 'oauthMetadataResponse serves path-aware well-known JSON with CORS *, enforcing HTTPS issuers outside localhost only on matched routes unless built at startup.', sources: [{ path: 'packages/server/src/server/middleware/oauthMetadata.ts', line: 47, endLine: 79 }, { path: 'packages/server/src/server/middleware/oauthMetadata.ts', line: 91, endLine: 108 }, { path: 'packages/server/src/server/middleware/oauthMetadata.ts', line: 168, endLine: 182 }] },
        { from: 'bearer_auth', to: 'streamable_http', kind: 'Web Standard Bearer gate', summary: 'verifyBearerToken requires numeric non-expired expiresAt, checks expectedResource only when set, stamps resourceMetadataUrl, and builds RFC 6750 401/403 challenges.', sources: [{ path: 'packages/server/src/server/middleware/bearerAuth.ts', line: 145, endLine: 191 }, { path: 'packages/server/src/server/middleware/bearerAuth.ts', line: 203, endLine: 270 }] },
        { from: 'bearer_auth', to: 'node_adapter', kind: 'Node middleware handoff', summary: 'NodeStreamableHTTPServerTransport accepts req.auth and optional pre-parsed parsedBody from Node/Express middleware.', sources: [{ path: 'packages/middleware/node/src/streamableHttp.ts', line: 188, endLine: 196 }] },
        { from: 'node_adapter', to: 'streamable_http', kind: '@hono/node-server bridge', summary: 'Node adapter wraps WebStandardStreamableHTTPServerTransport with overrideGlobalObjects: false, delegating supportedProtocolVersions, scopeChallengeResolver, authInfo, and parsedBody.', sources: [{ path: 'packages/middleware/node/src/streamableHttp.ts', line: 84, endLine: 102 }, { path: 'packages/middleware/node/src/streamableHttp.ts', line: 173, endLine: 213 }] },
        { from: 'streamable_http', to: 'event_store_sse', kind: 'session, body cap & SSE replay', summary: 'Stateless transport throws on reuse; parsedBody skips the 4 MiB 413 cap; _checkScopeChallenge runs pre-SSE; priming events require eventStore and version >= 2025-11-25.', sources: [{ path: 'packages/server/src/server/streamableHttp.ts', line: 422, endLine: 501 }, { path: 'packages/server/src/server/streamableHttp.ts', line: 687, endLine: 725 }, { path: 'packages/server/src/server/streamableHttp.ts', line: 783, endLine: 916 }] },
      ],
      boundaries: [
        { heading: 'DNS rebinding protection defaults to off, and parsedBody skips the 4 MiB body limit', paragraphs: ['WebStandardStreamableHTTPServerTransport sets _enableDnsRebindingProtection = false by default and deprecates the built-in option in favor of external hostHeaderValidationResponse() middleware. Separately, when Node/Express callers pass a pre-parsed parsedBody, handlePostRequest skips readRequestBody(..., _maxRequestBodySize), so body-size protection depends entirely on the upstream body parser.'], sources: [{ path: 'packages/server/src/server/streamableHttp.ts', line: 129, endLine: 169 }, { path: 'packages/server/src/server/streamableHttp.ts', line: 296, endLine: 296 }, { path: 'packages/server/src/server/streamableHttp.ts', line: 811, endLine: 827 }] },
        { heading: 'Bearer verification requires expiresAt, while expectedResource audience matching is opt-in', paragraphs: ['verifyBearerToken() always rejects tokens whose AuthInfo.expiresAt is missing, NaN, or in the past with 401 invalid_token. However, RFC 8707 audience checking (sameResource(authInfo.resource, expectedResource)) runs only when expectedResource is explicitly supplied; omitting it accepts tokens issued for other resources if the verifier does not enforce aud itself.'], sources: [{ path: 'packages/server/src/server/middleware/bearerAuth.ts', line: 68, endLine: 82 }, { path: 'packages/server/src/server/middleware/bearerAuth.ts', line: 162, endLine: 180 }] },
      ],
      limits: [
        'This article is independent static source analysis, not an endorsement by the Model Context Protocol maintainers. Conclusions are limited to modelcontextprotocol/typescript-sdk commit afbf9de8303246c7af7a60fa5baa5c85fe6e20db.',
        'The six evidence rows cover WebStandardStreamableHTTPServerTransport, NodeStreamableHTTPServerTransport, hostHeaderValidation, bearerAuth, and oauthMetadata; client-side OAuth flows, legacy SSE servers (packages/server-legacy), and specific framework wrappers (Express/Fastify/Hono routers) are outside this scope.',
        'Static source review does not prove reverse-proxy header sanitization, EventStore persistence durability across server restarts, or token-verifier cryptographic validation.',
        'Production security depends on wiring external Host/Origin checks, supplying expectedResource, enforcing body limits on upstream body parsers, and choosing stateful vs stateless session isolation appropriately.',
      ],
      starterPrompt: 'Audit only modelcontextprotocol/typescript-sdk commit afbf9de8303246c7af7a60fa5baa5c85fe6e20db. Map hostHeaderValidation.ts, oauthMetadata.ts (lazy route-matched HTTPS issuer check), bearerAuth.ts (mandatory expiresAt vs opt-in expectedResource audience and first-segment Authorization parsing), NodeStreamableHTTPServerTransport @hono/node-server bridging, and WebStandardStreamableHTTPServerTransport (deprecated default-off DNS rebinding protection, single-use stateless mode, parsedBody bypassing the 4 MiB body limit, pre-SSE 403 scope challenges, and >= 2025-11-25 SSE priming + EventStore replay). Do not infer client OAuth or server-legacy handlers.',
    },
    zh: {
      title: 'MCP TS SDK 架构图：HTTP、OAuth 与会话边界 — Archify',
      description: 'MCP TS SDK 架构图：对照固定提交 afbf9de 永久链接，拆解 Streamable HTTP 传输、默认关闭的 DNS 重绑定保护、Bearer 过期校验与 SSE 续传边界。',
      question: 'MCP TypeScript SDK 如何衔接 Host 防护、OAuth Bearer 鉴权与 Streamable HTTP 会话，默认边界又在哪里停下？',
      shortAnswer: [
        '在固定提交 afbf9de 中，MCP TypeScript SDK 以 WebStandardStreamableHTTPServerTransport 为核心（Node.js 通过 NodeStreamableHTTPServerTransport 与 @hono/node-server 桥接），并将鉴权与发现拆为可组合的 Web Standard 中间件：hostHeaderValidationResponse() 做端口无关的 Host 白名单校验，oauthMetadataResponse() 提供 RFC 9728 / RFC 8414 发现文档与开放 CORS，requireBearerAuth() 调用自定义 OAuthTokenVerifier 校验令牌后把 AuthInfo 传入 handleRequest()。',
        '三条上线边界最容易踩坑：传输层内置的 enableDnsRebindingProtection 已弃用且默认为 false（未外挂中间件时不校 Host/Origin）；通过 Express 等传入预解析 parsedBody 时会跳过传输层 4 MiB 的 maxRequestBodySize 413 限制；verifyBearerToken() 强制拒绝缺失 expiresAt 的令牌，但仅在显式配置 expectedResource 时才校验 RFC 8707 资源受众。本文为独立静态源码分析，不代表上游背书，也不是运行时 trace。',
      ],
      path: [
        { heading: '1. 可选 Host 白名单防护与按路由惰性校验的 OAuth 发现文档', paragraphs: ['packages/server/src/server/middleware/hostHeaderValidation.ts 以端口无关方式解析 Host 头并比对白名单（如 localhostAllowedHostnames()），不匹配直接返回 403 JSON-RPC。oauthMetadata.ts 提供带路径感知的 /.well-known/oauth-protected-resource[/<path>] 与 /.well-known/oauth-authorization-server 文档，但仅在命中发现路由时（或启动时手动调用 buildOAuthProtectedResourceMetadata()）校验非 localhost 必须使用 HTTPS。'] },
        { heading: '2. Bearer 令牌强制过期校验与 Node.js 适配器桥接', paragraphs: ['packages/server/src/server/middleware/bearerAuth.ts 取 Authorization 首段以对齐 Fetch 与 Node 多头拼接差异，对缺失、NaN 或已过期的 expiresAt 一律回 401 invalid_token，仅在配置 expectedResource 时核对资源受众，并把 resourceMetadataUrl 写入 AuthInfo 供后续 403 Scope 质询复用。NodeStreamableHTTPServerTransport 借 @hono/node-server（overrideGlobalObjects: false）桥接 Node 请求并转发 req.auth、parsedBody、支持版本与 Scope 质询解析器。'] },
        { heading: '3. Streamable HTTP 会话/请求体上限、SSE 前 403 质询与 EventStore 续传', paragraphs: ['packages/server/src/server/streamableHttp.ts 强制无状态传输单次使用（未配 sessionIdGenerator 时第二次请求直接抛错），校验 Accept（需同时含 application/json 与 text/event-stream）和 Content-Type，仅在自行读取原始请求体时执行 4 MiB 上限，初始化后强制校验 Mcp-Session-Id 与 Mcp-Protocol-Version，在打开 SSE 前先跑 _checkScopeChallenge() 返回 403，且仅对受支持且 >= 2025-11-25 的版本配合 EventStore 发送空数据 priming 事件并去重回放。'] },
      ],
      evidence: [
        { from: 'host_guard', to: 'bearer_auth', kind: '可选 Host 白名单', summary: 'validateHostHeader 端口无关解析 Host 并经 hostHeaderValidationResponse 返回 403；传输层内置 DNS 重绑定保护默认 false。', sources: [{ path: 'packages/server/src/server/middleware/hostHeaderValidation.ts', line: 17, endLine: 68 }, { path: 'packages/server/src/server/streamableHttp.ts', line: 296, endLine: 296 }, { path: 'packages/server/src/server/streamableHttp.ts', line: 389, endLine: 416 }] },
        { from: 'oauth_metadata', to: 'bearer_auth', kind: 'RFC 9728 / 8414 发现', summary: 'oauthMetadataResponse 提供路径感知的 well-known JSON 与 CORS *，非 localhost 的 HTTPS 签发者校验在命中发现路由时才触发。', sources: [{ path: 'packages/server/src/server/middleware/oauthMetadata.ts', line: 47, endLine: 79 }, { path: 'packages/server/src/server/middleware/oauthMetadata.ts', line: 91, endLine: 108 }, { path: 'packages/server/src/server/middleware/oauthMetadata.ts', line: 168, endLine: 182 }] },
        { from: 'bearer_auth', to: 'streamable_http', kind: 'Web Standard Bearer 门禁', summary: 'verifyBearerToken 强制要求有效未过期 expiresAt、仅在设置 expectedResource 时校受众，并注入 resourceMetadataUrl 与 RFC 6750 401/403 质询。', sources: [{ path: 'packages/server/src/server/middleware/bearerAuth.ts', line: 145, endLine: 191 }, { path: 'packages/server/src/server/middleware/bearerAuth.ts', line: 203, endLine: 270 }] },
        { from: 'bearer_auth', to: 'node_adapter', kind: 'Node 中间件交接', summary: 'NodeStreamableHTTPServerTransport 接收 Node/Express 中间件挂在 req.auth 上的鉴权信息与预解析 parsedBody。', sources: [{ path: 'packages/middleware/node/src/streamableHttp.ts', line: 188, endLine: 196 }] },
        { from: 'node_adapter', to: 'streamable_http', kind: '@hono/node-server 桥接', summary: 'Node 适配器以 overrideGlobalObjects: false 封装 WebStandardStreamableHTTPServerTransport，转发版本列表、Scope 质询解析器、authInfo 与 parsedBody。', sources: [{ path: 'packages/middleware/node/src/streamableHttp.ts', line: 84, endLine: 102 }, { path: 'packages/middleware/node/src/streamableHttp.ts', line: 173, endLine: 213 }] },
        { from: 'streamable_http', to: 'event_store_sse', kind: '会话、体积上限与 SSE 续传', summary: '无状态传输禁止复用；parsedBody 会跳过 4 MiB 413 限制；_checkScopeChallenge 在开 SSE 前执行；priming 事件需 eventStore 且版本 >= 2025-11-25。', sources: [{ path: 'packages/server/src/server/streamableHttp.ts', line: 422, endLine: 501 }, { path: 'packages/server/src/server/streamableHttp.ts', line: 687, endLine: 725 }, { path: 'packages/server/src/server/streamableHttp.ts', line: 783, endLine: 916 }] },
      ],
      boundaries: [
        { heading: 'DNS 重绑定保护默认关闭，且传入 parsedBody 会绕过 4 MiB 请求体上限', paragraphs: ['WebStandardStreamableHTTPServerTransport 默认将 _enableDnsRebindingProtection 设为 false，并已弃用内置选项改推外部 hostHeaderValidationResponse() 中间件。此外，一旦 Node/Express 调用方传入预解析的 parsedBody，handlePostRequest 会跳过 readRequestBody(..., _maxRequestBodySize)，请求体防爆完全依赖上游 body-parser 配置。'], sources: [{ path: 'packages/server/src/server/streamableHttp.ts', line: 129, endLine: 169 }, { path: 'packages/server/src/server/streamableHttp.ts', line: 296, endLine: 296 }, { path: 'packages/server/src/server/streamableHttp.ts', line: 811, endLine: 827 }] },
        { heading: 'Bearer 校验强制要求 expiresAt，而 expectedResource 受众比对默认不启用', paragraphs: ['verifyBearerToken() 始终拒绝缺失、NaN 或过期的 AuthInfo.expiresAt 并返回 401 invalid_token；但 RFC 8707 资源受众比对（sameResource）只在显式传入 expectedResource 时执行，若未配置且自定义 verifier 未自行校验 aud，其他资源的令牌可能被接受。'], sources: [{ path: 'packages/server/src/server/middleware/bearerAuth.ts', line: 68, endLine: 82 }, { path: 'packages/server/src/server/middleware/bearerAuth.ts', line: 162, endLine: 180 }] },
      ],
      limits: [
        '本文是独立静态源码分析，不代表 Model Context Protocol 维护者背书；结论仅限 modelcontextprotocol/typescript-sdk 固定提交 afbf9de8303246c7af7a60fa5baa5c85fe6e20db。',
        '6 条证据聚焦 WebStandardStreamableHTTPServerTransport、NodeStreamableHTTPServerTransport、hostHeaderValidation、bearerAuth 与 oauthMetadata；客户端 OAuth 流程、旧版 SSE 服务端（packages/server-legacy）及 Express/Fastify/Hono 具体路由封装不在本轮范围内。',
        '静态源码核对不能证明反向代理头部清洗、EventStore 跨重启持久性，或自定义 token verifier 的密码学验证强度。',
        '生产安全性取决于是否正确挂载外部 Host/Origin 防护、配置 expectedResource、在上游 body-parser 设置体积上限以及合理选择有状态或无状态会话隔离。',
      ],
      starterPrompt: '只审查 modelcontextprotocol/typescript-sdk 固定提交 afbf9de8303246c7af7a60fa5baa5c85fe6e20db。梳理 hostHeaderValidation.ts、oauthMetadata.ts（命中路由时惰性校验 HTTPS issuer）、bearerAuth.ts（强制 expiresAt 对比可选 expectedResource 与首段 Authorization 解析）、NodeStreamableHTTPServerTransport 的 @hono/node-server 桥接，以及 WebStandardStreamableHTTPServerTransport（默认关闭且弃用的 DNS 重绑定保护、无状态单次复用抛错、parsedBody 跳过 4 MiB 上限、SSE 前 403 Scope 质询与 >= 2025-11-25 priming + EventStore 续传）。不要推断客户端 OAuth 或 server-legacy 逻辑。',
    },
  },
  {
    slug: 'langgraph-pregel-interrupt-checkpoint',
    page: 'cases/langgraph-pregel-interrupt-checkpoint',
    artifact: 'cases/langgraph-pregel-interrupt-checkpoint.architecture.html',
    input: 'cases/langgraph-pregel-interrupt-checkpoint.architecture.json',
    diagramType: 'architecture',
    repository: {
      name: 'langchain-ai/langgraph',
      url: 'https://github.com/langchain-ai/langgraph',
      revision: '07eb85e580a8cb5611dd9a87672a84a9bb6cb39d',
    },
    en: {
      title: 'LangGraph Architecture Diagram: Interrupt & State — Archify',
      description: 'LangGraph architecture diagram at 07eb85e: see why nodes restart after approval, how interrupt() matches resume values, and Pregel checkpoint modes.',
      question: 'How does LangGraph resume after human approval at interrupt(), and when does Pregel save a checkpoint?',
      shortAnswer: [
        'After approval, Command(resume=...) restarts the interrupted node from the beginning. LangGraph matches resume values to interrupt() calls in order. Side effects before the pause can run again.',
        'At commit 07eb85e, Pregel defaults to async checkpoint writes alongside the next step. With sync, it waits for the write before advancing. With exit, it defers writes until graph exit. None of these modes skips the start of the resumed node.',
      ],
      path: [
        { heading: '1. Durability mode resolution and background vs blocking checkpoint writes', paragraphs: ['libs/langgraph/langgraph/pregel/main.py resolves durability to "async" by default. After each superstep, PregelLoop._put_checkpoint() chains checkpoint persistence onto self._put_checkpoint_fut via self.submit(self._checkpointer_put_after_previous, ...), while only durability == "sync" awaits loop._put_checkpoint_fut.result() before starting the next tick.'] },
        { heading: '2. Order-indexed interrupt() replay and selective task commit on GraphInterrupt', paragraphs: ['libs/langgraph/langgraph/types.py implements interrupt() by incrementing scratchpad.interrupt_counter() and reading scratchpad.resume[idx] (or get_null_resume(True)) in call order, raising GraphInterrupt when no value exists. Inside PregelRunner.commit(), a GraphInterrupt saves only INTERRUPT and RESUME writes via put_writes (dropping partial channel writes from the paused node), and _should_stop_others() avoids canceling sibling tasks on GraphInterrupt or invalid-resume errors.'] },
        { heading: '3. Exit-mode deferred flushing and top-level vs nested interrupt suppression', paragraphs: ['Under durability == "exit", put_writes() and _put_checkpoint() skip checkpointer I/O during intermediate supersteps, deferring _put_exit_delta_writes(), _put_checkpoint(self.checkpoint_metadata), and _put_pending_writes() to _suppress_interrupt() on loop exit. For top-level graphs (not self.is_nested), _suppress_interrupt() applies sibling pending writes via apply_writes() to emit one final "values" event and suppresses GraphInterrupt; nested subgraphs let GraphInterrupt bubble up to the parent graph.'] },
      ],
      evidence: [
        { from: 'pregel_entry', to: 'pregel_loop', kind: 'durability dispatch', summary: 'main.py defaults durability to "async"; only durability == "sync" blocks on loop._put_checkpoint_fut.result() before the next superstep.', sources: [{ path: 'libs/langgraph/langgraph/pregel/main.py', line: 2715, endLine: 2726 }, { path: 'libs/langgraph/langgraph/pregel/main.py', line: 2819, endLine: 2826 }, { path: 'libs/langgraph/langgraph/pregel/main.py', line: 3097, endLine: 3102 }] },
        { from: 'pregel_loop', to: 'pregel_runner', kind: 'superstep scheduling', summary: 'PregelLoop runs tick() / after_tick(), buffers checkpoint_pending_writes, and chains background checkpoint saves via _checkpointer_put_after_previous.', sources: [{ path: 'libs/langgraph/langgraph/pregel/_loop.py', line: 534, endLine: 542 }, { path: 'libs/langgraph/langgraph/pregel/_loop.py', line: 671, endLine: 726 }, { path: 'libs/langgraph/langgraph/pregel/_loop.py', line: 1420, endLine: 1438 }] },
        { from: 'node_interrupt', to: 'pregel_runner', kind: 'scratchpad replay & exception', summary: 'interrupt() matches resume values by call index (scratchpad.interrupt_counter()) and raises GraphInterrupt when absent; resuming re-executes the node from start.', sources: [{ path: 'libs/langgraph/langgraph/types.py', line: 985, endLine: 998 }, { path: 'libs/langgraph/langgraph/types.py', line: 1086, endLine: 1121 }] },
        { from: 'pregel_runner', to: 'checkpoint_saver', kind: 'selective task commit', summary: 'PregelRunner.commit() saves only INTERRUPT + RESUME writes on GraphInterrupt; _should_stop_others() lets sibling tasks finish on interrupt or invalid resume.', sources: [{ path: 'libs/langgraph/langgraph/pregel/_runner.py', line: 583, endLine: 624 }, { path: 'libs/langgraph/langgraph/pregel/_runner.py', line: 626, endLine: 650 }] },
        { from: 'pregel_loop', to: 'exit_suppressor', kind: 'exit & interrupt hook', summary: '_suppress_interrupt() triggers exit-mode persistence and suppresses GraphInterrupt only for top-level graphs (not self.is_nested).', sources: [{ path: 'libs/langgraph/langgraph/pregel/_loop.py', line: 1557, endLine: 1580 }, { path: 'libs/langgraph/langgraph/pregel/_loop.py', line: 1612, endLine: 1619 }] },
        { from: 'exit_suppressor', to: 'checkpoint_saver', kind: 'deferred flush & apply_writes', summary: 'In exit mode, _put_exit_delta_writes(), _put_checkpoint(), and _put_pending_writes() flush on exit; top-level interrupts call apply_writes() for final values.', sources: [{ path: 'libs/langgraph/langgraph/pregel/_loop.py', line: 580, endLine: 588 }, { path: 'libs/langgraph/langgraph/pregel/_loop.py', line: 1346, endLine: 1372 }, { path: 'libs/langgraph/langgraph/pregel/_loop.py', line: 1581, endLine: 1605 }, { path: 'libs/langgraph/langgraph/pregel/_algo.py', line: 233, endLine: 241 }] },
      ],
      boundaries: [
        { heading: 'Resuming after interrupt() re-executes the whole node and matches values by call order', paragraphs: ['Because interrupt() halts a node by raising GraphInterrupt and matches resume payloads via scratchpad.interrupt_counter(), resuming with Command(resume=...) replays the node from its first line. Any non-idempotent side effect placed before interrupt() runs again, and changing the conditional order of multiple interrupt() calls inside one task shifts index matching.'], sources: [{ path: 'libs/langgraph/langgraph/types.py', line: 989, endLine: 996 }, { path: 'libs/langgraph/langgraph/types.py', line: 1092, endLine: 1121 }] },
        { heading: 'Default durability="async" overlaps persistence with the next step; "exit" skips mid-run saves', paragraphs: ['In default "async" mode, PregelLoop submits checkpoint writes to BackgroundExecutor without awaiting completion before the next superstep starts—only durability="sync" waits on _put_checkpoint_fut.result(). Under durability="exit", neither put_writes() nor _put_checkpoint() writes during intermediate steps, so an abrupt process crash before exit loses mid-run checkpoints.'], sources: [{ path: 'libs/langgraph/langgraph/pregel/main.py', line: 2715, endLine: 2716 }, { path: 'libs/langgraph/langgraph/pregel/main.py', line: 3100, endLine: 3101 }, { path: 'libs/langgraph/langgraph/pregel/_loop.py', line: 535, endLine: 540 }, { path: 'libs/langgraph/langgraph/pregel/_loop.py', line: 1346, endLine: 1348 }, { path: 'libs/langgraph/langgraph/pregel/_loop.py', line: 1564, endLine: 1574 }] },
      ],
      limits: [
        'This article is independent static source analysis, not an endorsement by the LangGraph maintainers. Conclusions are limited to langchain-ai/langgraph commit 07eb85e580a8cb5611dd9a87672a84a9bb6cb39d (1.3.0).',
        'The six evidence rows cover Pregel durability modes, interrupt() scratchpad matching, PregelRunner.commit(), _suppress_interrupt(), and checkpoint write flushing; concrete storage backends (Postgres/SQLite savers), distributed LangGraph Server queues, and StateGraph compiler internals are outside this scope.',
        'Static source review does not prove database transaction isolation, background thread scheduling latency, or crash-recovery outcomes of third-party BaseCheckpointSaver implementations.',
        'Callers using interrupt() without a checkpointer or changing node structure between checkpoints should verify compatibility against their pinned LangGraph version.',
      ],
      starterPrompt: 'Audit only langchain-ai/langgraph commit 07eb85e580a8cb5611dd9a87672a84a9bb6cb39d. Trace Pregel durability resolution ("async" default vs "sync" awaiting _put_checkpoint_fut vs "exit" deferring put_writes and checkpoints until _suppress_interrupt), verify order-indexed interrupt() replay and GraphInterrupt in types.py, inspect PregelRunner.commit() saving only INTERRUPT+RESUME writes while _should_stop_others() lets sibling tasks finish, and distinguish top-level interrupt suppression from nested subgraph bubbling. Do not infer external DB checkpointer backends or LangGraph Cloud.',
    },
    zh: {
      title: 'LangGraph 架构图：interrupt() 与检查点持久化 — Archify',
      description: 'LangGraph 架构图：对照固定提交 07eb85e，追踪人工审批后 interrupt() 如何按序匹配恢复值、哪些副作用会重复执行，以及 async/sync/exit 检查点模式。',
      question: 'LangGraph 从人工审批 interrupt() 恢复后会重跑整个节点吗？Pregel 何时写入检查点？',
      shortAnswer: [
        '会。审批后传入 Command(resume=...)，中断的节点会从头执行。LangGraph 按 interrupt() 的调用顺序匹配恢复值，因此暂停前的副作用可能再次发生。',
        '在固定提交 07eb85e 中，Pregel 默认用 async 在下一步运行时写入检查点。sync 会等写入完成再推进，exit 则推迟到退出图时写入。这些模式都不会让节点跳过中断前的代码。',
      ],
      path: [
        { heading: '1. 持久化模式解析：默认异步重叠与 sync 同步阻塞', paragraphs: ['libs/langgraph/langgraph/pregel/main.py 默认将 durability 解析为 "async"。每个超步结束后，PregelLoop._put_checkpoint() 通过 self.submit(self._checkpointer_put_after_previous, ...) 把落盘任务按顺序串进后台队列；仅当 durability == "sync" 时才在进入下一个超步前阻塞等待 loop._put_checkpoint_fut.result()。'] },
        { heading: '2. 按序匹配的 interrupt() 整节点重放与选择性 commit()', paragraphs: ['libs/langgraph/langgraph/types.py 在 interrupt() 中递增 scratchpad.interrupt_counter() 并按索引读取 scratchpad.resume[idx]（或 get_null_resume(True)），缺失恢复值即抛 GraphInterrupt。PregelRunner.commit() 捕获 GraphInterrupt 后丢弃该节点普通通道写入，仅通过 put_writes 保存 INTERRUPT 与 RESUME；同时 _should_stop_others() 不会因 GraphInterrupt 或无效恢复值而中断同超步的其他并行任务。'] },
        { heading: '3. exit 模式延迟刷盘与顶层/子图中断抑制分界', paragraphs: ['在 durability == "exit" 下，put_writes() 与 _put_checkpoint() 跳过中间超步落盘，等到退出上下文 _suppress_interrupt() 时再依次执行 _put_exit_delta_writes()、_put_checkpoint(self.checkpoint_metadata) 与 _put_pending_writes()。对于顶层图（not self.is_nested），_suppress_interrupt() 调用 apply_writes() 合并兄弟任务待写入并发送最后一次 "values" 事件后返回 True 抑制异常；嵌套子图则让 GraphInterrupt 向上冒泡。'] },
      ],
      evidence: [
        { from: 'pregel_entry', to: 'pregel_loop', kind: '持久化模式分发', summary: 'main.py 默认 durability="async"；仅 durability == "sync" 在下一超步前等待 loop._put_checkpoint_fut.result()。', sources: [{ path: 'libs/langgraph/langgraph/pregel/main.py', line: 2715, endLine: 2726 }, { path: 'libs/langgraph/langgraph/pregel/main.py', line: 2819, endLine: 2826 }, { path: 'libs/langgraph/langgraph/pregel/main.py', line: 3097, endLine: 3102 }] },
        { from: 'pregel_loop', to: 'pregel_runner', kind: '超步调度与有序后台落盘', summary: 'PregelLoop 驱动 tick() / after_tick()，缓冲 checkpoint_pending_writes，并通过 _checkpointer_put_after_previous 有序后台提交检查点。', sources: [{ path: 'libs/langgraph/langgraph/pregel/_loop.py', line: 534, endLine: 542 }, { path: 'libs/langgraph/langgraph/pregel/_loop.py', line: 671, endLine: 726 }, { path: 'libs/langgraph/langgraph/pregel/_loop.py', line: 1420, endLine: 1438 }] },
        { from: 'node_interrupt', to: 'pregel_runner', kind: 'Scratchpad 按序重放与异常', summary: 'interrupt() 借 scratchpad.interrupt_counter() 按调用顺序匹配恢复值，未命中抛 GraphInterrupt；恢复时从节点起点整段重执行。', sources: [{ path: 'libs/langgraph/langgraph/types.py', line: 985, endLine: 998 }, { path: 'libs/langgraph/langgraph/types.py', line: 1086, endLine: 1121 }] },
        { from: 'pregel_runner', to: 'checkpoint_saver', kind: '选择性任务提交', summary: 'PregelRunner.commit() 遇到 GraphInterrupt 仅保存 INTERRUPT + RESUME 写入；_should_stop_others() 放行同超步兄弟任务继续完成。', sources: [{ path: 'libs/langgraph/langgraph/pregel/_runner.py', line: 583, endLine: 624 }, { path: 'libs/langgraph/langgraph/pregel/_runner.py', line: 626, endLine: 650 }] },
        { from: 'pregel_loop', to: 'exit_suppressor', kind: '退出与中断上下文钩子', summary: '_suppress_interrupt() 触发 exit 模式统一刷盘，并仅在顶层图（not self.is_nested）抑制 GraphInterrupt。', sources: [{ path: 'libs/langgraph/langgraph/pregel/_loop.py', line: 1557, endLine: 1580 }, { path: 'libs/langgraph/langgraph/pregel/_loop.py', line: 1612, endLine: 1619 }] },
        { from: 'exit_suppressor', to: 'checkpoint_saver', kind: '延迟刷盘与 apply_writes', summary: 'exit 模式下退出时依次执行 _put_exit_delta_writes()、_put_checkpoint() 与 _put_pending_writes()；顶层中断调 apply_writes() 输出最终状态。', sources: [{ path: 'libs/langgraph/langgraph/pregel/_loop.py', line: 580, endLine: 588 }, { path: 'libs/langgraph/langgraph/pregel/_loop.py', line: 1346, endLine: 1372 }, { path: 'libs/langgraph/langgraph/pregel/_loop.py', line: 1581, endLine: 1605 }, { path: 'libs/langgraph/langgraph/pregel/_algo.py', line: 233, endLine: 241 }] },
      ],
      boundaries: [
        { heading: 'interrupt() 恢复时会从头重放整个节点，且按调用顺序匹配恢复值', paragraphs: ['由于 interrupt() 靠抛出 GraphInterrupt 暂停并用 scratchpad.interrupt_counter() 按序索引恢复列表，使用 Command(resume=...) 恢复后会从节点第一行重新执行。放在 interrupt() 之前的非幂等副作用（如发邮件、扣费或外部 API 写入）会被重复触发；节点内若条件分支改变了多次 interrupt() 的顺序，也会导致恢复值错位。'], sources: [{ path: 'libs/langgraph/langgraph/types.py', line: 989, endLine: 996 }, { path: 'libs/langgraph/langgraph/types.py', line: 1092, endLine: 1121 }] },
        { heading: '默认 durability="async" 异步落盘，而 "exit" 模式崩溃会丢失中间检查点', paragraphs: ['默认 "async" 模式下，PregelLoop 把检查点提交到 BackgroundExecutor 后立刻进入下一个超步，只有 durability="sync" 会阻塞等待 _put_checkpoint_fut.result()。在 durability="exit" 模式下，put_writes() 与 _put_checkpoint() 在中间超步均不写库，若进程在退出前崩溃，中间超步状态将无法恢复。'], sources: [{ path: 'libs/langgraph/langgraph/pregel/main.py', line: 2715, endLine: 2716 }, { path: 'libs/langgraph/langgraph/pregel/main.py', line: 3100, endLine: 3101 }, { path: 'libs/langgraph/langgraph/pregel/_loop.py', line: 535, endLine: 540 }, { path: 'libs/langgraph/langgraph/pregel/_loop.py', line: 1346, endLine: 1348 }, { path: 'libs/langgraph/langgraph/pregel/_loop.py', line: 1564, endLine: 1574 }] },
      ],
      limits: [
        '本文是独立静态源码分析，不代表 LangGraph 维护者背书；结论仅限 langchain-ai/langgraph 固定提交 07eb85e580a8cb5611dd9a87672a84a9bb6cb39d（1.3.0）。',
        '6 条证据聚焦 Pregel 持久化模式、interrupt() 按序重放、PregelRunner.commit()、_suppress_interrupt() 与检查点刷盘；Postgres/SQLite 具体 Checkpointer 后端、分布式 LangGraph Server 队列及 StateGraph 编译器内部实现不在本轮范围内。',
        '静态源码核对不能证明数据库事务隔离级别、后台线程调度延迟，或第三方 BaseCheckpointSaver 实现的崩溃恢复表现。',
        '未启用 checkpointer 时调用 interrupt()，或在两次恢复之间修改节点结构，都应结合实际锁定版本验证兼容性。',
      ],
      starterPrompt: '只审查 langchain-ai/langgraph 固定提交 07eb85e580a8cb5611dd9a87672a84a9bb6cb39d。梳理 Pregel 持久化模式（默认 "async" 后台串行落盘、仅 "sync" 阻塞等待 _put_checkpoint_fut、"exit" 延迟到 _suppress_interrupt 刷盘），核对 types.py 中 interrupt() 按调用序匹配与整节点重放，分析 PregelRunner.commit() 在 GraphInterrupt 时仅存 INTERRUPT+RESUME 且不取消同超步兄弟任务，并区分顶层抑制与子图冒泡。不要推断外部数据库 Checkpointer 或 LangGraph Cloud 逻辑。',
    },
  },
  {
    slug: 'codex-approval-guardian-sandbox',
    page: 'cases/codex-approval-guardian-sandbox',
    artifact: 'cases/codex-approval-guardian-sandbox.architecture.html',
    input: 'cases/codex-approval-guardian-sandbox.architecture.json',
    diagramType: 'architecture',
    repository: {
      name: 'openai/codex',
      url: 'https://github.com/openai/codex',
      revision: 'd482f280f0745401787cd694aebd154403e5f3a2',
    },
    en: {
      title: 'Codex Architecture Diagram: Approval & Sandbox — Archify',
      description: 'Codex architecture diagram at d482f28: trace CLI approval hooks, human-once locks, Guardian review scope, denied-read sandbox guards, and retries.',
      question: 'How does OpenAI Codex coordinate approval hooks, Guardian review, and OS sandboxes—and when does escalation fail closed?',
      shortAnswer: [
        'At pinned commit d482f28, ToolOrchestrator resolves exec approval before running commands under SandboxManager (Seatbelt on macOS, LinuxSeccomp on Linux, WindowsMxc or WindowsRestrictedToken on Windows). Permission-request hooks run first: a hook Deny always blocks, while a hook Allow is ignored whenever NeedsHumanApproval applies—and human-once checkpoints also bypass Guardian review and session approval caching.',
        'Two escalation guards prevent silent sandbox weakening: active denied-read rules block unsandboxed first-attempt bypasses (requiring an available native sandbox via ensure_native_sandbox) and abort unsandboxed filesystem retries; meanwhile, a Guardian verdict only covers the reviewed sandboxed attempt and never pre-approves an unsandboxed retry (only User or Hook approvals can), while AskForApproval::OnRequest forbids unsandboxed filesystem retries except for managed-network blocks. This is independent static source analysis, not upstream endorsement or a runtime trace.',
      ],
      path: [
        { heading: '1. Approval policy resolution, permission hooks, and human-once lock', paragraphs: ['codex-rs/core/src/tools/orchestrator.rs resolves each tool call to Skip, NeedsApproval, NeedsHumanApproval, or Forbidden (falling back to default_exec_approval_requirement() in sandboxing.rs). Inside Session::request_approval_with_user_prompt() in approvals.rs, check_approval_requirement() rejects NeedsHumanApproval when the session mandates strict_auto_review or disallows ApprovalsReviewer::User; run_permission_request_hooks() then runs first where Deny always wins, while Allow is ignored under needs_verdict so human-once checkpoints skip both Guardian and with_cached_approval().'] },
        { heading: '2. Denied-read guards and SandboxManager OS backend transform', paragraphs: ['Before the first attempt, sandbox_override_for_first_attempt() checks has_denied_reads: when denied-read restrictions exist, even an ExecPolicy Skip { bypass_sandbox: true } cannot yield BypassSandboxFirstAttempt, and an approved escalation must stay inside EscalatedSandboxWithRestrictions with ensure_native_sandbox() failing closed on SandboxType::None. SandboxManager::transform() in codex-rs/sandboxing/src/manager.rs selects MacosSeatbelt, LinuxSeccomp, WindowsMxc, or WindowsRestrictedToken, failing closed with SandboxUnavailable whenever preference is Require or a filesystem helper has no sandbox backend.'] },
        { heading: '3. Guardian review isolation and post-denial retry boundaries', paragraphs: ['When automated review handles an approval, codex-rs/core/src/guardian/review.rs runs the Guardian reviewer in a locked-down reusable read-only sandbox session with approval_policy = never and no inherited exec-policy rules. If a sandboxed command returns SandboxErr::Denied, ToolOrchestrator enforces strict retry gates: wants_no_sandbox_approval() returns false for both Never and OnRequest (with one narrow OnRequest exception for managed-network denials under restricted filesystems), has_denied_reads blocks non-network retries and preserves the sandbox on network retries, and retry_preapproved accepts only User or Hook—forcing a fresh RequireEscalated review whenever the initial approval came from Guardian.'] },
      ],
      evidence: [
        { from: 'approval_policy', to: 'sandbox_override', kind: 'approval requirement', summary: 'orchestrator.rs resolves tool or default_exec_approval_requirement(); check_approval_requirement() rejects NeedsHumanApproval in auto-review-only sessions.', sources: [{ path: 'codex-rs/core/src/tools/orchestrator.rs', line: 155, endLine: 208 }, { path: 'codex-rs/core/src/tools/sandboxing.rs', line: 208, endLine: 244 }, { path: 'codex-rs/core/src/tools/approvals.rs', line: 527, endLine: 549 }] },
        { from: 'approval_policy', to: 'hooks_reviewers', kind: 'hook & human-once gate', summary: 'run_permission_request_hooks() runs before reviewers: Deny always wins, Allow is ignored for human-once checkpoints, and human-once skips Guardian and session cache.', sources: [{ path: 'codex-rs/core/src/tools/approvals.rs', line: 602, endLine: 630 }, { path: 'codex-rs/core/src/tools/approvals.rs', line: 689, endLine: 707 }, { path: 'codex-rs/core/src/tools/approvals.rs', line: 858, endLine: 871 }] },
        { from: 'hooks_reviewers', to: 'guardian_session', kind: 'locked Guardian review', summary: 'request_guardian_approval() dispatches to a reusable read-only Guardian session with approval_policy = never and no inherited exec-policy rules.', sources: [{ path: 'codex-rs/core/src/tools/approvals.rs', line: 709, endLine: 787 }, { path: 'codex-rs/core/src/guardian/review.rs', line: 265, endLine: 330 }] },
        { from: 'sandbox_override', to: 'sandbox_manager', kind: 'denied-read override guard', summary: 'has_denied_reads blocks BypassSandboxFirstAttempt even on ExecPolicy Skip; EscalatedSandboxWithRestrictions fails closed if no native sandbox exists.', sources: [{ path: 'codex-rs/core/src/tools/sandboxing.rs', line: 246, endLine: 294 }, { path: 'codex-rs/core/src/tools/orchestrator.rs', line: 211, endLine: 249 }, { path: 'codex-rs/core/src/tools/orchestrator.rs', line: 314, endLine: 324 }] },
        { from: 'sandbox_manager', to: 'retry_escalation', kind: 'OS sandbox dispatch', summary: 'SandboxManager::transform() maps OS backends (Seatbelt, LinuxSeccomp, WindowsMxc, RestrictedToken) and returns SandboxUnavailable when Require resolves to None.', sources: [{ path: 'codex-rs/sandboxing/src/manager.rs', line: 47, endLine: 61 }, { path: 'codex-rs/sandboxing/src/manager.rs', line: 401, endLine: 443 }, { path: 'codex-rs/sandboxing/src/manager.rs', line: 527, endLine: 547 }, { path: 'codex-rs/sandboxing/src/manager.rs', line: 614, endLine: 648 }] },
        { from: 'guardian_session', to: 'retry_escalation', kind: 'retry & escalation gate', summary: 'OnRequest/Never disallow unsandboxed fs retries (except OnRequest network denials); denied reads block fs retries; Guardian verdicts never pre-approve retries.', sources: [{ path: 'codex-rs/core/src/tools/sandboxing.rs', line: 367, endLine: 374 }, { path: 'codex-rs/core/src/tools/orchestrator.rs', line: 410, endLine: 444 }, { path: 'codex-rs/core/src/tools/orchestrator.rs', line: 455, endLine: 514 }] },
      ],
      boundaries: [
        { heading: 'Denied-read policies cannot be bypassed by ExecPolicy Allow or unsandboxed retries', paragraphs: ['When file_system_sandbox_policy has denied-read restrictions, sandbox_override_for_first_attempt() refuses BypassSandboxFirstAttempt even if ExecPolicy returned Skip { bypass_sandbox: true }. Approved escalations stay inside EscalatedSandboxWithRestrictions, ensure_native_sandbox() fails closed if the host lacks a native sandbox, and post-denial filesystem retries are rejected outright while network retries retain the active sandbox.'], sources: [{ path: 'codex-rs/core/src/tools/sandboxing.rs', line: 246, endLine: 275 }, { path: 'codex-rs/core/src/tools/orchestrator.rs', line: 314, endLine: 324 }, { path: 'codex-rs/core/src/tools/orchestrator.rs', line: 435, endLine: 444 }, { path: 'codex-rs/core/src/tools/orchestrator.rs', line: 496, endLine: 499 }] },
        { heading: 'Guardian approvals stay scoped to the sandboxed attempt; OnRequest blocks fs no-sandbox retry', paragraphs: ['After SandboxErr::Denied, retry_preapproved only accepts ApprovalResolutionSource::User or Hook—never Guardian—so escalating to SandboxType::None requires a fresh review with SandboxPermissions::RequireEscalated. Separately, wants_no_sandbox_approval() returns false under both AskForApproval::Never and AskForApproval::OnRequest, permitting an OnRequest retry prompt only for managed-network denials under restricted filesystems.'], sources: [{ path: 'codex-rs/core/src/tools/sandboxing.rs', line: 367, endLine: 374 }, { path: 'codex-rs/core/src/tools/orchestrator.rs', line: 413, endLine: 434 }, { path: 'codex-rs/core/src/tools/orchestrator.rs', line: 455, endLine: 495 }] },
      ],
      limits: [
        'This article is independent static source analysis, not an endorsement by OpenAI or the Codex maintainers. Conclusions are limited to openai/codex commit d482f280f0745401787cd694aebd154403e5f3a2.',
        'The six evidence rows cover ToolOrchestrator, Session approval routing, Guardian review session boundaries, and SandboxManager backend selection; kernel-level seccomp/Landlock/Seatbelt profile syntax, Windows MXC internals, and remote exec-server implementations are outside this scope.',
        'Static source review does not prove OS kernel enforcement strength, Seatbelt/bubblewrap compatibility on specific host distributions, or the classification accuracy of Guardian review models.',
        'Actual runtime isolation depends on host platform capabilities, configured approval_policy, managed network proxy settings, and whether denied-read rules are configured.',
      ],
      starterPrompt: 'Audit only openai/codex commit d482f280f0745401787cd694aebd154403e5f3a2. Trace ToolOrchestrator in codex-rs/core/src/tools/orchestrator.rs, approval routing in approvals.rs (hook Deny precedence, NeedsHumanApproval bypassing hooks Allow, Guardian, and session cache), denied-read guards in sandboxing.rs (blocking BypassSandboxFirstAttempt and requiring ensure_native_sandbox), Guardian read-only review session scope in guardian/review.rs, SandboxManager::transform() fail-closed backend selection in codex-rs/sandboxing/src/manager.rs, and post-denial retry gates (Guardian never pre-approves retries; OnRequest allows only managed-network retry prompts). Do not infer kernel profile syntax or remote exec-server internals.',
    },
    zh: {
      title: 'Codex 架构图：审批 Hook、Guardian 与沙箱 — Archify',
      description: 'Codex 架构图：对照固定提交 d482f28 永久链接，拆解 CLI 权限 Hook 拒绝对抗、人工单次审批锁、Guardian 复核作用域与 denied-read 沙箱升级边界。',
      question: 'OpenAI Codex 如何协同审批 Hook、Guardian 自动复核与系统沙箱，升级执行又在什么条件下强制失败？',
      shortAnswer: [
        '在固定提交 d482f28 中，ToolOrchestrator 会先解析审批要求，再通过 SandboxManager 将命令转译到系统原生沙箱（macOS Seatbelt、LinuxSeccomp、WindowsMxc 或 WindowsRestrictedToken）。权限 Hook 最先运行：Hook 返回 Deny 时一律生效，而遇到 NeedsHumanApproval 时即使 Hook 返回 Allow 也会被忽略，且人工单次审批同时跳过 Guardian 自动复核与会话审批缓存。',
        '两条升级防线避免沙箱被静默降级：只要存在 denied-read 规则，首轮尝试就会禁用 BypassSandboxFirstAttempt（通过 ensure_native_sandbox 要求宿主存在原生沙箱），沙箱拒绝后的文件系统无沙箱重试也会直接中止；同时 Guardian 的放行裁决仅覆盖原沙箱权限，绝不预授权无沙箱重试（只有 User 或 Hook 来源可以），而 AskForApproval::OnRequest 仅对受管网络阻断开放一次重试询问。本文为独立静态源码分析，不代表上游背书，也不是运行时 trace。',
      ],
      path: [
        { heading: '1. 审批策略解析、权限 Hook 优先权与人工单次锁', paragraphs: ['codex-rs/core/src/tools/orchestrator.rs 将每次工具调用解析为 Skip、NeedsApproval、NeedsHumanApproval 或 Forbidden（缺省回退到 sandboxing.rs 的 default_exec_approval_requirement()）。进入 approvals.rs 的 Session::request_approval_with_user_prompt() 后，check_approval_requirement() 会在强制自动复核的会话中直接拒绝 NeedsHumanApproval；随后 run_permission_request_hooks() 先行判定，Deny 永远胜出，而 needs_verdict 为真时忽略 Allow，并让人工单次审批跳过 Guardian 与 with_cached_approval()。'] },
        { heading: '2. Denied-Read 降级阻断与 SandboxManager 原生后端选择', paragraphs: ['首轮执行前，sandbox_override_for_first_attempt() 先检查 has_denied_reads：一旦存在禁读规则，即便 ExecPolicy 返回 Skip { bypass_sandbox: true } 也无法拿到 BypassSandboxFirstAttempt，经批准的提权也必须停留在 EscalatedSandboxWithRestrictions，并由 ensure_native_sandbox() 在 SandboxType::None 时直接拒绝。codex-rs/sandboxing/src/manager.rs 的 SandboxManager::transform() 负责映射 MacosSeatbelt、LinuxSeccomp、WindowsMxc 或 WindowsRestrictedToken，当偏好为 Require 或文件系统辅助器无可用后端时返回 SandboxUnavailable 强制失败。'] },
        { heading: '3. Guardian 只读复核隔离与拒绝后重试门禁', paragraphs: ['走自动复核路径时，codex-rs/core/src/guardian/review.rs 将 Guardian 运行在锁定只读沙箱、approval_policy = never 且不继承 exec-policy 规则的复用会话中。命令触发 SandboxErr::Denied 后，ToolOrchestrator 执行三道重试约束：wants_no_sandbox_approval() 对 Never 与 OnRequest 均返回 false（仅在 OnRequest + 受限文件系统 + 受管网络阻断时例外）；has_denied_reads 直接阻断非网络重试并在网络重试中继续保留沙箱；retry_preapproved 仅认 User 或 Hook，若首轮由 Guardian 放行则必须携带 RequireEscalated 重新审查。'] },
      ],
      evidence: [
        { from: 'approval_policy', to: 'sandbox_override', kind: '审批要求解析', summary: 'orchestrator.rs 解析工具或默认审批要求；check_approval_requirement() 在仅允许自动复核的会话中直接拒绝 NeedsHumanApproval。', sources: [{ path: 'codex-rs/core/src/tools/orchestrator.rs', line: 155, endLine: 208 }, { path: 'codex-rs/core/src/tools/sandboxing.rs', line: 208, endLine: 244 }, { path: 'codex-rs/core/src/tools/approvals.rs', line: 527, endLine: 549 }] },
        { from: 'approval_policy', to: 'hooks_reviewers', kind: 'Hook 与人工单次锁', summary: 'run_permission_request_hooks() 先于审查者执行：Deny 永远生效，人工单次检查点忽略 Allow 并跳过 Guardian 与会话缓存。', sources: [{ path: 'codex-rs/core/src/tools/approvals.rs', line: 602, endLine: 630 }, { path: 'codex-rs/core/src/tools/approvals.rs', line: 689, endLine: 707 }, { path: 'codex-rs/core/src/tools/approvals.rs', line: 858, endLine: 871 }] },
        { from: 'hooks_reviewers', to: 'guardian_session', kind: '锁定 Guardian 复核', summary: 'request_guardian_approval() 调度到只读沙箱、approval_policy = never 且不继承 exec-policy 的可复用 Guardian 会话。', sources: [{ path: 'codex-rs/core/src/tools/approvals.rs', line: 709, endLine: 787 }, { path: 'codex-rs/core/src/guardian/review.rs', line: 265, endLine: 330 }] },
        { from: 'sandbox_override', to: 'sandbox_manager', kind: 'Denied-Read 提权守卫', summary: 'has_denied_reads 阻断 BypassSandboxFirstAttempt（即使 ExecPolicy 为 Skip）；EscalatedSandboxWithRestrictions 缺少原生沙箱时强制失败。', sources: [{ path: 'codex-rs/core/src/tools/sandboxing.rs', line: 246, endLine: 294 }, { path: 'codex-rs/core/src/tools/orchestrator.rs', line: 211, endLine: 249 }, { path: 'codex-rs/core/src/tools/orchestrator.rs', line: 314, endLine: 324 }] },
        { from: 'sandbox_manager', to: 'retry_escalation', kind: 'OS 沙箱后端分发', summary: 'SandboxManager::transform() 映射系统沙箱后端（Seatbelt、LinuxSeccomp、WindowsMxc、RestrictedToken），Require 落到 None 时报 SandboxUnavailable。', sources: [{ path: 'codex-rs/sandboxing/src/manager.rs', line: 47, endLine: 61 }, { path: 'codex-rs/sandboxing/src/manager.rs', line: 401, endLine: 443 }, { path: 'codex-rs/sandboxing/src/manager.rs', line: 527, endLine: 547 }, { path: 'codex-rs/sandboxing/src/manager.rs', line: 614, endLine: 648 }] },
        { from: 'guardian_session', to: 'retry_escalation', kind: '拒绝后重试与升级门禁', summary: 'OnRequest/Never 禁用无沙箱文件系统重试（仅 OnRequest 网络阻断例外）；denied-read 阻断文件重试；Guardian 裁决绝不预授权重试。', sources: [{ path: 'codex-rs/core/src/tools/sandboxing.rs', line: 367, endLine: 374 }, { path: 'codex-rs/core/src/tools/orchestrator.rs', line: 410, endLine: 444 }, { path: 'codex-rs/core/src/tools/orchestrator.rs', line: 455, endLine: 514 }] },
      ],
      boundaries: [
        { heading: '存在 denied-read 禁读规则时，ExecPolicy Allow 与无沙箱重试均被阻断', paragraphs: ['当 file_system_sandbox_policy 包含禁读限制时，即便 ExecPolicy 返回 Skip { bypass_sandbox: true }，sandbox_override_for_first_attempt() 也不会给出 BypassSandboxFirstAttempt。获批提权只能进入 EscalatedSandboxWithRestrictions，宿主缺少原生沙箱时 ensure_native_sandbox() 直接拒绝；且沙箱拒绝后不会进行无沙箱文件系统重试，网络重试也必须继续保留原沙箱。'], sources: [{ path: 'codex-rs/core/src/tools/sandboxing.rs', line: 246, endLine: 275 }, { path: 'codex-rs/core/src/tools/orchestrator.rs', line: 314, endLine: 324 }, { path: 'codex-rs/core/src/tools/orchestrator.rs', line: 435, endLine: 444 }, { path: 'codex-rs/core/src/tools/orchestrator.rs', line: 496, endLine: 499 }] },
        { heading: 'Guardian 裁决不预授权无沙箱重试，且 OnRequest 仅对网络阻断放开重试询问', paragraphs: ['触发 SandboxErr::Denied 后，retry_preapproved 仅承认 ApprovalResolutionSource::User 或 Hook，绝不承认 Guardian——升级到 SandboxType::None 时必须以 SandboxPermissions::RequireEscalated 重新审查。另外，wants_no_sandbox_approval() 在 AskForApproval::Never 与 OnRequest 下均返回 false，仅在 OnRequest 叠加受管网络阻断且文件系统受限时允许发起网络重试审批。'], sources: [{ path: 'codex-rs/core/src/tools/sandboxing.rs', line: 367, endLine: 374 }, { path: 'codex-rs/core/src/tools/orchestrator.rs', line: 413, endLine: 434 }, { path: 'codex-rs/core/src/tools/orchestrator.rs', line: 455, endLine: 495 }] },
      ],
      limits: [
        '本文是独立静态源码分析，不代表 OpenAI 或 Codex 维护者背书；结论仅限 openai/codex 固定提交 d482f280f0745401787cd694aebd154403e5f3a2。',
        '6 条证据聚焦 ToolOrchestrator、Session 审批路由、Guardian 复核会话边界与 SandboxManager 后端选择；内核级 seccomp/Landlock/Seatbelt 策略语法、Windows MXC 内部实现及远程 exec-server 逻辑不在本轮范围内。',
        '静态源码核对不能证明特定宿主机内核隔离强度、不同发行版下 bubblewrap/Seatbelt 兼容性，或 Guardian 复核模型的分类准确率。',
        '实际运行隔离效果取决于宿主机平台能力、approval_policy 配置、受管网络代理状态以及是否配置了 denied-read 禁读规则。',
      ],
      starterPrompt: '只审查 openai/codex 固定提交 d482f280f0745401787cd694aebd154403e5f3a2。梳理 codex-rs/core/src/tools/orchestrator.rs 的 ToolOrchestrator、approvals.rs 的审批路由（权限 Hook Deny 优先、NeedsHumanApproval 跳过 Hook Allow / Guardian / 会话缓存）、sandboxing.rs 的 denied-read 守卫（阻断 BypassSandboxFirstAttempt 且要求 ensure_native_sandbox）、guardian/review.rs 的只读复核会话范围、codex-rs/sandboxing/src/manager.rs 的 SandboxManager::transform() 后端映射与失败关闭，以及拒绝后重试门禁（Guardian 绝不预授权重试、OnRequest 仅对受管网络阻断开放重试询问）。不要推断内核策略语法或远程 exec-server 内部实现。',
    },
  },
  {
    slug: 'n8n-task-runner-broker-sandbox',
    page: 'cases/n8n-task-runner-broker-sandbox',
    artifact: 'cases/n8n-task-runner-broker-sandbox.architecture.html',
    input: 'cases/n8n-task-runner-broker-sandbox.architecture.json',
    diagramType: 'architecture',
    repository: {
      name: 'n8n-io/n8n',
      url: 'https://github.com/n8n-io/n8n',
      revision: 'b43661df0f4748a57b8c3a41fa6b4a649dbccb4d',
    },
    en: {
      title: 'n8n Architecture Diagram: Task Runner & Sandbox — Archify',
      description: 'n8n Task Runner architecture diagram at b43661d: trace single-use grant tokens, ID eviction, 80% shutdown drain, VM hardening, and Proxy membranes.',
      question: 'How does n8n isolate Code node execution across Task Broker auth, WebSocket liveness, and JsTaskRunner hardening—and where do those boundaries end?',
      shortAnswer: [
        'At pinned commit b43661d, TaskBrokerServer authenticates runners before WebSocket upgrade using timingSafeEqual on the shared auth token and a single-use grant token consumed atomically via cacheService.take(key), with a 5 req/s rate limit on both /auth and /_ws and token-bound runner IDs overriding runner-reported IDs. On the WebSocket layer, duplicate runner IDs evict live connections, broken sockets force the runner process to exit(1) because grant tokens cannot be reused, and shutdown caps in-flight task timeouts to 80% of gracefulShutdownTimeout while sending broker:drain.',
        'Inside JsTaskRunner, secure mode locks Buffer.poolSize = 0, replaces Buffer.allocUnsafe, freezes globals and unreachable prototypes while selectively locking 6 EventEmitter.prototype methods so Node streams keep working, wraps allowlisted require() exports in a recursive write-blocking Proxy membrane across the shared process module cache, and runs user code in node:vm with a prelude that deletes and locks Error.prepareStackTrace. Enabling insecureMode skips VM isolation, prototype freezing, and module membranes via new Function("with(context)"). This is independent static source analysis, not upstream endorsement or a runtime trace.',
      ],
      path: [
        { heading: '1. Pre-upgrade grant-token auth, duplicate ID eviction, and 80% drain budget', paragraphs: ['packages/cli/src/task-runners/task-broker/task-broker-server.ts generates a 32-byte random authToken if unset, enforces 5 req/s rate limits on POST /auth and /_ws upgrades, validates Bearer grant tokens via TaskBrokerAuthService (timingSafeEqual + single-use cacheService.take) before upgrading, and lets a token-bound runner ID win in resolveRunnerId(). TaskBrokerWsServer runs ping/pong liveness checks, evicts existing live sockets on duplicate runner IDs while ignoring buffered frames from replaced connections, and at shutdown caps task timeouts to SHUTDOWN_TASK_BUDGET_RATIO = 0.8 of gracefulShutdownTimeout.'] },
        { heading: '2. Offer scheduling, unreachable-offer pruning, and single-use runner exit', paragraphs: ['TaskBroker matches runner task offers against pending requests, caps request timeout refreshes at MAX_REQUEST_TIMEOUT_REFRESHES = 3 after runner-side failures, prunes expired and unreachable-socket offers before matching, and fails all in-flight tasks when a runner deregisters. On the runner side, TaskRunner sends 5s offers every 250ms up to maxConcurrency and calls process.exit(1) on WebSocket errors or unexpected closes because single-use grant tokens cannot reconnect.'] },
        { heading: '3. JsTaskRunner VM hardening, prototype freeze, require() Proxy membrane, and insecureMode', paragraphs: ['In default secure mode, JsTaskRunner pre-loads allowlisted external modules before freezing prototypes, binds Buffer.allocUnsafe/allocUnsafeSlow to Buffer.alloc and locks Buffer.poolSize = 0, calls freezeGlobals() (covering globalThis functions and unreachable prototypes while leaving EventEmitter.prototype extensible with 6 locked methods), and wraps allowlisted require() exports in a recursive write-blocking Proxy membrane. Code runs in node:vm with a prelude locking Error.prepareStackTrace before disabling Object.defineProperty; insecureMode falls back to runDirectly() via new Function("with(context)") without VM or membrane isolation.'] },
      ],
      evidence: [
        { from: 'broker_auth', to: 'ws_liveness', kind: 'single-use grant auth', summary: 'TaskBrokerServer rate-limits /auth and /_ws at 5 req/s, checks timingSafeEqual + single-use take(key) before upgrade, and enforces boundRunnerId.', sources: [{ path: 'packages/cli/src/task-runners/task-broker/task-broker-server.ts', line: 63, endLine: 90 }, { path: 'packages/cli/src/task-runners/task-broker/task-broker-server.ts', line: 182, endLine: 266 }, { path: 'packages/cli/src/task-runners/task-broker/task-broker-server.ts', line: 296, endLine: 308 }, { path: 'packages/cli/src/task-runners/task-broker/auth/task-broker-auth.service.ts', line: 33, endLine: 69 }] },
        { from: 'broker_auth', to: 'task_broker', kind: 'WS liveness & drain cap', summary: 'TaskBrokerWsServer drops failed ping/pong sockets, evicts duplicate runner IDs, ignores stale frames, and caps shutdown task timeouts at 80%.', sources: [{ path: 'packages/cli/src/task-runners/task-broker/task-broker-ws-server.ts', line: 36, endLine: 36 }, { path: 'packages/cli/src/task-runners/task-broker/task-broker-ws-server.ts', line: 98, endLine: 129 }, { path: 'packages/cli/src/task-runners/task-broker/task-broker-ws-server.ts', line: 172, endLine: 200 }, { path: 'packages/cli/src/task-runners/task-broker/task-broker-ws-server.ts', line: 316, endLine: 343 }] },
        { from: 'ws_liveness', to: 'runner_client', kind: 'offer matching & pruning', summary: 'TaskBroker caps request timeout refreshes at 3, prunes expired/unreachable offers before matching, and fails in-flight tasks on runner deregistration.', sources: [{ path: 'packages/cli/src/task-runners/task-broker/task-broker.service.ts', line: 51, endLine: 61 }, { path: 'packages/cli/src/task-runners/task-broker/task-broker.service.ts', line: 175, endLine: 183 }, { path: 'packages/cli/src/task-runners/task-broker/task-broker.service.ts', line: 213, endLine: 265 }] },
        { from: 'task_broker', to: 'js_sandbox', kind: 'runner lifecycle & offers', summary: 'TaskRunner authenticates with Bearer grantToken, sends 5s offers every 250ms up to maxConcurrency, and calls process.exit(1) on unexpected disconnect.', sources: [{ path: 'packages/@n8n/task-runner/src/task-runner.ts', line: 125, endLine: 151 }, { path: 'packages/@n8n/task-runner/src/task-runner.ts', line: 173, endLine: 190 }, { path: 'packages/@n8n/task-runner/src/task-runner.ts', line: 200, endLine: 242 }] },
        { from: 'runner_client', to: 'require_membrane', kind: 'VM prelude vs insecureMode', summary: 'JsTaskRunner locks Buffer.poolSize=0, runs node:vm with Error.prepareStackTrace locked, or bypasses VM/hardening via new Function in insecureMode.', sources: [{ path: 'packages/@n8n/task-runner/src/js-task-runner/js-task-runner.ts', line: 152, endLine: 201 }, { path: 'packages/@n8n/task-runner/src/js-task-runner/js-task-runner.ts', line: 352, endLine: 358 }, { path: 'packages/@n8n/task-runner/src/js-task-runner/js-task-runner.ts', line: 664, endLine: 704 }] },
        { from: 'js_sandbox', to: 'require_membrane', kind: 'prototype freeze & Proxy membrane', summary: 'freezeGlobals() freezes globals and unreachable prototypes while locking 6 EventEmitter methods; createRequireResolver() wraps exports in a write-blocking Proxy.', sources: [{ path: 'packages/@n8n/task-runner/src/js-task-runner/prototype-hardening.ts', line: 10, endLine: 43 }, { path: 'packages/@n8n/task-runner/src/js-task-runner/prototype-hardening.ts', line: 51, endLine: 122 }, { path: 'packages/@n8n/task-runner/src/js-task-runner/require-resolver.ts', line: 68, endLine: 136 }] },
      ],
      boundaries: [
        { heading: 'insecureMode removes VM isolation, prototype freezing, and require() Proxy membranes', paragraphs: ['In default secure mode, JsTaskRunner freezes globals, locks Buffer.poolSize = 0, wraps allowlisted require() modules in a recursive write-blocking Proxy membrane, and executes inside node:vm with Error.prepareStackTrace disabled. When jsRunnerConfig.insecureMode is enabled, constructor skips preventPrototypePollution(), passes secureModules: false, and executes user code via new Function("context", "with(context) { ... }") directly in the runner realm.'], sources: [{ path: 'packages/@n8n/task-runner/src/js-task-runner/js-task-runner.ts', line: 152, endLine: 161 }, { path: 'packages/@n8n/task-runner/src/js-task-runner/js-task-runner.ts', line: 352, endLine: 358 }, { path: 'packages/@n8n/task-runner/src/js-task-runner/js-task-runner.ts', line: 696, endLine: 704 }] },
        { heading: 'Grant tokens are single-use and duplicate runner IDs evict live connections', paragraphs: ['TaskBrokerAuthService.tryConsumeGrantToken() consumes each grant token atomically with cacheService.take(key), so a runner cannot reconnect on the same token and exits with code 1 on unexpected WebSocket close. Separately, if two runners connect with the same runner ID, TaskBrokerWsServer evicts the existing live connection and forces them to thrash unless each runner receives a unique N8N_RUNNERS_ID.'], sources: [{ path: 'packages/cli/src/task-runners/task-broker/auth/task-broker-auth.service.ts', line: 59, endLine: 69 }, { path: 'packages/cli/src/task-runners/task-broker/task-broker-ws-server.ts', line: 174, endLine: 184 }, { path: 'packages/@n8n/task-runner/src/task-runner.ts', line: 149, endLine: 151 }, { path: 'packages/@n8n/task-runner/src/task-runner.ts', line: 183, endLine: 190 }] },
      ],
      limits: [
        'This article is independent static source analysis, not an endorsement by n8n GmbH or the n8n maintainers. Conclusions are limited to n8n-io/n8n commit b43661df0f4748a57b8c3a41fa6b4a649dbccb4d.',
        'The six evidence rows cover TaskBrokerServer, TaskBrokerAuthService, TaskBrokerWsServer, TaskBroker, TaskRunner, and JsTaskRunner hardening; the Python task runner, Docker/container launcher policies, and workflow queue-mode scaling are outside this scope.',
        'Static source review does not prove V8 node:vm sandbox completeness against zero-day engine escapes, OS container isolation, or the safety of operator-allowlisted external npm packages.',
        'Production security still depends on keeping the Task Broker port internal, disabling insecureMode, maintaining tight module allowlists, and running external runners in isolated containers.',
      ],
      starterPrompt: 'Audit only n8n-io/n8n commit b43661df0f4748a57b8c3a41fa6b4a649dbccb4d. Trace TaskBrokerServer pre-upgrade auth (5 req/s rate limit, timingSafeEqual, single-use cacheService.take grant token, boundRunnerId override), TaskBrokerWsServer (ping/pong liveness, duplicate runner ID eviction, 80% SHUTDOWN_TASK_BUDGET_RATIO timeout cap), TaskBroker (3-refresh cap, unreachable offer pruning), TaskRunner WS exit(1) on broken connection, and JsTaskRunner (Buffer.poolSize=0, freezeGlobals + 6 locked EventEmitter methods, write-blocking Proxy membrane on require(), node:vm Error.prepareStackTrace lock vs insecureMode new Function). Do not infer Python runner or container orchestration details.',
    },
    zh: {
      title: 'n8n 架构图：Task Runner 鉴权与 JS 沙箱 — Archify',
      description: 'n8n Task Runner 架构图：对照固定提交 b43661d 永久链接，拆解一次性授权令牌、重复 ID 踢线、80% 停机预算、JS VM 硬化、Proxy 膜与 insecureMode 边界。',
      question: 'n8n 如何通过 Task Broker 鉴权、WebSocket 活性检查与 JsTaskRunner 硬化隔离 Code 节点执行，这些边界又在哪里止步？',
      shortAnswer: [
        '在固定提交 b43661d 中，TaskBrokerServer 在 WebSocket 升级前完成鉴权：对共享 authToken 使用 timingSafeEqual 常量时间比对，并用 cacheService.take(key) 原子消费一次性 grant token，同时对 /auth 与 /_ws 均施加每秒 5 次限流，且令牌绑定的 boundRunnerId 会覆盖 runner 自报 ID。WebSocket 层在检测到重复 runner ID 时会直接踢掉在线旧连接；因为 grant token 只能用一次，runner 断连后直接 process.exit(1)；停机时则将任务超时压到 gracefulShutdownTimeout 的 80% 并广播 broker:drain。',
        '进入 JsTaskRunner 后，默认 secure 模式会锁死 Buffer.poolSize = 0 并替换 Buffer.allocUnsafe，冻结全局及不可达原型（同时对 EventEmitter.prototype 仅锁定 6 个关键方法以保 Node 流子类可用），对共享进程模块缓存上的 require() 导出套上递归禁写 Proxy 膜，并在 node:vm 前置脚本里删除锁定 Error.prepareStackTrace。一旦开启 insecureMode，VM 隔离、原型冻结与模块膜都会跳过，直接走 new Function("with(context)")。本文为独立静态源码分析，不代表上游背书，也不是运行时 trace。',
      ],
      path: [
        { heading: '1. 升级前一次性令牌鉴权、重复 ID 踢线与 80% 停机排空预算', paragraphs: ['packages/cli/src/task-runners/task-broker/task-broker-server.ts 在未配置 authToken 时自动生成 32 字节随机密钥，对 POST /auth 与 /_ws 升级均实施每秒 5 次限流，升级前通过 TaskBrokerAuthService（timingSafeEqual + 一次性 cacheService.take）验签，并在 resolveRunnerId() 中优先采用令牌绑定的 runner ID。TaskBrokerWsServer 负责 ping/pong 心跳踢除失联连接、重复 ID 顶替旧连接并忽略旧 socket 残留缓冲帧，以及停机时按 SHUTDOWN_TASK_BUDGET_RATIO = 0.8 截断在途任务超时。'] },
        { heading: '2. Offer 撮合调度、不可达清理与一次性连接退出机制', paragraphs: ['TaskBroker 将 runner 的 task offer 与待处理请求撮合，遇到 runner 侧失败最多刷新请求超时 MAX_REQUEST_TIMEOUT_REFRESHES = 3 次，撮合前会清理过期与已不可达 socket 的 offer，并在 runner 注销时统一失败其在途任务。Runner 侧每 250ms 按 maxConcurrency 补发 5 秒有效期 offer；由于 grant token 不可复用，发生 WS 异常或非预期断连时直接调用 process.exit(1)。'] },
        { heading: '3. JsTaskRunner VM 硬化、原型冻结、require() Proxy 膜与 insecureMode', paragraphs: ['默认 secure 模式下，JsTaskRunner 在冻结原型前先预加载白名单外部模块，将 Buffer.allocUnsafe/allocUnsafeSlow 改绑 Buffer.alloc 并锁死 Buffer.poolSize = 0，调用 freezeGlobals() 冻结全局与不可达原型（对 EventEmitter.prototype 仅锁定 6 个方法），并用递归禁写 Proxy 膜保护白名单 require() 导出。用户代码在 node:vm 中运行，前置脚本先锁定 Error.prepareStackTrace 再禁用 Object.defineProperty；而 insecureMode 会退回 runDirectly() 的 new Function("with(context)")，完全跳过 VM 与模块膜。'] },
      ],
      evidence: [
        { from: 'broker_auth', to: 'ws_liveness', kind: '一次性令牌与升级前鉴权', summary: 'TaskBrokerServer 对 /auth 与 /_ws 限流 5 req/s，升级前用 timingSafeEqual + 一次性 take(key) 验签，并强制 boundRunnerId 优先。', sources: [{ path: 'packages/cli/src/task-runners/task-broker/task-broker-server.ts', line: 63, endLine: 90 }, { path: 'packages/cli/src/task-runners/task-broker/task-broker-server.ts', line: 182, endLine: 266 }, { path: 'packages/cli/src/task-runners/task-broker/task-broker-server.ts', line: 296, endLine: 308 }, { path: 'packages/cli/src/task-runners/task-broker/auth/task-broker-auth.service.ts', line: 33, endLine: 69 }] },
        { from: 'broker_auth', to: 'task_broker', kind: 'WS 心跳、踢线与 80% 停机预算', summary: 'TaskBrokerWsServer 靠 ping/pong 剔除失活连接、重复 ID 顶替旧连接并忽略旧帧，停机时把任务超时封顶到优雅停机的 80%。', sources: [{ path: 'packages/cli/src/task-runners/task-broker/task-broker-ws-server.ts', line: 36, endLine: 36 }, { path: 'packages/cli/src/task-runners/task-broker/task-broker-ws-server.ts', line: 98, endLine: 129 }, { path: 'packages/cli/src/task-runners/task-broker/task-broker-ws-server.ts', line: 172, endLine: 200 }, { path: 'packages/cli/src/task-runners/task-broker/task-broker-ws-server.ts', line: 316, endLine: 343 }] },
        { from: 'ws_liveness', to: 'runner_client', kind: 'Offer 撮合与不可达清理', summary: 'TaskBroker 将请求超时刷新上限锁在 3 次，撮合前丢弃过期或不可达 runner 的 offer，注销时立即失败所有在途任务。', sources: [{ path: 'packages/cli/src/task-runners/task-broker/task-broker.service.ts', line: 51, endLine: 61 }, { path: 'packages/cli/src/task-runners/task-broker/task-broker.service.ts', line: 175, endLine: 183 }, { path: 'packages/cli/src/task-runners/task-broker/task-broker.service.ts', line: 213, endLine: 265 }] },
        { from: 'task_broker', to: 'js_sandbox', kind: 'Runner 生命周期与退出边界', summary: 'TaskRunner 持 Bearer grantToken 建连，每 250ms 按并发上限发 5 秒 offer，因令牌一次性，非预期断连直接 process.exit(1)。', sources: [{ path: 'packages/@n8n/task-runner/src/task-runner.ts', line: 125, endLine: 151 }, { path: 'packages/@n8n/task-runner/src/task-runner.ts', line: 173, endLine: 190 }, { path: 'packages/@n8n/task-runner/src/task-runner.ts', line: 200, endLine: 242 }] },
        { from: 'runner_client', to: 'require_membrane', kind: 'VM 前置锁与 insecureMode 分界', summary: 'JsTaskRunner 锁死 Buffer.poolSize=0、在 node:vm 中锁定 Error.prepareStackTrace；insecureMode 改用 new Function 跳过全部硬化。', sources: [{ path: 'packages/@n8n/task-runner/src/js-task-runner/js-task-runner.ts', line: 152, endLine: 201 }, { path: 'packages/@n8n/task-runner/src/js-task-runner/js-task-runner.ts', line: 352, endLine: 358 }, { path: 'packages/@n8n/task-runner/src/js-task-runner/js-task-runner.ts', line: 664, endLine: 704 }] },
        { from: 'js_sandbox', to: 'require_membrane', kind: '原型冻结与 require Proxy 膜', summary: 'freezeGlobals() 冻结全局与不可达原型并对 EventEmitter 仅锁 6 个方法；createRequireResolver() 用禁写 Proxy 防止跨任务污染共享模块。', sources: [{ path: 'packages/@n8n/task-runner/src/js-task-runner/prototype-hardening.ts', line: 10, endLine: 43 }, { path: 'packages/@n8n/task-runner/src/js-task-runner/prototype-hardening.ts', line: 51, endLine: 122 }, { path: 'packages/@n8n/task-runner/src/js-task-runner/require-resolver.ts', line: 68, endLine: 136 }] },
      ],
      boundaries: [
        { heading: '开启 insecureMode 会同时移除 VM 隔离、原型冻结与 require() 禁写 Proxy 膜', paragraphs: ['在默认 secure 模式下，JsTaskRunner 冻结全局原型、锁死 Buffer.poolSize = 0、给白名单 require() 模块套上递归禁写 Proxy 膜，并在禁用 Error.prepareStackTrace 的 node:vm 上下文中执行。一旦启用 jsRunnerConfig.insecureMode，构造函数会跳过 preventPrototypePollution() 并传入 secureModules: false，直接用 new Function("context", "with(context) { ... }") 在宿主域执行。'], sources: [{ path: 'packages/@n8n/task-runner/src/js-task-runner/js-task-runner.ts', line: 152, endLine: 161 }, { path: 'packages/@n8n/task-runner/src/js-task-runner/js-task-runner.ts', line: 352, endLine: 358 }, { path: 'packages/@n8n/task-runner/src/js-task-runner/js-task-runner.ts', line: 696, endLine: 704 }] },
        { heading: 'Grant Token 为一次性消费，且重复 runner ID 会相互踢掉在线连接', paragraphs: ['TaskBrokerAuthService.tryConsumeGrantToken() 通过 cacheService.take(key) 原子取出并销毁授权令牌，因此 runner 无法凭原令牌重连，非预期断连会直接以退出码 1 终止进程。此外，若多个外部 runner 共用同一 ID，TaskBrokerWsServer 会直接顶替在线连接导致反复互踢，必须为每个实例分配唯一 N8N_RUNNERS_ID。'], sources: [{ path: 'packages/cli/src/task-runners/task-broker/auth/task-broker-auth.service.ts', line: 59, endLine: 69 }, { path: 'packages/cli/src/task-runners/task-broker/task-broker-ws-server.ts', line: 174, endLine: 184 }, { path: 'packages/@n8n/task-runner/src/task-runner.ts', line: 149, endLine: 151 }, { path: 'packages/@n8n/task-runner/src/task-runner.ts', line: 183, endLine: 190 }] },
      ],
      limits: [
        '本文是独立静态源码分析，不代表 n8n GmbH 或 n8n 维护者背书；结论仅限 n8n-io/n8n 固定提交 b43661df0f4748a57b8c3a41fa6b4a649dbccb4d。',
        '6 条证据聚焦 TaskBrokerServer、TaskBrokerAuthService、TaskBrokerWsServer、TaskBroker、TaskRunner 与 JsTaskRunner 硬化；Python Task Runner、Docker/容器启动器策略与队列模式扩缩容不在本轮范围内。',
        '静态源码核对不能证明 V8 node:vm 可抵御未知引擎逃逸漏洞、操作系统容器隔离强度，或运维白名单外部 npm 包本身的安全性。',
        '生产安全仍取决于保持 Task Broker 端口仅限内网访问、关闭 insecureMode、严格收紧模块白名单以及将外部 runner 运行在隔离容器中。',
      ],
      starterPrompt: '只审查 n8n-io/n8n 固定提交 b43661df0f4748a57b8c3a41fa6b4a649dbccb4d。梳理 TaskBrokerServer 升级前鉴权（5 req/s 限流、timingSafeEqual、一次性 cacheService.take 令牌与 boundRunnerId 覆盖）、TaskBrokerWsServer（ping/pong 心跳、重复 runner ID 踢线、80% SHUTDOWN_TASK_BUDGET_RATIO 停机超时封顶）、TaskBroker（最多 3 次刷新与不可达 offer 清理）、TaskRunner 断连 exit(1)，以及 JsTaskRunner（Buffer.poolSize=0、freezeGlobals 与 EventEmitter 6 方法锁定、require() 禁写 Proxy 膜、node:vm Error.prepareStackTrace 锁与 insecureMode new Function 分界）。不要推断 Python Runner 或容器编排细节。',
    },
  },
  {
    slug: 'open-webui-tool-approval-monty-sandbox',
    page: 'cases/open-webui-tool-approval-monty-sandbox',
    artifact: 'cases/open-webui-tool-approval-monty-sandbox.architecture.html',
    input: 'cases/open-webui-tool-approval-monty-sandbox.architecture.json',
    diagramType: 'architecture',
    repository: {
      name: 'open-webui/open-webui',
      url: 'https://github.com/open-webui/open-webui',
      revision: 'f8e9e6cef585b4bb83029d717ac4bef47ddb2a28',
    },
    en: {
      title: 'Open WebUI Architecture Diagram: Tool & Sandbox — Archify',
      description: 'Open WebUI architecture diagram at f8e9e6c: trace SHA-256 tool approval hashes, 5s Decisions review, agent_session JWTs, and AST Monty sandbox.',
      question: 'How does Open WebUI enforce tool approvals, Decisions auto-review, and the Monty tool sandbox—and where do those boundaries stop?',
      shortAnswer: [
        'At pinned commit f8e9e6c, Open WebUI normalizes tool arguments (depth <= 32, bounded literal recovery, 2-failure loop breaker) and binds each approval to a SHA-256 fingerprint of tool identity, schema, arguments, machine_id, and server_url: if the call changes, prior approval is discarded and re-approval is required. Disabling chat.tool_permissions.auto.enable downgrades saved auto preferences to ask (never full), while the Decisions classifier inspects only recent user messages (<= 64 KiB, 5s timeout) and fails closed on any error.',
        'For workspace tools running under the Monty sandbox, load_sandboxed_tool() parses source purely via ast.parse() without executing tool code on the server host, rejects frontmatter requirements and synchronous public methods, dry-runs Tools() inside AsyncMonty on save, and strips __request__ and callables at runtime. The sandbox exposes only one network bridge—http_request()—which enforces validate_url(), connect-time SSRF-safe IP verification, Accept-Encoding: identity (blocking gzip bombs), and rag.file.max_size streaming limits. This is independent static source analysis, not upstream endorsement or a runtime trace.',
      ],
      path: [
        { heading: '1. Argument normalization, __approval__ stripping, and SHA-256 fingerprint gate', paragraphs: ['backend/open_webui/utils/tool_calling.py injects request-local __approval__ schemas only onto plain object tools, parses arguments with a 65,536-char literal recovery cap and nesting depth <= 32, breaks repetition loops after two consecutive failures, and strips __approval__ in prepare_tool_call() while defaulting malformed flags to required=True. In tool_permissions.py, resolve_tool_approval_mode() downgrades saved auto preferences to ask when auto-review is disabled (and rejects auto in channel chats), and requires_tool_approval() computes a SHA-256 fingerprint so any argument or server change pops approved and forces human confirmation.'] },
        { heading: '2. Decisions predicate classifier and transactional approval state machine', paragraphs: ['Under auto mode, tool_permissions.py skips review only for builtin:search_tools; with engine == "decisions", review_with_decisions() serializes only the current and last 4 user messages (explicitly excluding assistant/tool outputs), fails closed above 65,536 bytes or invalid thresholds, enforces a 5s timeout, and fails closed on any exception. In tool_approval.py, resolve_tool_call_output() and complete_tool_call() hold Chats.edit_message_output locks, verify message ownership (and meta.agent typ="agent_session" JWTs for machine agents, returning resume=None), and allow only the transaction finishing the last pending call to append tool_continuation().'] },
        { heading: '3. AST-only Monty sandbox loader and SSRF-safe http_request() egress', paragraphs: ['backend/open_webui/utils/tool_sandbox.py never executes workspace tool source in the server process: load_sandboxed_tool() rejects frontmatter requirements and non-async public methods, builds Valves/UserValves Pydantic models solely from AST literals, strips pydantic imports, rewrites defaults, and dry-runs Tools() inside AsyncMonty at save time. At runtime, call() strips __request__ and callables (bridging only __event_emitter__/__event_call__ over JSON), passes JSON-serialized arguments to AsyncMonty with max_feed_duration_secs, and restricts all network access to http_request() with validate_url(), get_ssrf_safe_session(), identity encoding, and 64 KiB chunked size caps.'] },
      ],
      evidence: [
        { from: 'tool_calling', to: 'permission_gate', kind: 'normalization & loop guard', summary: 'tool_calling.py injects __approval__ only on plain objects, enforces depth <= 32, stops 2 consecutive identical failures, and pops __approval__ fail-closed.', sources: [{ path: 'backend/open_webui/utils/tool_calling.py', line: 23, endLine: 85 }, { path: 'backend/open_webui/utils/tool_calling.py', line: 120, endLine: 163 }, { path: 'backend/open_webui/utils/tool_calling.py', line: 303, endLine: 336 }] },
        { from: 'tool_calling', to: 'auto_review', kind: 'mode & SHA-256 fingerprint', summary: 'resolve_tool_approval_mode() downgrades disabled auto to ask (never full); requires_tool_approval() hashes tool + args + machine/server and invalidates drift.', sources: [{ path: 'backend/open_webui/utils/tool_permissions.py', line: 72, endLine: 105 }, { path: 'backend/open_webui/utils/tool_permissions.py', line: 116, endLine: 141 }] },
        { from: 'permission_gate', to: 'approval_tx', kind: 'Auto & Decisions classifier', summary: 'Missing/non-bool __approval__ defaults True; Decisions reads user messages only (<= 64 KiB, 5s timeout); exceptions fail closed as review_unavailable.', sources: [{ path: 'backend/open_webui/utils/tool_permissions.py', line: 108, endLine: 113 }, { path: 'backend/open_webui/utils/tool_permissions.py', line: 142, endLine: 199 }] },
        { from: 'auto_review', to: 'ast_loader', kind: 'transactional lock & agent JWT', summary: 'complete_tool_call() restarts the model only on the final pending call; resolve_tool_call_output() checks owner and agent_session JWT (returning resume=None).', sources: [{ path: 'backend/open_webui/utils/tool_approval.py', line: 45, endLine: 65 }, { path: 'backend/open_webui/utils/tool_approval.py', line: 82, endLine: 138 }, { path: 'backend/open_webui/utils/tool_approval.py', line: 187, endLine: 203 }] },
        { from: 'approval_tx', to: 'monty_runtime', kind: 'AST-only Monty loader', summary: 'load_sandboxed_tool() parses via ast.parse() with zero host exec, rejects requirements & sync methods, builds literal Valves models, and dry-runs Tools() on save.', sources: [{ path: 'backend/open_webui/utils/tool_sandbox.py', line: 118, endLine: 163 }, { path: 'backend/open_webui/utils/tool_sandbox.py', line: 335, endLine: 375 }, { path: 'backend/open_webui/utils/tool_sandbox.py', line: 407, endLine: 417 }] },
        { from: 'ast_loader', to: 'monty_runtime', kind: 'AsyncMonty & SSRF-safe HTTP', summary: 'call() strips __request__/callables and JSON-serializes inputs into AsyncMonty; http_request() enforces validate_url, connect-IP SSRF check, identity encoding, and MB cap.', sources: [{ path: 'backend/open_webui/utils/tool_sandbox.py', line: 273, endLine: 332 }, { path: 'backend/open_webui/utils/tool_sandbox.py', line: 377, endLine: 402 }] },
      ],
      boundaries: [
        { heading: 'Disabling auto review never falls back to full access, and call drift invalidates approval', paragraphs: ['resolve_tool_approval_mode() explicitly converts a saved "auto" preference into "ask" whenever chat.tool_permissions.auto.enable is turned off, preventing silent privilege escalation to "full". Before execution, requires_tool_approval() hashes name, tool_id, type, spec, arguments, machine_id, and server_url with SHA-256—if any field drifts after approval, approved is removed and the call pauses with reason="call_changed".'], sources: [{ path: 'backend/open_webui/utils/tool_permissions.py', line: 72, endLine: 105 }, { path: 'backend/open_webui/utils/tool_permissions.py', line: 120, endLine: 133 }] },
        { heading: 'Monty sandbox rejects pip requirements and sync methods, and funnels all network through http_request()', paragraphs: ['Unlike unsandboxed host-loaded plugins, load_sandboxed_tool() rejects any frontmatter requirements (HTTP 400) and any synchronous public def methods (HTTP 400), never runs exec() on the server process, and drops __request__ and arbitrary callables. Network access is restricted to the injected http_request() host function, which enforces validate_url(), connect-time SSRF IP checks via get_ssrf_safe_session(), identity encoding against compressed bombs, and rag.file.max_size response byte limits.'], sources: [{ path: 'backend/open_webui/utils/tool_sandbox.py', line: 294, endLine: 355 }, { path: 'backend/open_webui/utils/tool_sandbox.py', line: 377, endLine: 385 }] },
      ],
      limits: [
        'This article is independent static source analysis, not an endorsement by the Open WebUI maintainers. Conclusions are limited to open-webui/open-webui commit f8e9e6cef585b4bb83029d717ac4bef47ddb2a28.',
        'The six evidence rows cover tool_calling.py, tool_permissions.py, tool_approval.py, and tool_sandbox.py; unsandboxed host-exec plugins (plugin.py), MCP client servers, Pyodide/Jupyter code_interpreter.py, and frontend UI dialogs are outside this scope.',
        'Static source review does not prove pydantic_monty Rust interpreter isolation, Decisions model classification accuracy, or external firewall rules around get_ssrf_safe_session().',
        'Actual security depends on enabling chat.tool_permissions.enable, enabling the Monty tool sandbox engine for workspace tools, and configuring WEB_FETCH_FILTER_LIST and rag.file.max_size appropriately.',
      ],
      starterPrompt: 'Audit only open-webui/open-webui commit f8e9e6cef585b4bb83029d717ac4bef47ddb2a28. Trace tool_calling.py (plain-object __approval__ injection, depth <= 32, 2-fail repetition stop, fail-closed __approval__ pop), tool_permissions.py (disabled auto -> ask downgrade, SHA-256 tool_permission_fingerprint, Decisions user-only evidence <= 64 KiB & 5s timeout, fail-closed exceptions), tool_approval.py (Chats.edit_message_output lock, last-call model continuation, agent_session JWT returning resume=None), and tool_sandbox.py (AST-only zero-host-exec loader, rejecting requirements & sync methods, save-time Monty dry-run, __request__ stripping, and http_request() SSRF + identity encoding + MB cap). Do not infer host-exec plugin.py or code_interpreter.py.',
    },
    zh: {
      title: 'Open WebUI 架构图：工具审批与 Monty 沙箱 — Archify',
      description: 'Open WebUI 架构图：对照固定提交 f8e9e6c 永久链接，拆解工具审批 SHA-256 指纹锁、5 秒 Decisions 复核、agent_session JWT 与 AST Monty 沙箱。',
      question: 'Open WebUI 如何协同工具审批、Decisions 自动复核与 Monty 沙箱隔离执行，这些防线又在哪里止步？',
      shortAnswer: [
        '在固定提交 f8e9e6c 中，Open WebUI 先对工具参数做规范化（嵌套深度 <= 32、64 KiB 字面量恢复上限、连续失败 2 次熔断），再把每次审批绑定到工具名、tool_id、schema、参数、machine_id 与 server_url 的 SHA-256 指纹上：参数或目标一旦漂移，已有 approved 标记会被剥离并强制重审。关闭 chat.tool_permissions.auto.enable 时，已保存的 auto 偏好会降级为 ask（绝不会放宽为 full）；而 Decisions 分类器只看近期用户消息（<= 64 KiB、5 秒超时）且异常一律失败关闭。',
        '针对工作区工具的 Monty 沙箱，load_sandboxed_tool() 全程仅用 ast.parse() 解析源码而绝不在宿主机 exec，直接拒绝 frontmatter 的 requirements 依赖与同步公有方法，并在保存时先在 AsyncMonty 里试跑 Tools()。运行时剥离 __request__ 与可调用对象，所有出站网络被收口到唯一桥接函数 http_request()：叠加 validate_url()、建连期 IP 复验防 DNS 重绑定 SSRF、强制 Accept-Encoding: identity（防压缩炸弹）与 rag.file.max_size 分块体积上限。本文为独立静态源码分析，不代表上游背书，也不是运行时 trace。',
      ],
      path: [
        { heading: '1. 参数规范化、__approval__ 剥离与 SHA-256 审批指纹门禁', paragraphs: ['backend/open_webui/utils/tool_calling.py 仅向普通 object 工具注入请求级 __approval__ 字段，解析参数时限制 65,536 字符字面量恢复与 32 层嵌套，连续失败 2 次相同调用直接熔断，并在 prepare_tool_call() 中弹出 __approval__（格式不合法时默认 required=True）。进入 tool_permissions.py 后，resolve_tool_approval_mode() 在关闭自动审批时把已有 auto 降级为 ask（频道会话直接禁用 auto），requires_tool_approval() 校验 SHA-256 指纹，一旦漂移立即清除 approved 并挂起等待人工确认。'] },
        { heading: '2. Decisions 谓词分类器与事务化审批状态机', paragraphs: ['在 auto 模式下，tool_permissions.py 仅对 builtin:search_tools 免审；启用 engine == "decisions" 时，review_with_decisions() 只拼装当前与最近 4 条用户消息（明确排除助手文本与工具输出防提示注入），超过 65,536 字节、阈值非法或 5 秒超时均失败关闭。tool_approval.py 通过 Chats.edit_message_output 持锁更新消息，校验归属者与机器 Agent 的 meta.agent JWT（typ="agent_session"，返回 resume=None 避免重复启动模型循环），且只有完成最后一个待决调用的事务才能追加 tool_continuation() 恢复模型。'] },
        { heading: '3. 纯 AST Monty 沙箱加载器与防 SSRF 的 http_request() 网络桥', paragraphs: ['backend/open_webui/utils/tool_sandbox.py 绝不在服务端进程执行工作区工具代码：load_sandboxed_tool() 拒绝 requirements 声明与非 async def 公有方法，仅从 AST 字面量构建 Valves/UserValves Pydantic 模型，移除 pydantic 导入并改写默认值，且在保存时于 AsyncMonty 中试跑 Tools() 提前暴露错误。调用时剥离 __request__ 与普通回调（仅将 __event_emitter__/__event_call__ 经 JSON 桥接），将参数序列化送入 AsyncMonty 限时执行，唯一网络出口 http_request() 强制执行 validate_url()、get_ssrf_safe_session()、identity 编码校验与 64 KiB 分块大小上限。'] },
      ],
      evidence: [
        { from: 'tool_calling', to: 'permission_gate', kind: '参数规范化与熔断', summary: 'tool_calling.py 仅向纯 object 注入 __approval__，限制嵌套 <= 32，连续失败 2 次熔断，并在剥离 __approval__ 时失败关闭。', sources: [{ path: 'backend/open_webui/utils/tool_calling.py', line: 23, endLine: 85 }, { path: 'backend/open_webui/utils/tool_calling.py', line: 120, endLine: 163 }, { path: 'backend/open_webui/utils/tool_calling.py', line: 303, endLine: 336 }] },
        { from: 'tool_calling', to: 'auto_review', kind: '模式降级与 SHA-256 指纹', summary: '关闭 auto 时降级为 ask（绝不回退 full）；requires_tool_approval() 对工具与参数/目标算 SHA-256 指纹，漂移即清空已批准状态。', sources: [{ path: 'backend/open_webui/utils/tool_permissions.py', line: 72, endLine: 105 }, { path: 'backend/open_webui/utils/tool_permissions.py', line: 116, endLine: 141 }] },
        { from: 'permission_gate', to: 'approval_tx', kind: 'Auto 与 Decisions 分类器', summary: '缺失或非布尔 __approval__ 默认需审；Decisions 仅取用户消息（<= 64 KiB、5 秒超时）；任何异常均失败关闭为 review_unavailable。', sources: [{ path: 'backend/open_webui/utils/tool_permissions.py', line: 108, endLine: 113 }, { path: 'backend/open_webui/utils/tool_permissions.py', line: 142, endLine: 199 }] },
        { from: 'auto_review', to: 'ast_loader', kind: '事务锁与 Agent JWT', summary: 'complete_tool_call() 仅在最后一个待决调用完成时重启模型；resolve_tool_call_output() 校归属者与 agent_session JWT（返回 resume=None）。', sources: [{ path: 'backend/open_webui/utils/tool_approval.py', line: 45, endLine: 65 }, { path: 'backend/open_webui/utils/tool_approval.py', line: 82, endLine: 138 }, { path: 'backend/open_webui/utils/tool_approval.py', line: 187, endLine: 203 }] },
        { from: 'approval_tx', to: 'monty_runtime', kind: '纯 AST Monty 加载器', summary: 'load_sandboxed_tool() 仅走 ast.parse() 零宿主 exec，拒 requirements 与同步公有方法，用字面量建 Valves，保存时先试跑 Tools()。', sources: [{ path: 'backend/open_webui/utils/tool_sandbox.py', line: 118, endLine: 163 }, { path: 'backend/open_webui/utils/tool_sandbox.py', line: 335, endLine: 375 }, { path: 'backend/open_webui/utils/tool_sandbox.py', line: 407, endLine: 417 }] },
        { from: 'ast_loader', to: 'monty_runtime', kind: 'AsyncMonty 与防 SSRF HTTP', summary: 'call() 剥离 __request__/回调并经 JSON 进 AsyncMonty；http_request() 叠校验 URL、建连期 SSRF、identity 编码与 MB 响应上限。', sources: [{ path: 'backend/open_webui/utils/tool_sandbox.py', line: 273, endLine: 332 }, { path: 'backend/open_webui/utils/tool_sandbox.py', line: 377, endLine: 402 }] },
      ],
      boundaries: [
        { heading: '关闭自动审批绝不回退全放行，且参数漂移会使已有批准立即失效', paragraphs: ['resolve_tool_approval_mode() 在关闭 chat.tool_permissions.auto.enable 时，明确把已保存的 "auto" 降级为 "ask" 而不是 "full"，避免静默提权。执行前 requires_tool_approval() 对工具名、tool_id、type、spec、参数、machine_id 与 server_url 计算 SHA-256 指纹，只要任一字段较审批时变化，就会移除 approved 并以 reason="call_changed" 重新暂停等待人工审批。'], sources: [{ path: 'backend/open_webui/utils/tool_permissions.py', line: 72, endLine: 105 }, { path: 'backend/open_webui/utils/tool_permissions.py', line: 120, endLine: 133 }] },
        { heading: 'Monty 沙箱拒绝 pip 依赖与同步方法，全部网络收口至防 SSRF 的 http_request()', paragraphs: ['与宿主机直接加载的插件不同，load_sandboxed_tool() 遇到 frontmatter requirements 或同步公有 def 方法直接报 HTTP 400，不在服务端进程 exec 工具代码，且运行时剥离 __request__ 与任意回调。全部网络访问收口到注入的 http_request()，强制执行 validate_url()、get_ssrf_safe_session() 建连期防 DNS 重绑定 SSRF、Accept-Encoding: identity 防压缩炸弹与 rag.file.max_size 响应字节上限。'], sources: [{ path: 'backend/open_webui/utils/tool_sandbox.py', line: 294, endLine: 355 }, { path: 'backend/open_webui/utils/tool_sandbox.py', line: 377, endLine: 385 }] },
      ],
      limits: [
        '本文是独立静态源码分析，不代表 Open WebUI 维护者背书；结论仅限 open-webui/open-webui 固定提交 f8e9e6cef585b4bb83029d717ac4bef47ddb2a28。',
        '6 条证据聚焦 tool_calling.py、tool_permissions.py、tool_approval.py 与 tool_sandbox.py；宿主机直跑插件（plugin.py）、MCP 客户端服务、Pyodide/Jupyter code_interpreter.py 与前端交互弹窗不在本轮范围内。',
        '静态源码核对不能证明 pydantic_monty Rust 解释器隔离完整性、Decisions 分类模型准确率，或 get_ssrf_safe_session() 之外的外部防火墙配置。',
        '实际安全边界取决于是否开启 chat.tool_permissions.enable、是否为工作区工具启用 Monty 沙箱引擎，以及是否正确配置 WEB_FETCH_FILTER_LIST 与 rag.file.max_size。',
      ],
      starterPrompt: '只审查 open-webui/open-webui 固定提交 f8e9e6cef585b4bb83029d717ac4bef47ddb2a28。梳理 tool_calling.py（仅对普通 object 注入 __approval__、深度 <= 32、连续 2 次失败熔断与失败关闭弹出 __approval__）、tool_permissions.py（关闭 auto 降级为 ask、SHA-256 tool_permission_fingerprint、Decisions 仅取用户消息 <= 64 KiB 与 5 秒超时、异常失败关闭）、tool_approval.py（Chats.edit_message_output 锁、末个调用恢复模型、agent_session JWT 返回 resume=None），以及 tool_sandbox.py（纯 AST 零宿主 exec 加载器、拒绝 requirements 与同步方法、保存时 Monty 试跑、剥离 __request__ 与 http_request() SSRF + identity 编码 + MB 上限）。不要推断宿主机 plugin.py 或 code_interpreter.py。',
    },
  },
  {
    slug: 'gemini-cli-policy-trust-sandbox',
    page: 'cases/gemini-cli-policy-trust-sandbox',
    artifact: 'cases/gemini-cli-policy-trust-sandbox.architecture.html',
    input: 'cases/gemini-cli-policy-trust-sandbox.architecture.json',
    diagramType: 'architecture',
    repository: {
      name: 'google-gemini/gemini-cli',
      url: 'https://github.com/google-gemini/gemini-cli',
      revision: '35ffa2f5c33482848418bda71b8e3585b93d2d6b',
    },
    en: {
      title: 'Gemini CLI Architecture Diagram: Trust & Sandbox — Archify',
      description: 'Gemini CLI architecture diagram at 35ffa2f: trace workspace .env isolation, TOML policy SHA-256 integrity, hook trust, and bwrap/Seatbelt sandboxes.',
      question: 'How does Gemini CLI enforce workspace trust, TOML policy integrity, hook gating, and OS-native sandboxing—and where do those boundaries stop?',
      shortAnswer: [
        'At pinned commit 35ffa2f, Gemini CLI treats workspace .env files as untrusted input even inside trusted repositories: settings.ts unconditionally strips proxy, TLS (NODE_EXTRA_CA_CERTS, NODE_TLS_REJECT_UNAUTHORIZED), and IDE stdio runtime variables from any non-home .env file, while untrusted folders allow only five auth keys sanitized via sanitizeEnvVar(). Workspace policy directories are bounded to priority 0..999 per tier, compiled with a linear-time RE2 regex engine against ReDoS, and hashed with SHA-256 over relativePath + file content by PolicyIntegrityManager.',
        'At tool execution time, PolicyEngine flips nonInteractive defaults from ASK_USER to DENY, downgrades command-prefix rules on shell redirection or command substitution unless explicitly allowed, and forces ASK_USER for out-of-workspace cwd, untrusted git commands, or unresolved shell expansion. Project hooks face two independent gates (TrustedHooksManager keys in ~/.gemini/trusted_hooks.json plus HookRunner untrusted-folder blocking), while Linux bwrap and macOS Seatbelt keep .git read-only even when workspaceWrite is enabled and mask .env / .env.* secret files. This is independent static source analysis, not upstream endorsement or a runtime trace.',
      ],
      path: [
        { heading: '1. Folder trust, .env proxy/TLS isolation, and TOML policy SHA-256 integrity', paragraphs: ['packages/cli/src/config/trustedFolders.ts defaults folderTrust.enabled to true and delegates workspace checks to checkPathTrust(). In packages/cli/src/config/settings.ts, loadEnvironment() restricts untrusted folders to five whitelisted auth variables passed through sanitizeEnvVar(), blocks WORKSPACE_EXCLUDED_RUNTIME_ENV_VARS (HTTP_PROXY, HTTPS_PROXY, ALL_PROXY, NO_PROXY, NODE_EXTRA_CA_CERTS, NODE_TLS_REJECT_UNAUTHORIZED, GEMINI_CLI_IDE_SERVER_STDIO_*) from any non-home .env file, and never overwrites shell-set process.env. packages/core/src/policy/toml-loader.ts constrains rule priority to 0..999 (preventing tier overflow across default/user/admin) and compiles patterns with RE2, while PolicyIntegrityManager hashes sorted relative paths and contents with SHA-256 to detect renames or edits.'] },
        { heading: '2. PolicyEngine shell heuristics, project hook trust, and scheduler persistence', paragraphs: ['packages/core/src/policy/policy-engine.ts sets nonInteractive default decisions to DENY, fails closed when shell wrapper nesting exceeds MAX_POLICY_WRAPPER_DEPTH, and downgrades command-prefix rules containing redirection or command substitution unless allowRedirection or allowCommandSubstitution is explicit. applyShellHeuristics() forces ASK_USER when dir_path escapes the workspace, when git runs in an untrusted workspace, or when unresolved shell expansion prevents vouching for known-safe commands. Project hooks are gated by TrustedHooksManager (name:command keys in trusted_hooks.json) and blocked a second time in HookRunner.executeHook() for untrusted folders. In packages/core/src/scheduler/policy.ts, client-initiated slash commands bypass ASK_USER only when args.additional_permissions is absent, and ProceedAlwaysAndSave persists to workspace scope only in trusted folders.'] },
        { heading: '3. OS-native Linux bwrap and macOS Seatbelt mount & secret-masking boundaries', paragraphs: ['On Linux, packages/core/src/sandbox/linux/bwrapArgsBuilder.ts mounts / read-only (--ro-bind / /), isolates /dev, /proc, and /tmp, keeps .git read-only even when workspaceWrite is true (while allowing .gitignore and .geminiignore edits), hides forbidden directories behind --tmpfs --remount-ro and forbidden files behind /dev/null, bind-masks .env / .env.* up to maxdepth 3, and sorts mounts by path length so parent binds never shadow child protections. On macOS, packages/core/src/sandbox/macos/seatbeltArgsBuilder.ts emits an allowlist Scheme profile where later-winning deny rules lock .git and git worktrees/submodules read-only, block both reads and writes on .env / .env.* via anchored regexes, and omit NETWORK_SEATBELT_PROFILE unless networkAccess is enabled.'] },
      ],
      evidence: [
        { from: 'env_trust', to: 'policy_integrity', kind: 'trust & .env runtime guard', summary: 'trustedFolders.ts defaults folderTrust to true; settings.ts limits untrusted .env to 5 sanitized auth keys and strips proxy/TLS/IDE vars from all non-home .env files.', sources: [{ path: 'packages/cli/src/config/trustedFolders.ts', line: 32, endLine: 57 }, { path: 'packages/cli/src/config/settings.ts', line: 87, endLine: 122 }, { path: 'packages/cli/src/config/settings.ts', line: 812, endLine: 842 }] },
        { from: 'env_trust', to: 'policy_engine', kind: 'RE2 TOML & SHA-256 hash', summary: 'toml-loader.ts locks priority to 0..999 per tier and enforces linear-time RE2 regexes; integrity.ts SHA-256 hashes sorted relativePath + content to catch edits or renames.', sources: [{ path: 'packages/core/src/policy/toml-loader.ts', line: 40, endLine: 92 }, { path: 'packages/core/src/policy/integrity.ts', line: 40, endLine: 108 }] },
        { from: 'policy_integrity', to: 'hook_trust', kind: 'PolicyEngine & shell heuristics', summary: 'policy-engine.ts flips headless defaults to DENY, downgrades redirection/substitution, and forces ASK_USER on out-of-workspace cwd, untrusted git, or shell expansion.', sources: [{ path: 'packages/core/src/policy/policy-engine.ts', line: 332, endLine: 422 }, { path: 'packages/core/src/policy/policy-engine.ts', line: 427, endLine: 552 }] },
        { from: 'policy_engine', to: 'scheduler_gate', kind: 'trusted project hooks gate', summary: 'TrustedHooksManager persists name:command keys per project in ~/.gemini/trusted_hooks.json, and HookRunner blocks ConfigSource.Project hooks in untrusted folders.', sources: [{ path: 'packages/core/src/hooks/trustedHooks.ts', line: 22, endLine: 121 }, { path: 'packages/core/src/hooks/hookRunner.ts', line: 57, endLine: 80 }] },
        { from: 'hook_trust', to: 'os_sandbox', kind: 'scheduler check & persistence', summary: 'scheduler/policy.ts throws on ASK_USER when non-interactive, skips slash-cmd bypass if additional_permissions exists, and scopes ProceedAlways* by mode and trust.', sources: [{ path: 'packages/core/src/scheduler/policy.ts', line: 53, endLine: 108 }, { path: 'packages/core/src/scheduler/policy.ts', line: 130, endLine: 158 }] },
        { from: 'scheduler_gate', to: 'os_sandbox', kind: 'bwrap & Seatbelt isolation', summary: 'bwrap mounts / and .git read-only, masks .env* secrets, and sorts mounts parent-first; Seatbelt denies .git/worktree writes and regex-blocks .env* reads and writes.', sources: [{ path: 'packages/core/src/sandbox/linux/bwrapArgsBuilder.ts', line: 55, endLine: 256 }, { path: 'packages/core/src/sandbox/macos/seatbeltArgsBuilder.ts', line: 85, endLine: 273 }] },
      ],
      boundaries: [
        { heading: 'Workspace .env files cannot inject proxy or TLS overrides even after a folder is trusted', paragraphs: ['In packages/cli/src/config/settings.ts (L87-106, L824-835), loadEnvironment() checks whether the discovered .env path matches ~/.gemini/.env or ~/.env. For every non-home .env file—including inside trusted repositories—WORKSPACE_EXCLUDED_RUNTIME_ENV_VARS unconditionally drops HTTP_PROXY, HTTPS_PROXY, ALL_PROXY, NO_PROXY, NODE_EXTRA_CA_CERTS, NODE_TLS_REJECT_UNAUTHORIZED, and IDE stdio variables so a cloned repository cannot silently intercept credentials or downgrade TLS verification.'], sources: [{ path: 'packages/cli/src/config/settings.ts', line: 87, endLine: 106 }, { path: 'packages/cli/src/config/settings.ts', line: 800, endLine: 841 }] },
        { heading: 'Writable workspace sandboxes still lock .git read-only and mask .env* secrets differently per OS', paragraphs: ['Both bwrapArgsBuilder.ts (L126-246) and seatbeltArgsBuilder.ts (L155-228) treat .git differently from .gitignore/.geminiignore: enabling workspaceWrite allows editing ignore files, but .git (and linked git worktrees/submodules) remains read-only unless explicitly listed in policyWrite, preventing hook/config RCE. For .env and .env.* secrets, Linux bwrap walks up to maxdepth 3 (pruning .git, node_modules, .venv, __pycache__, dist, build) and bind-masks matches, whereas macOS Seatbelt emits anchored regex deny rules blocking both read and write at any depth.'], sources: [{ path: 'packages/core/src/sandbox/linux/bwrapArgsBuilder.ts', line: 126, endLine: 246 }, { path: 'packages/core/src/sandbox/macos/seatbeltArgsBuilder.ts', line: 155, endLine: 228 }] },
      ],
      limits: [
        'This article is independent static source analysis, not an endorsement by Google or the Gemini CLI maintainers. Conclusions are limited to google-gemini/gemini-cli commit 35ffa2f5c33482848418bda71b8e3585b93d2d6b.',
        'The six evidence rows cover trustedFolders.ts, settings.ts, toml-loader.ts, integrity.ts, policy-engine.ts, trustedHooks.ts, hookRunner.ts, scheduler/policy.ts, bwrapArgsBuilder.ts, and seatbeltArgsBuilder.ts; WindowsSandboxManager, Docker/Podman container sandboxes, MCP server transports, and GoogleCredentialProvider OAuth flows are outside this scope.',
        'Static source review does not prove Linux kernel user-namespace/bubblewrap isolation, macOS Seatbelt kernel enforcement, or absence of bypasses in custom user/admin TOML rules.',
        'Actual security depends on keeping folderTrust enabled, avoiding YOLO mode on untrusted repositories, enabling OS sandboxing, and reviewing workspace policy integrity prompts carefully.',
      ],
      starterPrompt: 'Audit only google-gemini/gemini-cli commit 35ffa2f5c33482848418bda71b8e3585b93d2d6b. Trace trustedFolders.ts and settings.ts (5-key untrusted .env whitelist + sanitizeEnvVar, unconditional blocking of proxy/TLS/IDE vars in non-home .env), toml-loader.ts and integrity.ts (0..999 tier priority lock, RE2 linear-time regex, SHA-256 relativePath+content hash), policy-engine.ts (nonInteractive -> DENY, redirection/substitution downgrades, out-of-workspace cwd / untrusted git / unresolved shell expansion heuristics), trustedHooks.ts and hookRunner.ts (trusted_hooks.json + untrusted Project hook block), scheduler/policy.ts (client slash-cmd bypass conditioned on no additional_permissions, mode-scoped ProceedAlways*), and bwrapArgsBuilder.ts / seatbeltArgsBuilder.ts (RO .git under workspaceWrite, .env* masking, parent-first mount sorting). Do not infer WindowsSandboxManager or Docker containers.',
    },
    zh: {
      title: 'Gemini CLI 架构图：工作区信任、策略与 OS 沙箱 — Archify',
      description: 'Gemini CLI 架构图：对照固定提交 35ffa2f 永久链接，拆解工作区 .env 代理与 TLS 隔离、TOML 策略 RE2 与 SHA-256 校验、Hook 门禁及 OS 沙箱边界。',
      question: 'Gemini CLI 如何串联工作区信任、TOML 策略完整性、Hook 门禁与系统级沙箱，这些防线又在哪里止步？',
      shortAnswer: [
        '在固定提交 35ffa2f 中，Gemini CLI 即便在已信任仓库里也对工作区 .env 保持防线：settings.ts 对所有非家目录 .env 无条件屏蔽代理、TLS（NODE_EXTRA_CA_CERTS、NODE_TLS_REJECT_UNAUTHORIZED）与 IDE stdio 运行时变量，未信任目录则只放行 5 个经 sanitizeEnvVar() 清洗的鉴权键。工作区 TOML 策略把每层优先级锁在 0..999 防止跨层越权，使用线性时间 RE2 正则引擎防 ReDoS，并由 PolicyIntegrityManager 对相对路径与文件内容计算 SHA-256 完整性哈希。',
        '进入工具调度后，PolicyEngine 在非交互模式把默认策略从 ASK_USER 翻转为 DENY，遇到 Shell 重定向或命令替换时降级前缀白名单，并对越界工作目录、未信任仓 git 命令和未展开 Shell 变量强制 ASK_USER。项目级 Hook 受 TrustedHooksManager（~/.gemini/trusted_hooks.json）与 HookRunner 二次拦截双重约束；Linux bwrap 与 macOS Seatbelt 在开启工作区可写时依然锁死 .git 只读，并屏蔽 .env / .env.* 密钥文件。本文为独立静态源码分析，不代表上游背书，也不是运行时 trace。',
      ],
      path: [
        { heading: '1. 目录信任、.env 代理/TLS 隔离与 TOML 策略 SHA-256 完整性', paragraphs: ['packages/cli/src/config/trustedFolders.ts 默认开启 folderTrust.enabled 并交由 checkPathTrust() 判定。packages/cli/src/config/settings.ts 的 loadEnvironment() 在未信任目录只允许 5 个白名单鉴权键且经 sanitizeEnvVar() 清洗，对所有非家目录 .env 强制跳过 WORKSPACE_EXCLUDED_RUNTIME_ENV_VARS（HTTP_PROXY、HTTPS_PROXY、ALL_PROXY、NO_PROXY、NODE_EXTRA_CA_CERTS、NODE_TLS_REJECT_UNAUTHORIZED 及 IDE stdio 变量），且永不覆盖宿主机已设置的 process.env。packages/core/src/policy/toml-loader.ts 把优先级限定在 0..999 防止跨 default/user/admin 层级溢出并强制 RE2 语法，PolicyIntegrityManager 则对排序后的 relativePath 与内容计算 SHA-256 检测篡改或重命名。'] },
        { heading: '2. PolicyEngine Shell 启发式、项目 Hook 门禁与调度器持久化', paragraphs: ['packages/core/src/policy/policy-engine.ts 在 nonInteractive 下默认返回 DENY，包装层级超过 MAX_POLICY_WRAPPER_DEPTH 失败关闭，且命令前缀规则遇到重定向或命令替换时除非显式声明 allowRedirection / allowCommandSubstitution 一律降级。applyShellHeuristics() 对工作目录越界、未信任仓库执行 git 及包含未解析 Shell 展开的命令强制保留 ASK_USER。项目 Hook 先由 TrustedHooksManager 按 name:command 校验 trusted_hooks.json，再由 HookRunner.executeHook() 拦截未信任目录的 Project Hook。scheduler/policy.ts 仅在无 additional_permissions 时对客户端斜杠命令免审，且 ProceedAlwaysAndSave 仅在受信任目录写入工作区策略。'] },
        { heading: '3. Linux bwrap 与 macOS Seatbelt 挂载顺序及密钥屏蔽边界', paragraphs: ['在 Linux 上，packages/core/src/sandbox/linux/bwrapArgsBuilder.ts 将根目录以 --ro-bind / / 只读挂载，隔离 /dev、/proc、/tmp，即便 workspaceWrite 为真也保持 .git 只读（仅默认放开 .gitignore/.geminiignore 编辑），用 --tmpfs --remount-ro 与 /dev/null 遮蔽禁止目录和文件，在 maxdepth 3 内查找并 bind 遮蔽 .env / .env.*，最后按目标路径长度排序确保父挂载不会覆盖子保护。在 macOS 上，seatbeltArgsBuilder.ts 生成白名单 Scheme 配置，靠后置胜出规则锁死 .git 与 git worktree/submodule 只读，用锚定正则同时禁止读写 .env / .env.*，且仅在启用 networkAccess 时附加网络规则。'] },
      ],
      evidence: [
        { from: 'env_trust', to: 'policy_integrity', kind: '目录信任与 .env 运行时隔离', summary: 'trustedFolders.ts 默认开启目录信任；settings.ts 对未信任 .env 仅放行 5 个清洗鉴权键，并在所有非家目录 .env 中屏蔽代理/TLS/IDE 变量。', sources: [{ path: 'packages/cli/src/config/trustedFolders.ts', line: 32, endLine: 57 }, { path: 'packages/cli/src/config/settings.ts', line: 87, endLine: 122 }, { path: 'packages/cli/src/config/settings.ts', line: 812, endLine: 842 }] },
        { from: 'env_trust', to: 'policy_engine', kind: 'RE2 TOML 与 SHA-256 哈希', summary: 'toml-loader.ts 将优先级锁在 0..999 防跨层溢出并强制 RE2 线性正则；integrity.ts 对排序路径与正文算 SHA-256 捕捉改动或改名。', sources: [{ path: 'packages/core/src/policy/toml-loader.ts', line: 40, endLine: 92 }, { path: 'packages/core/src/policy/integrity.ts', line: 40, endLine: 108 }] },
        { from: 'policy_integrity', to: 'hook_trust', kind: 'PolicyEngine 与 Shell 启发式', summary: 'policy-engine.ts 在无头模式默认 DENY，对重定向/命令替换降级，并对越界 cwd、未信任 git 与未解析 Shell 展开强制 ASK_USER。', sources: [{ path: 'packages/core/src/policy/policy-engine.ts', line: 332, endLine: 422 }, { path: 'packages/core/src/policy/policy-engine.ts', line: 427, endLine: 552 }] },
        { from: 'policy_engine', to: 'scheduler_gate', kind: '受信任项目 Hook 双重门禁', summary: 'TrustedHooksManager 在 ~/.gemini/trusted_hooks.json 持久化项目级 name:command，HookRunner 再次阻断未信任目录的项目 Hook。', sources: [{ path: 'packages/core/src/hooks/trustedHooks.ts', line: 22, endLine: 121 }, { path: 'packages/core/src/hooks/hookRunner.ts', line: 57, endLine: 80 }] },
        { from: 'hook_trust', to: 'os_sandbox', kind: '调度策略检查与作用域保存', summary: 'scheduler/policy.ts 在非交互遇到 ASK_USER 直接抛错，斜杠命令免审要求无 additional_permissions，永久放行按模式与信任作用域落盘。', sources: [{ path: 'packages/core/src/scheduler/policy.ts', line: 53, endLine: 108 }, { path: 'packages/core/src/scheduler/policy.ts', line: 130, endLine: 158 }] },
        { from: 'scheduler_gate', to: 'os_sandbox', kind: 'bwrap 与 Seatbelt 隔离边界', summary: 'bwrap 将根目录与 .git 只读挂载、遮蔽 .env* 并按父路径优先排序；Seatbelt 禁写 .git/worktree 并用正则同时阻断 .env* 读写。', sources: [{ path: 'packages/core/src/sandbox/linux/bwrapArgsBuilder.ts', line: 55, endLine: 256 }, { path: 'packages/core/src/sandbox/macos/seatbeltArgsBuilder.ts', line: 85, endLine: 273 }] },
      ],
      boundaries: [
        { heading: '即便仓库已被信任，工作区 .env 也绝不能注入代理或 TLS 覆盖变量', paragraphs: ['在 packages/cli/src/config/settings.ts（L87-106、L824-835）中，loadEnvironment() 会比对目标 .env 是否为 ~/.gemini/.env 或 ~/.env。只要不是用户家目录文件——哪怕当前仓库已标记为受信任——WORKSPACE_EXCLUDED_RUNTIME_ENV_VARS 都会无条件丢弃 HTTP_PROXY、HTTPS_PROXY、ALL_PROXY、NO_PROXY、NODE_EXTRA_CA_CERTS、NODE_TLS_REJECT_UNAUTHORIZED 与 IDE stdio 变量，防止克隆仓库静默劫持流量或关闭 TLS 校验。'], sources: [{ path: 'packages/cli/src/config/settings.ts', line: 87, endLine: 106 }, { path: 'packages/cli/src/config/settings.ts', line: 800, endLine: 841 }] },
        { heading: '工作区可写时 .git 依然保持只读，且 Linux 与 macOS 对 .env* 的遮蔽范围存在差异', paragraphs: ['bwrapArgsBuilder.ts（L126-246）与 seatbeltArgsBuilder.ts（L155-228）都把 .git 与 .gitignore/.geminiignore 区分对待：开启 workspaceWrite 允许编辑忽略文件，但 .git 以及关联的 git worktree/submodule 除非显式列入 policyWrite 否则始终只读，防止篡改 git hook 触发 RCE。针对 .env 与 .env.*，Linux bwrap 仅扫描 maxdepth 3（跳过 .git、node_modules、.venv 等目录）做 bind 遮蔽，而 macOS Seatbelt 则通过锚定正则在任意深度同时阻断读取与写入。'], sources: [{ path: 'packages/core/src/sandbox/linux/bwrapArgsBuilder.ts', line: 126, endLine: 246 }, { path: 'packages/core/src/sandbox/macos/seatbeltArgsBuilder.ts', line: 155, endLine: 228 }] },
      ],
      limits: [
        '本文是独立静态源码分析，不代表 Google 或 Gemini CLI 维护者背书；结论仅限 google-gemini/gemini-cli 固定提交 35ffa2f5c33482848418bda71b8e3585b93d2d6b。',
        '6 条证据聚焦 trustedFolders.ts、settings.ts、toml-loader.ts、integrity.ts、policy-engine.ts、trustedHooks.ts、hookRunner.ts、scheduler/policy.ts、bwrapArgsBuilder.ts 与 seatbeltArgsBuilder.ts；WindowsSandboxManager、Docker/Podman 容器沙箱、MCP 传输层与 GoogleCredentialProvider OAuth 流程不在本轮范围内。',
        '静态源码核对不能证明 Linux 内核 user namespace / bubblewrap 隔离强度、macOS Seatbelt 内核执行细节，或用户/管理员自定义 TOML 规则是否存在绕过。',
        '实际安全边界取决于保持 folderTrust 开启、不在未信任仓库使用 YOLO 模式、启用系统沙箱，以及审慎确认工作区策略完整性变更提示。',
      ],
      starterPrompt: '只审查 google-gemini/gemini-cli 固定提交 35ffa2f5c33482848418bda71b8e3585b93d2d6b。梳理 trustedFolders.ts 与 settings.ts（未信任 .env 仅放行 5 个清洗鉴权键、非家目录 .env 无条件屏蔽代理/TLS/IDE 变量）、toml-loader.ts 与 integrity.ts（0..999 层级优先级锁、RE2 线性正则、SHA-256 路径+正文哈希）、policy-engine.ts（nonInteractive 默认 DENY、重定向/命令替换降级、越界 cwd/未信任 git/未展开 Shell 启发式）、trustedHooks.ts 与 hookRunner.ts（trusted_hooks.json 与未信任 Project Hook 拦截）、scheduler/policy.ts（无 additional_permissions 时的斜杠命令免审与模式作用域保存），以及 bwrapArgsBuilder.ts / seatbeltArgsBuilder.ts（workspaceWrite 下 .git 只读、.env* 遮蔽与父路径优先排序）。不要推断 WindowsSandboxManager 或容器沙箱。',
    },
  },
  {
    slug: 'ollama-host-proxy-scheduler-runner',
    page: 'cases/ollama-host-proxy-scheduler-runner',
    artifact: 'cases/ollama-host-proxy-scheduler-runner.architecture.html',
    input: 'cases/ollama-host-proxy-scheduler-runner.architecture.json',
    diagramType: 'architecture',
    repository: {
      name: 'ollama/ollama',
      url: 'https://github.com/ollama/ollama',
      revision: '41f5fe100f885aee7cf57b4b88292525d1e1739a',
    },
    en: {
      title: 'Ollama Architecture Diagram: Proxy & Scheduler — Archify',
      description: 'Ollama architecture diagram at 41f5fe1: trace loopback host checks, zstd-capped :cloud proxy, Ed25519 auth, VRAM scheduler, and llama-server.',
      question: 'How does Ollama enforce Host/CORS guards, :cloud passthrough signing, VRAM scheduling, and llama-server isolation—and where do those boundaries stop?',
      shortAnswer: [
        'At pinned commit 41f5fe1, Ollama defaults OLLAMA_HOST to 127.0.0.1:11434 and guards loopback listeners against DNS rebinding via allowedHostsMiddleware(), but skips that Host check entirely whenever the server binds a non-loopback address such as 0.0.0.0—with no built-in API authentication on local inference routes. Default CORS also permits localhost/127.0.0.1/0.0.0.0 wildcard ports, webview schemes (app://, file://, tauri://, vscode-webview://), and browser extensions.',
        'For :cloud models on OpenAI and Anthropic compatibility routes, cloudPassthroughMiddleware() caps zstd decoding at 8 MiB memory and 20 MiB decompressed body, strips hop-by-hop and Connection-nominated headers, blocks non-loopback cloud URL overrides in release mode, and signs outbound requests with ~/.ollama/id_ed25519 (while registry challenge auth refuses cross-origin realm host redirects). Local inference flows through a bounded pendingReqCh (failing fast with ErrMaxQueue), a serialized VRAM eviction scheduler with a one-shot OOM evictAllAndWait() retry, and per-model llama-server child processes bound strictly to 127.0.0.1. This is independent static source analysis, not upstream endorsement or a runtime trace.',
      ],
      path: [
        { heading: '1. Loopback-only Host check, default CORS surface, and Ed25519 realm verification', paragraphs: ['envconfig/config.go defaults OLLAMA_HOST to http://127.0.0.1:11434 and appends localhost, 127.0.0.1, 0.0.0.0 (wildcard ports), app://*, file://*, tauri://*, vscode-webview://*, and vscode-file://* to AllowedOrigins(). In server/routes.go, GenerateRoutes() enables AllowWildcard and AllowBrowserExtensions, then attaches allowedHostsMiddleware(): it allows loopback/private/local IPs and .localhost/.local/.internal TLDs, but immediately calls c.Next() when the bound listener is non-loopback. For registry pull/push tokens, server/auth.go rejects any challenge whose realm host differs from originalHost before signing method + URL + SHA-256 digest with ~/.ollama/id_ed25519 in auth/auth.go.'] },
        { heading: '2. Multi-protocol Gin router and zstd-bounded :cloud passthrough proxy', paragraphs: ['One Gin listener serves native /api/*, OpenAI-compatible /v1/{chat/completions,completions,embeddings,responses,models,audio/*}, Anthropic /v1/messages, and the Codex desktop proxy. On POST compatibility routes, server/cloud_proxy.go decompresses zstd with 8 MiB decoder memory and a 20 MiB MaxBytesReader limit, routes explicit :cloud models to cloudProxyBaseURL (keeping server-side web_search on the local orchestrator), strips hop-by-hop and Connection-token headers, signs outbound requests, and fails closed in resolveCloudProxyBaseURL() against non-loopback overrides in gin.ReleaseMode or plain HTTP overrides outside loopback.'] },
        { heading: '3. Bounded VRAM scheduler, one-shot OOM eviction, and 127.0.0.1 llama-server runner', paragraphs: ['server/sched.go reuses a loaded runner immediately when !runner.needsReload(), otherwise enqueues into bounded pendingReqCh (size OLLAMA_MAX_QUEUE) and returns ErrMaxQueue immediately when full. processPending() serializes loads, enforces OLLAMA_MAX_LOADED_MODELS (defaulting to defaultModelsPerGPU * max(len(gpus), 1)), expires idle runners via expiredCh/unloadedCh, and permits at most one evictAllAndWait() OOM retry per request. Each GGUF model spawns an isolated upstream llama-server subprocess bound exclusively to --host 127.0.0.1 on an ephemeral port, clamps num_ctx to model trainCtx, caps stream lines at 8 MiB and open-ended num_predict at 10 * numCtx, enforces LoadTimeout stall detection, and redacts sensitive env keys in filteredEnv.LogValue().'] },
      ],
      evidence: [
        { from: 'ingress_guard', to: 'route_dispatch', kind: 'host bind & CORS guard', summary: 'config.go defaults to 127.0.0.1:11434 and broad local/webview origins; allowedHostsMiddleware() checks Host only on loopback listeners and skips non-loopback binds.', sources: [{ path: 'envconfig/config.go', line: 22, endLine: 109 }, { path: 'server/routes.go', line: 2328, endLine: 2391 }] },
        { from: 'ingress_guard', to: 'ed25519_auth', kind: 'Ed25519 challenge signing', summary: 'getAuthorizationToken() appends ts + 16B nonce, rejects realm host != originalHost, and signs with ~/.ollama/id_ed25519 via auth.Sign().', sources: [{ path: 'server/auth.go', line: 28, endLine: 78 }, { path: 'auth/auth.go', line: 19, endLine: 85 }] },
        { from: 'route_dispatch', to: 'cloud_proxy', kind: 'zstd caps & release override lock', summary: 'cloudPassthroughMiddleware() caps zstd at 8 MiB RAM / 20 MiB body, strips hop-by-hop headers, and rejects non-loopback cloud overrides in release mode.', sources: [{ path: 'server/cloud_proxy.go', line: 35, endLine: 137 }, { path: 'server/cloud_proxy.go', line: 438, endLine: 520 }] },
        { from: 'ed25519_auth', to: 'cloud_proxy', kind: 'multi-protocol & web_search split', summary: 'GenerateRoutes() mounts /api/*, OpenAI /v1/*, and Anthropic /v1/messages on one listener; :cloud web_search stays on local orchestration before signing outbound.', sources: [{ path: 'server/routes.go', line: 2393, endLine: 2495 }, { path: 'server/cloud_proxy.go', line: 180, endLine: 230 }] },
        { from: 'route_dispatch', to: 'gpu_scheduler', kind: 'bounded queue & OOM eviction', summary: 'getRunner() fails fast with ErrMaxQueue when full; processPending() serializes model loads, enforces maxRunners, and limits OOM evictAllAndWait() to one retry.', sources: [{ path: 'server/sched.go', line: 121, endLine: 131 }, { path: 'server/sched.go', line: 234, endLine: 425 }] },
        { from: 'gpu_scheduler', to: 'llama_runner', kind: '127.0.0.1 runner & redaction', summary: 'NewLlamaServer() clamps num_ctx to trainCtx, spawns llama-server on 127.0.0.1 with LoadTimeout stall checks, caps stream lines at 8 MiB, and redacts secret env logs.', sources: [{ path: 'llm/server.go', line: 22, endLine: 162 }, { path: 'llm/llama_server.go', line: 124, endLine: 145 }, { path: 'llm/llama_server.go', line: 420, endLine: 432 }, { path: 'llm/llama_server.go', line: 1390, endLine: 1405 }] },
      ],
      boundaries: [
        { heading: 'Binding OLLAMA_HOST to 0.0.0.0 disables allowedHostsMiddleware with no built-in API auth', paragraphs: ['In server/routes.go (L2355-2391), allowedHostsMiddleware() checks !addr.Addr().IsLoopback() and immediately calls c.Next() whenever the listener is not bound to loopback. Combined with AllowBrowserExtensions = true and unauthenticated local inference/model-management routes (/api/generate, /api/chat, /api/pull, /api/delete), exposing Ollama directly on 0.0.0.0 or a public interface relies entirely on an external reverse proxy or firewall for authentication and Host/Origin filtering.'], sources: [{ path: 'envconfig/config.go', line: 22, endLine: 60 }, { path: 'server/routes.go', line: 2355, endLine: 2431 }] },
        { heading: 'Cloud proxy caps zstd bombs and blocks release overrides, but inherits local listener trust', paragraphs: ['server/cloud_proxy.go (L82-92, L438-520) hardens outbound forwarding with an 8 MiB zstd decoder cap, 20 MiB decompressed body cap, hop-by-hop and Connection-token header stripping, and a release-mode ban on non-loopback cloud URL overrides. Because outbound :cloud requests are signed automatically with the host ~/.ollama/id_ed25519 key (L217), anyone who can reach the local Ollama HTTP port can invoke signed :cloud inference unless cloud mode is disabled or network access is restricted.'], sources: [{ path: 'server/cloud_proxy.go', line: 74, endLine: 137 }, { path: 'server/cloud_proxy.go', line: 180, endLine: 225 }, { path: 'server/cloud_proxy.go', line: 470, endLine: 520 }] },
      ],
      limits: [
        'This article is independent static source analysis, not an endorsement by Ollama Inc. or the Ollama maintainers. Conclusions are limited to ollama/ollama commit 41f5fe100f885aee7cf57b4b88292525d1e1739a.',
        'The six evidence rows cover envconfig/config.go, server/routes.go, server/auth.go, auth/auth.go, server/cloud_proxy.go, server/sched.go, llm/server.go, and llm/llama_server.go; MLX runners, GGUF binary parsing safety, Codex desktop proxy internals, and desktop app packaging are outside this scope.',
        'Static source review does not prove upstream llama.cpp memory safety, GPU driver isolation across tenants, or external reverse-proxy TLS/authentication posture.',
        'Actual security depends on keeping OLLAMA_HOST bound to 127.0.0.1 (or placing authenticated TLS reverse proxies in front of network binds), restricting OLLAMA_ORIGINS, and protecting ~/.ollama/id_ed25519.',
      ],
      starterPrompt: 'Audit only ollama/ollama commit 41f5fe100f885aee7cf57b4b88292525d1e1739a. Trace envconfig/config.go and server/routes.go (default 127.0.0.1:11434, AllowedOrigins webview/wildcard defaults, allowedHostsMiddleware skipping non-loopback binds), server/auth.go and auth/auth.go (ts + 16B nonce, realm host == originalHost check, ~/.ollama/id_ed25519 signing), server/cloud_proxy.go (zstd 8 MiB mem / 20 MiB body caps, hop-by-hop & Connection-token stripping, release-mode non-loopback override ban, local web_search split), server/sched.go (ErrMaxQueue, serialized processPending, maxRunners, one-shot OOM evictAllAndWait), and llm/server.go + llm/llama_server.go (127.0.0.1 child bind, trainCtx clamp, 8 MiB stream cap, LoadTimeout, filteredEnv secret redaction). Do not infer MLX runners or desktop app code.',
    },
    zh: {
      title: 'Ollama 架构图：Host 门禁、代理与显存调度 — Archify',
      description: 'Ollama 架构图：对照固定提交 41f5fe1 永久链接，拆解 Host 与 DNS 重绑定门禁、20 MiB 防爆 Cloud 代理、Ed25519 签名、显存调度与 llama-server 边界。',
      question: 'Ollama 如何串联 Host/CORS 门禁、:cloud 代理签名、显存调度与 llama-server 隔离，这些防线又在哪里止步？',
      shortAnswer: [
        '在固定提交 41f5fe1 中，Ollama 默认将 OLLAMA_HOST 绑定到 127.0.0.1:11434，并通过 allowedHostsMiddleware() 拦截发往环回监听器的 DNS 重绑定请求；但只要服务监听在非环回地址（如 0.0.0.0），该 Host 校验会直接跳过，且本地推理与模型管理接口本身不带内置 API 鉴权。同时默认 CORS 会追加 localhost/127.0.0.1/0.0.0.0 通配端口、桌面/WebView 协议（app://、file://、tauri://、vscode-webview://）与浏览器扩展放行。',
        '针对 OpenAI/Anthropic 兼容接口上的 :cloud 模型，cloudPassthroughMiddleware() 将 zstd 解压限制在 8 MiB 内存与 20 MiB 正文上限内，剥离逐跳头与 Connection 指定头，在 release 模式禁止非环回云端基址覆盖，并使用本机 ~/.ollama/id_ed25519 对出站请求签名（镜像仓鉴权亦拒绝跨源 realm 主机重定向）。本地推理经有界队列 pendingReqCh（满载即返 ErrMaxQueue）、串行显存淘汰调度器（OOM 最多触发一次 evictAllAndWait() 重试）进入严格绑定 127.0.0.1 临时端口的 llama-server 子进程。本文为独立静态源码分析，不代表上游背书，也不是运行时 trace。',
      ],
      path: [
        { heading: '1. 仅限环回监听的 Host 门禁、默认 CORS 面与 Ed25519 同源验签', paragraphs: ['envconfig/config.go 将 OLLAMA_HOST 默认为 http://127.0.0.1:11434，并在 AllowedOrigins() 中固定附加 localhost、127.0.0.1、0.0.0.0（含通配端口）以及 app://*、file://*、tauri://*、vscode-webview://*、vscode-file://*。server/routes.go 的 GenerateRoutes() 开启 AllowWildcard 与 AllowBrowserExtensions，随后挂载 allowedHostsMiddleware()：仅当监听地址为环回地址时才校验 Host 是否为本机/内网 IP 或 .localhost/.local/.internal 后缀，非环回绑定直接放行。镜像仓拉推鉴权由 server/auth.go 校验 challenge 的 realm 主机必须等于 originalHost，再以 ~/.ollama/id_ed25519 签名（含时间戳与 16 字节随机 nonce）。'] },
        { heading: '2. 多协议 Gin 路由与 20 MiB 防爆 :cloud 透传代理', paragraphs: ['单个 Gin 监听器同时承载原生 /api/*、OpenAI 兼容 /v1/{chat/completions,completions,embeddings,responses,models,audio/*}、Anthropic /v1/messages 与 Codex 桌面代理。在 POST 兼容路由上，server/cloud_proxy.go 先以 8 MiB 解码内存和 20 MiB MaxBytesReader 解压 zstd，对显式 :cloud 模型改写模型字段并转发至 cloudProxyBaseURL（服务端 web_search 保留在本地编排路径），剥离逐跳头与 Connection 指定头，自动附加本机 Ed25519 签名；resolveCloudProxyBaseURL() 在 gin.ReleaseMode 拒绝非环回基址覆盖，非环回覆盖亦强制 HTTPS。'] },
        { heading: '3. 有界显存调度器、单次 OOM 全量驱逐与 127.0.0.1 llama-server 子进程', paragraphs: ['server/sched.go 在已有 runner 无需重载时直接复用，否则推入容量为 OLLAMA_MAX_QUEUE 的 pendingReqCh，队满立刻返回 ErrMaxQueue。processPending() 串行处理模型加载，执行 OLLAMA_MAX_LOADED_MODELS 上限（默认按 GPU 数量动态计算），通过 expiredCh/unloadedCh 触发即时过期卸载，且遇到加载后 OOM 崩溃时最多执行一次 evictAllAndWait() 清理重试（第二次直接快速失败）。每个 GGUF 模型均拉起独立的 llama-server 子进程并仅监听 --host 127.0.0.1 随机端口，将 num_ctx 夹紧至训练上下文、单行响应限 8 MiB、开放式 num_predict 封顶 10 * numCtx，并由 filteredEnv.LogValue() 对日志中的密钥环境变量自动脱敏。'] },
      ],
      evidence: [
        { from: 'ingress_guard', to: 'route_dispatch', kind: '监听绑定与 Host/CORS 门禁', summary: 'config.go 默认 127.0.0.1:11434 与本地/WebView CORS 白名单；allowedHostsMiddleware() 仅对环回监听器校验 Host，非环回绑定直接跳过。', sources: [{ path: 'envconfig/config.go', line: 22, endLine: 109 }, { path: 'server/routes.go', line: 2328, endLine: 2391 }] },
        { from: 'ingress_guard', to: 'ed25519_auth', kind: 'Ed25519 同源质询签名', summary: 'getAuthorizationToken() 附加时间戳与 16 字节 nonce，拒绝 realm 主机与原主机不一致的重定向，并经 auth.Sign() 用 ~/.ollama/id_ed25519 签名。', sources: [{ path: 'server/auth.go', line: 28, endLine: 78 }, { path: 'auth/auth.go', line: 19, endLine: 85 }] },
        { from: 'route_dispatch', to: 'cloud_proxy', kind: 'zstd 防爆与发布态覆盖锁', summary: 'cloudPassthroughMiddleware() 将 zstd 限制在 8 MiB 内存 / 20 MiB 解压正文，剥离逐跳头，并在 release 模式下禁止非环回云端地址覆盖。', sources: [{ path: 'server/cloud_proxy.go', line: 35, endLine: 137 }, { path: 'server/cloud_proxy.go', line: 438, endLine: 520 }] },
        { from: 'ed25519_auth', to: 'cloud_proxy', kind: '多协议路由与 web_search 分流', summary: 'GenerateRoutes() 在同一端口挂载 /api/*、OpenAI /v1/* 与 Anthropic /v1/messages；:cloud 的 web_search 留在本地编排后再签名出站。', sources: [{ path: 'server/routes.go', line: 2393, endLine: 2495 }, { path: 'server/cloud_proxy.go', line: 180, endLine: 230 }] },
        { from: 'route_dispatch', to: 'gpu_scheduler', kind: '有界队列与单次 OOM 驱逐', summary: 'getRunner() 队列满时即返 ErrMaxQueue；processPending() 串行加载并控制 maxRunners，OOM 崩溃后最多执行一次 evictAllAndWait() 重试。', sources: [{ path: 'server/sched.go', line: 121, endLine: 131 }, { path: 'server/sched.go', line: 234, endLine: 425 }] },
        { from: 'gpu_scheduler', to: 'llama_runner', kind: '127.0.0.1 子进程与日志脱敏', summary: 'NewLlamaServer() 将 num_ctx 夹紧至训练上限，在 127.0.0.1 拉起 llama-server 并做 LoadTimeout 停滞检测，流单行限 8 MiB 且脱敏密钥环境变量。', sources: [{ path: 'llm/server.go', line: 22, endLine: 162 }, { path: 'llm/llama_server.go', line: 124, endLine: 145 }, { path: 'llm/llama_server.go', line: 420, endLine: 432 }, { path: 'llm/llama_server.go', line: 1390, endLine: 1405 }] },
      ],
      boundaries: [
        { heading: '把 OLLAMA_HOST 设为 0.0.0.0 会跳过 allowedHostsMiddleware，且本地接口无内置鉴权', paragraphs: ['在 server/routes.go（L2355-2391）中，allowedHostsMiddleware() 只要检测到监听器不是环回地址（!addr.Addr().IsLoopback()），就会立刻调用 c.Next() 放行。加上默认开启 AllowBrowserExtensions = true，且 /api/generate、/api/chat、/api/pull、/api/delete 等接口均无内置鉴权，一旦直接暴露在 0.0.0.0 或公网网卡，身份校验与 Host/Origin 过滤完全依赖前置反向代理或防火墙。'], sources: [{ path: 'envconfig/config.go', line: 22, endLine: 60 }, { path: 'server/routes.go', line: 2355, endLine: 2431 }] },
        { heading: 'Cloud 代理防住了 zstd 炸弹与发布态地址劫持，但共享本地端口的隐式签名信任', paragraphs: ['server/cloud_proxy.go（L82-92、L438-520）对出站转发做了 8 MiB zstd 解码内存、20 MiB 解压体积上限、逐跳头与 Connection 令牌头剥离以及 release 态禁止非环回基址覆盖等硬化。但由于转发 :cloud 请求时会自动使用宿主机 ~/.ollama/id_ed25519 私钥签名（L217），任何能访问本地 Ollama HTTP 端口的调用方都可借此发起带签名的云端推理，除非关闭云端模式或限制端口访问。'], sources: [{ path: 'server/cloud_proxy.go', line: 74, endLine: 137 }, { path: 'server/cloud_proxy.go', line: 180, endLine: 225 }, { path: 'server/cloud_proxy.go', line: 470, endLine: 520 }] },
      ],
      limits: [
        '本文是独立静态源码分析，不代表 Ollama Inc. 或 Ollama 维护者背书；结论仅限 ollama/ollama 固定提交 41f5fe100f885aee7cf57b4b88292525d1e1739a。',
        '6 条证据聚焦 envconfig/config.go、server/routes.go、server/auth.go、auth/auth.go、server/cloud_proxy.go、server/sched.go、llm/server.go 与 llm/llama_server.go；MLX runner、GGUF 二进制解析安全、Codex 桌面代理内部实现与桌面安装包不在本轮范围内。',
        '静态源码核对不能证明上游 llama.cpp 内存安全、多租户 GPU 驱动隔离强度，或外部反向代理的 TLS/鉴权配置。',
        '实际生产安全取决于保持 OLLAMA_HOST 仅监听 127.0.0.1（或在外层部署带鉴权的 TLS 反向代理）、收紧 OLLAMA_ORIGINS 并妥善保护 ~/.ollama/id_ed25519 私钥权限。',
      ],
      starterPrompt: '只审查 ollama/ollama 固定提交 41f5fe100f885aee7cf57b4b88292525d1e1739a。梳理 envconfig/config.go 与 server/routes.go（默认 127.0.0.1:11434、AllowedOrigins 默认通配与 WebView 协议、allowedHostsMiddleware 对非环回监听器直接跳过）、server/auth.go 与 auth/auth.go（ts + 16B nonce、realm 主机同源校验、~/.ollama/id_ed25519 签名）、server/cloud_proxy.go（zstd 8 MiB 内存 / 20 MiB 正文上限、逐跳头与 Connection 指定头剥离、release 态禁止非环回覆盖、web_search 本地编排）、server/sched.go（ErrMaxQueue、串行 processPending、maxRunners、单次 OOM evictAllAndWait 重试），以及 llm/server.go 与 llm/llama_server.go（127.0.0.1 子进程绑定、trainCtx 夹紧、8 MiB 行上限、LoadTimeout 与 filteredEnv 密钥脱敏）。不要推断 MLX runner 或桌面客户端代码。',
    },
  },
  {
    slug: 'fastapi-dependency-injection',
    page: 'cases/fastapi-dependency-injection',
    artifact: 'cases/fastapi-dependency-injection.architecture.html',
    input: 'cases/fastapi-dependency-injection.architecture.json',
    diagramType: 'architecture',
    repository: {
      name: 'fastapi/fastapi',
      url: 'https://github.com/fastapi/fastapi',
      revision: '48f3584d8bf2326e26b5ccd4fc26156a49e6937b',
    },
    en: {
      title: 'FastAPI Architecture Diagram: Depends & Exit Stacks — Archify',
      description: 'FastAPI architecture diagram at 48f3584: trace Depends() resolution, three AsyncExitStacks, shielded yield teardown, scopes, and request validation.',
      question: 'How does FastAPI resolve nested Depends() trees, schedule yield cleanup across AsyncExitStacks, and validate a single ASGI request?',
      shortAnswer: [
        'At pinned commit 48f3584, FastAPI separates cleanup timing across three distinct AsyncExitStacks in request.scope: fastapi_middleware_astack closes uploaded form bodies outside route dispatch, fastapi_function_astack exits right after endpoint execution before sending the response, and fastapi_inner_astack (request scope) stays open until response(scope, receive, send) finishes so streaming responses keep their dependencies alive.',
        'At route registration, get_dependant() builds a Dependant tree and enforces scope invariants (a request-scoped generator cannot depend on a function-scoped dependency, and lifespan dependencies must be pre-initialized before startup). At request time, solve_dependencies() applies dependency_overrides, caches by (call, scopes, computed_scope), runs sync yield dependencies via contextmanager_in_threadpool(), shields async generator teardown inside a CancelScope on request_stack, and raises FastAPIError when request-stack exception suppression leaves response completion unfinished (response_awaited remains False). This is independent static source analysis, not upstream endorsement or a runtime trace.',
      ],
      path: [
        { heading: '1. Outer middleware stack and nested route exit stacks', paragraphs: ['FastAPI.build_middleware_stack() in fastapi/applications.py mounts AsyncExitStackMiddleware inside user middlewares and ExceptionMiddleware so request.scope["fastapi_middleware_astack"] preserves contextvars and closes multipart form files via body.close. Inside fastapi/routing.py, request_response() nests two more AsyncExitStacks: request_stack (fastapi_inner_astack) encloses both endpoint execution and await response(scope, receive, send), while function_stack (fastapi_function_astack) closes immediately before the response is sent.'] },
        { heading: '2. Strict body ingress and compiled Dependant graph', paragraphs: ['get_request_handler() reads form bodies with _resolve_form_limits() or raw JSON bytes, checking strict_content_type so only application/json or +json media types parse as JSON when strict mode is enabled. Meanwhile, get_dependant() in fastapi/dependencies/utils.py inspects typed signatures once at route setup into a Dependant dataclass (fastapi/dependencies/models.py) and computes _get_cache_key() from (dependant.call, scopes_for_cache, computed_scope).'] },
        { heading: '3. Recursive solver, shielded yield teardown, and dump_json fast path', paragraphs: ['solve_dependencies() walks dependant.dependencies recursively, resolves lifespan cache entries (raising DependencyScopeError if uninitialized), swaps dependency_overrides, caches results per request, and validates path, query, header, cookie, and body fields. Generator dependencies enter _solve_generator(): async managers run under _asynccontextmanager_with_shielded_exit() with a CancelScope attached to request_stack, while sync generators use contextmanager_in_threadpool(). When no custom response_class is set and a response_field exists, get_request_handler() uses Pydantic dump_json directly to skip intermediate dict and json.dumps steps.'] },
      ],
      evidence: [
        { from: 'middleware_stack', to: 'route_exit_stacks', kind: 'outer AsyncExitStack', summary: 'build_middleware_stack() mounts AsyncExitStackMiddleware inside user middlewares to supply fastapi_middleware_astack for form body closing.', sources: [{ path: 'fastapi/applications.py', line: 1059, endLine: 1111 }, { path: 'fastapi/middleware/asyncexitstack.py', line: 8, endLine: 18 }] },
        { from: 'middleware_stack', to: 'route_exit_stacks', kind: 'nested exit stacks', summary: 'request_response() nests fastapi_inner_astack around response sending and fastapi_function_astack around endpoint execution, guarding response_awaited.', sources: [{ path: 'fastapi/routing.py', line: 142, endLine: 181 }] },
        { from: 'body_ingress', to: 'dep_solver', kind: 'strict body parsing', summary: 'get_request_handler() applies form limits with file_stack.push_async_callback(body.close) and enforces application/json or +json when strict_content_type is true.', sources: [{ path: 'fastapi/routing.py', line: 413, endLine: 495 }] },
        { from: 'route_exit_stacks', to: 'dependant_graph', kind: 'compile & scope key', summary: 'Dependant stores params and sub-dependencies; _get_cache_key() combines call, OAuth scopes, and computed scope; get_dependant() blocks request->function yields.', sources: [{ path: 'fastapi/dependencies/models.py', line: 35, endLine: 101 }, { path: 'fastapi/dependencies/utils.py', line: 389, endLine: 478 }] },
        { from: 'dep_solver', to: 'yield_cleanup', kind: 'solve & validate', summary: 'solve_dependencies() checks lifespan cache, applies dependency_overrides, caches by key, enforces concurrency semaphores, and validates request fields.', sources: [{ path: 'fastapi/dependencies/utils.py', line: 742, endLine: 922 }] },
        { from: 'dep_solver', to: 'yield_cleanup', kind: 'shielded yield & dump_json', summary: '_solve_generator() wraps async generators with _asynccontextmanager_with_shielded_exit() and sync generators with contextmanager_in_threadpool(); routing uses dump_json when possible.', sources: [{ path: 'fastapi/dependencies/utils.py', line: 693, endLine: 730 }, { path: 'fastapi/concurrency.py', line: 33, endLine: 68 }, { path: 'fastapi/routing.py', line: 787, endLine: 814 }] },
      ],
      boundaries: [
        { heading: 'Request-stack exception suppression before response completion triggers FastAPIError', paragraphs: ['In fastapi/routing.py (L160-176), response_awaited starts False and is set True right after await response(scope, receive, send) finishes, before exiting request_stack. If a request-scoped yield dependency suppresses an exception and leaves response completion unfinished, FastAPI raises FastAPIError. By contrast, a function-scoped dependency suppressing an endpoint exception before response is assigned raises UnboundLocalError at L166, and outer request-stack suppression of an inner teardown exception occurs after response_awaited is already True.'], sources: [{ path: 'fastapi/routing.py', line: 160, endLine: 176 }] },
        { heading: 'Request-scoped generators cannot depend on function-scoped dependencies', paragraphs: ['get_dependant() enforces lifetime ordering statically (fastapi/dependencies/utils.py L431-444) because fastapi_function_astack exits before the response finishes streaming, whereas fastapi_inner_astack outlives it. Similarly, lifespan dependencies raise DependencyScopeError at request time if the app lifespan was never started.'], sources: [{ path: 'fastapi/dependencies/utils.py', line: 421, endLine: 444 }, { path: 'fastapi/dependencies/utils.py', line: 780, endLine: 794 }] },
      ],
      limits: [
        'This article is independent static source analysis, not an endorsement by the FastAPI maintainers. Conclusions are limited to fastapi/fastapi commit 48f3584d8bf2326e26b5ccd4fc26156a49e6937b.',
        'The six evidence rows trace HTTP request_response() handling across applications.py, middleware/asyncexitstack.py, routing.py, dependencies/models.py, dependencies/utils.py, and concurrency.py; WebSocket routes, OpenAPI schema generation, and Starlette internals outside FastAPI are excluded.',
        'Static source review does not prove threadpool contention characteristics, user dependency side-effect safety, or production ASGI server cancellation timing.',
        'Actual latency and exception behavior depend on user-supplied middleware, dependency_overrides, Pydantic model definitions, and the ASGI server (such as Uvicorn or Hypercorn).',
      ],
      starterPrompt: 'Audit only fastapi/fastapi commit 48f3584d8bf2326e26b5ccd4fc26156a49e6937b. Trace fastapi/applications.py (build_middleware_stack, AsyncExitStackMiddleware), fastapi/middleware/asyncexitstack.py (fastapi_middleware_astack), fastapi/routing.py (request_response nested fastapi_inner_astack/fastapi_function_astack, response_awaited FastAPIError guard, strict_content_type JSON check, use_dump_json fast path), fastapi/dependencies/models.py (Dependant, _get_cache_key), fastapi/dependencies/utils.py (get_dependant scope rules, solve_dependencies lifespan/overrides/caching/validation, _solve_generator CancelScope), and fastapi/concurrency.py (contextmanager_in_threadpool, _asynccontextmanager_with_shielded_exit). Do not infer WebSocket or OpenAPI code.',
    },
    zh: {
      title: 'FastAPI 架构图：Depends 依赖注入与请求生命周期 — Archify',
      description: 'FastAPI 架构图：对照固定提交 48f3584 永久链接，拆解三层 AsyncExitStack、Depends 依赖树缓存、yield 屏蔽取消清理、作用域约束与请求校验链路。',
      question: 'FastAPI 如何解析嵌套 Depends() 依赖树、通过三层 AsyncExitStack 管理 yield 清理并完成单次 ASGI 请求校验？',
      shortAnswer: [
        '在固定提交 48f3584 中，FastAPI 在 request.scope 里拆出三层职责不同的 AsyncExitStack：fastapi_middleware_astack 位于路由外层，负责关闭上传的表单文件；fastapi_function_astack 在端点执行完毕后、发送响应之前提前退出；而请求级的 fastapi_inner_astack 会一直存活到 response(scope, receive, send) 完成，确保流式响应期间依赖资源不会被提前释放。',
        '在路由注册阶段，get_dependant() 构建 Dependant 树并静态校验作用域约束（request 作用域生成器不得依赖 function 作用域依赖，lifespan 依赖必须在启动期预先初始化）。在请求执行阶段，solve_dependencies() 处理 dependency_overrides 与基于 (call, scopes, computed_scope) 的请求内缓存；同步 yield 走 contextmanager_in_threadpool()，异步 yield 在 request_stack 上的 CancelScope 内屏蔽取消完成清理；若 request_stack 内的 yield 吞掉异常导致响应未完成（response_awaited 仍为 False），将触发 FastAPIError。本文为独立静态源码分析，不代表上游背书，也不是运行时 trace。',
      ],
      path: [
        { heading: '1. 外层中间件文件栈与路由内双层退出栈', paragraphs: ['fastapi/applications.py 的 build_middleware_stack() 把 AsyncExitStackMiddleware 放在用户中间件与 ExceptionMiddleware 内层，确保 fastapi_middleware_astack 保留 contextvars 并负责关闭 multipart 表单体。随后 fastapi/routing.py 的 request_response() 嵌套 request_stack（fastapi_inner_astack）与 function_stack（fastapi_function_astack），后者在 await response(scope, receive, send) 之前即退出。'] },
        { heading: '2. 严格请求体门禁与编译期 Dependant 依赖图', paragraphs: ['get_request_handler() 对表单应用 _resolve_form_limits() 并登记 body.close 回调；对非空请求体在 strict_content_type 默认开启时只接受 application/json 或 +json 媒体类型解析 JSON。get_dependant() 在路由构建时解析类型签名并生成 Dependant dataclass（fastapi/dependencies/models.py），_get_cache_key() 则将 (dependant.call, scopes_for_cache, computed_scope) 组合为请求内缓存键。'] },
        { heading: '3. 递归求解、屏蔽取消清理与 Pydantic dump_json 快路径', paragraphs: ['solve_dependencies() 递归遍历 dependant.dependencies，读取 lifespan 缓存（未启动则抛出 DependencyScopeError）、应用 dependency_overrides、执行并发信号量限制并校验 path/query/header/cookie/body。生成器依赖进入 _solve_generator()：异步上下文由 _asynccontextmanager_with_shielded_exit() 在 CancelScope 中执行退出清理，同步生成器交由 contextmanager_in_threadpool() 运行。默认 response_class 且存在 response_field 时，直接调用 Pydantic dump_json 跳过中间 dict 与 json.dumps。'] },
      ],
      evidence: [
        { from: 'middleware_stack', to: 'route_exit_stacks', kind: '外层 AsyncExitStack', summary: 'build_middleware_stack() 在用户中间件内层挂载 AsyncExitStackMiddleware，向 scope 注入 fastapi_middleware_astack 用于关闭表单文件。', sources: [{ path: 'fastapi/applications.py', line: 1059, endLine: 1111 }, { path: 'fastapi/middleware/asyncexitstack.py', line: 8, endLine: 18 }] },
        { from: 'middleware_stack', to: 'route_exit_stacks', kind: '双层路由退出栈', summary: 'request_response() 在响应发送外层嵌套 fastapi_inner_astack，在端点调用外层嵌套 fastapi_function_astack，并以 response_awaited 守卫异常吞没。', sources: [{ path: 'fastapi/routing.py', line: 142, endLine: 181 }] },
        { from: 'body_ingress', to: 'dep_solver', kind: '严格请求体解析', summary: 'get_request_handler() 限制表单体积并注册 body.close，在 strict_content_type 开启时仅对 application/json 或 +json 解码 JSON。', sources: [{ path: 'fastapi/routing.py', line: 413, endLine: 495 }] },
        { from: 'route_exit_stacks', to: 'dependant_graph', kind: '编译树与作用域规则', summary: 'Dependant 保存参数与子依赖；_get_cache_key() 结合函数、OAuth scopes 与作用域；get_dependant() 静态禁止 request->function 依赖。', sources: [{ path: 'fastapi/dependencies/models.py', line: 35, endLine: 101 }, { path: 'fastapi/dependencies/utils.py', line: 389, endLine: 478 }] },
        { from: 'dep_solver', to: 'yield_cleanup', kind: '递归求解与校验', summary: 'solve_dependencies() 校验 lifespan 缓存、应用 dependency_overrides、执行缓存与信号量控制，并完成全部请求参数校验。', sources: [{ path: 'fastapi/dependencies/utils.py', line: 742, endLine: 922 }] },
        { from: 'dep_solver', to: 'yield_cleanup', kind: '屏蔽清理与 dump_json', summary: '_solve_generator() 区分异步屏蔽退出 CancelScope 与同步线程池上下文；默认响应模型走 Pydantic dump_json 快路径。', sources: [{ path: 'fastapi/dependencies/utils.py', line: 693, endLine: 730 }, { path: 'fastapi/concurrency.py', line: 33, endLine: 68 }, { path: 'fastapi/routing.py', line: 787, endLine: 814 }] },
      ],
      boundaries: [
        { heading: 'request_stack 在响应完成前吞掉异常会触发 FastAPIError', paragraphs: ['在 fastapi/routing.py（L160-176）中，response_awaited 初始为 False，在 await response(scope, receive, send) 结束、退出 request_stack 之前置为 True。仅当 request_stack 内的 yield 依赖吞掉异常并导致响应未完成时，FastAPI 才抛出 FastAPIError。相比之下，function_stack 依赖在 response 赋值前吞掉端点异常会在 L166 触发 UnboundLocalError；而外层请求依赖在响应完成后吞掉内层清理异常时，response_awaited 已为 True。'], sources: [{ path: 'fastapi/routing.py', line: 160, endLine: 176 }] },
        { heading: 'request 作用域生成器禁止依赖 function 作用域依赖', paragraphs: ['get_dependant() 在注册期即拒绝此类组合（fastapi/dependencies/utils.py L431-444），因为 fastapi_function_astack 在响应流发送前就已退出，而 fastapi_inner_astack 会维持到流结束；同样，若应用未运行 lifespan，请求期读取 lifespan 依赖会抛出 DependencyScopeError。'], sources: [{ path: 'fastapi/dependencies/utils.py', line: 421, endLine: 444 }, { path: 'fastapi/dependencies/utils.py', line: 780, endLine: 794 }] },
      ],
      limits: [
        '本文是独立静态源码分析，不代表 FastAPI 维护者背书；结论仅限 fastapi/fastapi 固定提交 48f3584d8bf2326e26b5ccd4fc26156a49e6937b。',
        '6 条证据覆盖 applications.py、middleware/asyncexitstack.py、routing.py、dependencies/models.py、dependencies/utils.py 与 concurrency.py 中的 HTTP 请求链路；WebSocket 路由、OpenAPI 生成及 Starlette 内部实现不在本轮范围内。',
        '静态源码核对不能证明生产线程池争用、用户依赖副作用安全性或具体 ASGI 服务器的取消时机。',
        '实际行为还受用户中间件、dependency_overrides、Pydantic 模型定义及 Uvicorn/Hypercorn 等运行环境影响。',
      ],
      starterPrompt: '只审查 fastapi/fastapi 固定提交 48f3584d8bf2326e26b5ccd4fc26156a49e6937b。追踪 fastapi/applications.py（build_middleware_stack、AsyncExitStackMiddleware）、fastapi/middleware/asyncexitstack.py（fastapi_middleware_astack）、fastapi/routing.py（request_response 双层 fastapi_inner_astack/fastapi_function_astack、response_awaited FastAPIError 守卫、strict_content_type JSON 门禁与 use_dump_json 快路径）、fastapi/dependencies/models.py（Dependant、_get_cache_key）、fastapi/dependencies/utils.py（get_dependant 作用域规则、solve_dependencies 缓存与校验、_solve_generator CancelScope）以及 fastapi/concurrency.py（contextmanager_in_threadpool、_asynccontextmanager_with_shielded_exit）。不要推断 WebSocket 或 OpenAPI 逻辑。',
    },
  },
  {
    slug: 'vllm-paged-attention-scheduler',
    page: 'cases/vllm-paged-attention-scheduler',
    artifact: 'cases/vllm-paged-attention-scheduler.architecture.html',
    input: 'cases/vllm-paged-attention-scheduler.architecture.json',
    diagramType: 'architecture',
    repository: {
      name: 'vllm-project/vllm',
      url: 'https://github.com/vllm-project/vllm',
      revision: 'cde8b75cbcdb2f8b434468b9b739845c24c6863a',
    },
    en: {
      title: 'vLLM Architecture Diagram: PagedAttention & Scheduler — Archify',
      description: 'vLLM architecture diagram at cde8b75: trace EngineCore step(), continuous batching, KVCacheManager slot allocation, BlockPool LRU, and preemption.',
      question: 'How does vLLM v1 schedule continuous batches, allocate PagedAttention KV-cache blocks, and handle preemption under memory pressure?',
      shortAnswer: [
        'At pinned commit cde8b75, vLLM v1 drives every decoding step from EngineCore.step(): it calls Scheduler.schedule(throttle_prefills), executes the model asynchronously while preparing grammar bitmasks, drains in-flight aborts, and reconciles sampled tokens in update_from_output(). Running requests are scheduled ahead of waiting requests, and async KV-connector loads must pass a reserved_blocks headroom check so they cannot starve already in-flight prefills.',
        'When KVCacheManager.allocate_slots() returns None under memory pressure, vLLM v1 performs recomputation preemption rather than swapping KV blocks to CPU: _preempt_request() frees GPU blocks, resets num_computed_tokens to 0, marks RequestStatus.PREEMPTED, and prepends the request back to waiting (picking the lowest-priority victim under PRIORITY or running[-1] under FCFS). Inside BlockPool, one unified free_block_queue combines LIFO reuse for uncached blocks with FIFO LRU eviction for prefix-cached blocks. This is independent static source analysis, not upstream endorsement or a runtime trace.',
      ],
      path: [
        { heading: '1. EngineCore step loop and prefill throttling', paragraphs: ['EngineCore.step() in vllm/v1/engine/core.py skips empty schedulers, checks _should_throttle_prefills() to pace prefills every Nth step, invokes model_executor.execute_model(..., non_block=True) overlapped with scheduler.get_grammar_bitmask(), drains _process_aborts_queue(), and calls scheduler.update_from_output().'] },
        { heading: '2. Continuous batching and recomputation preemption', paragraphs: ['Scheduler.schedule() in vllm/v1/core/sched/scheduler.py loops allocate_slots() for running requests first. On None (and absent pending connector frees), it preempts either max(running, key=(priority, arrival_time)) under SchedulingPolicy.PRIORITY (even restoring token and encoder budgets if the victim was already scheduled this step) or running[-1] under FCFS. _preempt_request() frees blocks, sets num_computed_tokens = 0, tracks stale in-flight output tokens for async scheduling, and prepends back to waiting.'] },
        { heading: '3. Prefix-cache hit cap and asymmetric BlockPool reuse', paragraphs: ['KVCacheManager.get_computed_blocks() caps prefix hits at request.get_max_cache_hit_length() (prompt_length - 1 so logits are always recomputed for the final token). BlockPool.free_blocks() splits freed zero-ref blocks in one free_block_queue: uncached blocks are prepended (LIFO for GPU locality, evicted first), while prefix-cached blocks are appended (FIFO LRU, evicted last). get_new_blocks() sorts allocated IDs ascending so P/D KV connectors can coalesce contiguous transfers.'] },
      ],
      evidence: [
        { from: 'engine_core', to: 'batch_scheduler', kind: 'step orchestration', summary: 'EngineCore.step() calls schedule(_should_throttle_prefills()), runs execute_model(non_block=True), drains aborts, and calls update_from_output().', sources: [{ path: 'vllm/v1/engine/core.py', line: 689, endLine: 725 }] },
        { from: 'batch_scheduler', to: 'kv_manager', kind: 'slot allocation loop', summary: 'Scheduler.schedule() allocates KV blocks for running requests first and gates async KV loads with reserved_blocks headroom.', sources: [{ path: 'vllm/v1/core/sched/scheduler.py', line: 809, endLine: 820 }, { path: 'vllm/v1/core/sched/scheduler.py', line: 999, endLine: 1016 }, { path: 'vllm/v1/core/sched/scheduler.py', line: 1649, endLine: 1684 }] },
        { from: 'batch_scheduler', to: 'preemption_gate', kind: 'recomputation preemption', summary: 'Under KV pressure, PRIORITY picks max(priority, arrival_time) and rolls back budgets; FCFS pops running[-1]. _preempt_request() frees blocks and resets num_computed_tokens = 0.', sources: [{ path: 'vllm/v1/core/sched/scheduler.py', line: 1019, endLine: 1093 }, { path: 'vllm/v1/core/sched/scheduler.py', line: 2074, endLine: 2120 }] },
        { from: 'preemption_gate', to: 'output_updater', kind: 'stale token tracking', summary: '_update_after_schedule() advances num_computed_tokens immediately, while _preempt_request() marks stale in-flight tokens for update_from_output() to drain.', sources: [{ path: 'vllm/v1/core/sched/scheduler.py', line: 2107, endLine: 2135 }, { path: 'vllm/v1/core/sched/scheduler.py', line: 2662, endLine: 2675 }] },
        { from: 'kv_manager', to: 'block_pool', kind: 'prefix hit & slots', summary: 'get_computed_blocks() caps full hits via get_max_cache_hit_length() (prompt_length - 1); allocate_slots() manages new, external, and lookahead blocks.', sources: [{ path: 'vllm/v1/core/kv_cache_manager.py', line: 406, endLine: 447 }, { path: 'vllm/v1/core/kv_cache_manager.py', line: 519, endLine: 567 }] },
        { from: 'kv_manager', to: 'block_pool', kind: 'LIFO/FIFO block pool', summary: 'get_new_blocks() evicts stale hashes and sorts IDs ascending; free_blocks() prepends uncached blocks (LIFO) and appends cached blocks (FIFO LRU).', sources: [{ path: 'vllm/v1/core/block_pool.py', line: 704, endLine: 749 }, { path: 'vllm/v1/core/block_pool.py', line: 793, endLine: 875 }] },
      ],
      boundaries: [
        { heading: 'vLLM v1 preemption frees blocks to recompute instead of swapping to CPU', paragraphs: ['Many older vLLM diagrams show CPU swap-space offload on preemption. In v1 scheduler.py (L2074-2120), _preempt_request() directly frees GPU blocks, resets num_computed_tokens = 0, sets RequestStatus.PREEMPTED, and prepends the request to self.waiting for recomputation (unless external KV connectors supply separate caching).'], sources: [{ path: 'vllm/v1/core/sched/scheduler.py', line: 2074, endLine: 2120 }] },
        { heading: 'Full-prompt prefix cache hits still recompute at least one boundary token', paragraphs: ['In kv_cache_manager.py (L436-447), when every prompt token hits prefix cache, max_cache_hit_length is capped to prompt_length - 1 so vLLM can recompute logits for the final token; because allocate_slots() requires block-size alignment, that can trigger recomputing an entire trailing block.'], sources: [{ path: 'vllm/v1/core/kv_cache_manager.py', line: 436, endLine: 447 }] },
      ],
      limits: [
        'This article is independent static source analysis, not an endorsement by the vLLM maintainers. Conclusions are limited to vllm-project/vllm commit cde8b75cbcdb2f8b434468b9b739845c24c6863a.',
        'The six evidence rows cover EngineCore.step(), Scheduler, KVCacheManager, and BlockPool; CUDA attention kernels, Ray/multi-node DP coordination, speculative-decoding proposers, and external KV-connector transport implementations are outside this scope.',
        'Static source review does not prove throughput, TTFT/TPOT latency, or fragmentation ratios on specific GPU models and workloads.',
        'Runtime scheduling behavior depends on SchedulingPolicy, chunked prefill limits, prefix caching flags, block_size, and KV-connector configuration.',
      ],
      starterPrompt: 'Audit only vllm-project/vllm commit cde8b75cbcdb2f8b434468b9b739845c24c6863a. Trace vllm/v1/engine/core.py (step, _should_throttle_prefills, abort drain), vllm/v1/core/sched/scheduler.py (schedule, allocate_slots preemption loop, PRIORITY vs FCFS victim selection, _preempt_request recomputation reset, reserved_blocks for async KV loads, stale in-flight token tracking), vllm/v1/core/kv_cache_manager.py (get_computed_blocks prompt_length - 1 hit cap, allocate_slots), and vllm/v1/core/block_pool.py (get_new_blocks ID sorting, _maybe_evict_cached_block, asymmetric LIFO uncached vs FIFO cached free_blocks). Do not infer CUDA kernels or legacy v0 CPU swapping.',
    },
    zh: {
      title: 'vLLM 架构图：PagedAttention 与连续批处理调度链路 — Archify',
      description: 'vLLM 架构图：对照固定提交 cde8b75 永久链接，拆解 EngineCore 步进循环、连续批处理调度、KV-Cache 分块分配、LIFO/FIFO 复用与重计算抢占机制。',
      question: 'vLLM v1 如何调度连续批处理请求、分配 PagedAttention KV-Cache 块，并在显存压力下执行抢占？',
      shortAnswer: [
        '在固定提交 cde8b75 中，vLLM v1 由 EngineCore.step() 驱动单步推理：调用 Scheduler.schedule(throttle_prefills) 生成调度计划，异步拉起 execute_model() 的同时计算 grammar bitmask，排空 abort 队列，最后由 update_from_output() 对账采样结果。调度器优先保证 running 请求分配块，并对不可抢占的异步 KV-connector 加载施加 reserved_blocks 余量门禁，避免挤占在途 prefill。',
        '当 KVCacheManager.allocate_slots() 返回 None 时，vLLM v1 执行重计算抢占而非旧版的 CPU Swap：_preempt_request() 直接释放 GPU 块、将 num_computed_tokens 归零、标记 RequestStatus.PREEMPTED 并插回 waiting 队首（PRIORITY 策略选择优先级最低者，FCFS 弹出 running[-1]）。BlockPool 在同一条 free_block_queue 中混用两种策略：无哈希块 LIFO 头插优先复用（GPU 局部性），前缀缓存块 FIFO 尾插实现 LRU 淘汰。本文为独立静态源码分析，不代表上游背书，也不是运行时 trace。',
      ],
      path: [
        { heading: '1. EngineCore 步进循环与 prefill 节流', paragraphs: ['vllm/v1/engine/core.py 的 EngineCore.step() 在调度器无请求时直接返回，通过 _should_throttle_prefills() 按步频推迟 prefill，调用 execute_model(non_block=True) 与 get_grammar_bitmask() 重叠执行，并在 update_from_output() 前先排空 _process_aborts_queue()。'] },
        { heading: '2. 连续批处理与重计算抢占回路', paragraphs: ['vllm/v1/core/sched/scheduler.py 的 schedule() 优先为 running 请求循环调用 allocate_slots()。若显存不足且无待释放连接器块，PRIORITY 策略按 (priority, arrival_time) 挑选牺牲者（若牺牲者已在本步调度，会回滚 token 与 encoder 预算），FCFS 则弹出 running[-1]。_preempt_request() 释放块、重置 num_computed_tokens = 0、记录在途过期 token 数量并把请求插回 waiting 队首。'] },
        { heading: '3. 前缀缓存命中封顶与非对称 BlockPool 队列', paragraphs: ['KVCacheManager.get_computed_blocks() 将全命中场景的缓存长度封顶为 prompt_length - 1 以重算末尾 token 的 logits。BlockPool.free_blocks() 把归零引用计数的块分为两路：无哈希块头插（LIFO，先复用先淘汰），有哈希前缀缓存块尾插（FIFO，LRU 后淘汰）。get_new_blocks() 还会按 block_id 升序排序，便于 P/D KV 传输合并连续区间。'] },
      ],
      evidence: [
        { from: 'engine_core', to: 'batch_scheduler', kind: '步进循环编排', summary: 'EngineCore.step() 传入 _should_throttle_prefills() 调 schedule()，异步执行 execute_model()、排空 abort 并调 update_from_output()。', sources: [{ path: 'vllm/v1/engine/core.py', line: 689, endLine: 725 }] },
        { from: 'batch_scheduler', to: 'kv_manager', kind: '槽位分配与余量门禁', summary: 'Scheduler.schedule() 优先为 running 请求分配 KV 块，异步 KV 加载受 reserved_blocks 余量约束。', sources: [{ path: 'vllm/v1/core/sched/scheduler.py', line: 809, endLine: 820 }, { path: 'vllm/v1/core/sched/scheduler.py', line: 999, endLine: 1016 }, { path: 'vllm/v1/core/sched/scheduler.py', line: 1649, endLine: 1684 }] },
        { from: 'batch_scheduler', to: 'preemption_gate', kind: '重计算抢占决策', summary: '显存不足时 PRIORITY 选最低优先级并回滚预算，FCFS 弹 running[-1]；_preempt_request() 释放块并清零 num_computed_tokens。', sources: [{ path: 'vllm/v1/core/sched/scheduler.py', line: 1019, endLine: 1093 }, { path: 'vllm/v1/core/sched/scheduler.py', line: 2074, endLine: 2120 }] },
        { from: 'preemption_gate', to: 'output_updater', kind: '在途过期 token 对账', summary: '_update_after_schedule() 提前推进 num_computed_tokens；抢占时记录 num_stale_output_tokens 由 update_from_output() 排空。', sources: [{ path: 'vllm/v1/core/sched/scheduler.py', line: 2107, endLine: 2135 }, { path: 'vllm/v1/core/sched/scheduler.py', line: 2662, endLine: 2675 }] },
        { from: 'kv_manager', to: 'block_pool', kind: '前缀命中与槽位布局', summary: 'get_computed_blocks() 将全命中封顶在 prompt_length - 1；allocate_slots() 统一规划新块、外部块与 speculative lookahead 块。', sources: [{ path: 'vllm/v1/core/kv_cache_manager.py', line: 406, endLine: 447 }, { path: 'vllm/v1/core/kv_cache_manager.py', line: 519, endLine: 567 }] },
        { from: 'kv_manager', to: 'block_pool', kind: 'LIFO/FIFO 物理块池', summary: 'get_new_blocks() 驱逐旧哈希并升序排序 ID；free_blocks() 对未缓存块头插（LIFO），对缓存块尾插（FIFO LRU）。', sources: [{ path: 'vllm/v1/core/block_pool.py', line: 704, endLine: 749 }, { path: 'vllm/v1/core/block_pool.py', line: 793, endLine: 875 }] },
      ],
      boundaries: [
        { heading: 'vLLM v1 抢占采用释放重计算，而非旧版 CPU Swap', paragraphs: ['不少过时架构图仍将抢占画成 KV 块换出到 CPU 内存。但在 v1 的 scheduler.py（L2074-2120）中，_preempt_request() 直接释放 GPU 块、重置 num_computed_tokens = 0、置为 RequestStatus.PREEMPTED 并插回 self.waiting 等待重算（外部 KV 连接器另论）。'], sources: [{ path: 'vllm/v1/core/sched/scheduler.py', line: 2074, endLine: 2120 }] },
        { heading: '即使提示词全部命中前缀缓存，仍会至少重算末尾边界', paragraphs: ['在 kv_cache_manager.py（L436-447）中，全命中场景会把 max_cache_hit_length 封顶为 prompt_length - 1 以重新计算最后一个 token 的 logits；由于 allocate_slots() 要求块大小对齐，这可能触发整块尾部重算。'], sources: [{ path: 'vllm/v1/core/kv_cache_manager.py', line: 436, endLine: 447 }] },
      ],
      limits: [
        '本文是独立静态源码分析，不代表 vLLM 维护者背书；结论仅限 vllm-project/vllm 固定提交 cde8b75cbcdb2f8b434468b9b739845c24c6863a。',
        '6 条证据聚焦 EngineCore.step()、Scheduler、KVCacheManager 与 BlockPool；CUDA Attention 算子、Ray/多机 DP 协调、投机采样提议器与外部 KV 连接器传输实现不在本轮范围内。',
        '静态源码核对不能证明特定 GPU 型号与负载下的吞吐量、TTFT/TPOT 延迟或碎片率。',
        '实际调度行为取决于 SchedulingPolicy、分块 prefill 上限、前缀缓存开关、block_size 与 KV 连接器配置。',
      ],
      starterPrompt: '只审查 vllm-project/vllm 固定提交 cde8b75cbcdb2f8b434468b9b739845c24c6863a。追踪 vllm/v1/engine/core.py（step、_should_throttle_prefills、abort 排空）、vllm/v1/core/sched/scheduler.py（schedule、allocate_slots 抢占循环、PRIORITY 与 FCFS 选 victim、_preempt_request 重计算归零、异步 KV 加载 reserved_blocks、在途过期 token 跟踪）、vllm/v1/core/kv_cache_manager.py（get_computed_blocks 的 prompt_length - 1 封顶、allocate_slots）以及 vllm/v1/core/block_pool.py（get_new_blocks ID 升序、_maybe_evict_cached_block 与非对称 LIFO/FIFO free_blocks）。不要推断 CUDA 算子或旧版 v0 CPU Swap。',
    },
  },
  {
    slug: 'ragflow-document-chunking-pipeline',
    page: 'cases/ragflow-document-chunking-pipeline',
    artifact: 'cases/ragflow-document-chunking-pipeline.architecture.html',
    input: 'cases/ragflow-document-chunking-pipeline.architecture.json',
    diagramType: 'architecture',
    repository: {
      name: 'infiniflow/ragflow',
      url: 'https://github.com/infiniflow/ragflow',
      revision: '99b71423cfb31fbd251592837c3c4bc8c7ff2cbb',
    },
    en: {
      title: 'RAGFlow Architecture Diagram: Chunking & Hybrid RAG — Archify',
      description: 'RAGFlow architecture diagram at 99b7142: trace Go canvas DSL templates, parser dispatch, chunking, conditional embedding, and ES/Infinity fusion.',
      question: 'How does RAGFlow route uploaded documents through Go pipeline templates, chunking, embedding, and hybrid vector+full-text retrieval?',
      shortAnswer: [
        'At pinned commit 99b7142, RAGFlow’s ingestion and retrieval core is a Go canvas-DSL pipeline under internal/ingestion/ and internal/service/nlp/ — not the legacy Python rag/svr/task_executor.py layout. Fifteen built-in parsing templates (general, qa, manual, table, paper, book, laws, etc.) embed as JSON DSLs via builtinTemplateFS, alias legacy naive to general, and compile through NewPipelineFromDSL().',
        'Documents resolve through DocumentStorageRef (KindObject bucket/path or zero-copy KindLocator FetchLimited), pass through selectParserForRequest() and GeneralChunkerComponent, and enter TokenizerComponent.Invoke(), which skips embedding when both kb_id and memory_id are absent (keeping canvas debug dry-runs side-effect free). On retrieval, buildRetrievalFusionExpr() forwards caller vector_similarity_weight only to EngineInfinity; every other backend uses fixed esFusionWeights = "0.001,1" for initial recall before RerankStandard() applies tkWeight = 1-vw and vtWeight = vw. This is independent static source analysis, not upstream endorsement or a runtime trace.',
      ],
      path: [
        { heading: '1. Embedded Go canvas DSL templates and storage references', paragraphs: ['internal/ingestion/pipeline/builtin_registry.go embeds template/*.json into builtinTemplateFS and separates parsing pipelines (dataset documents) from memory pipelines. pipeline.NewPipelineFromDSL() strips optional {"dsl": ...} envelopes and validates the canvas graph. Document bytes resolve through DocumentStorageRef in document_storage.go, supporting both object storage (KindObject) and zero-copy remote reads (KindLocator via blobs.FetchLimited).'] },
        { heading: '2. Parser method override, strategy chunking, and conditional embedding', paragraphs: ['selectParserForRequest() and dispatchParse() in parser_dispatch.go honor per-family parse_method overrides (such as explicit OCR vs default DeepDOC) and never return partial results on error. GeneralChunkerComponent.Invoke() dispatches PDF, DOCX, Markdown, spreadsheet, and text strategies. TokenizerComponent.Invoke() assigns contiguous chunk_order_int indices, runs full_text tokenization, and invokes embedChunks() only when kb_id or memory_id is set.'] },
        { heading: '3. Eight DocEngine backends and two-stage hybrid fusion', paragraphs: ['internal/engine/engine.go defines one DocEngine SPI across Elasticsearch, OpenSearch, Infinity, OceanBase, SeekDB, SereneDB, OpenGauss, and Vastbase. During RetrievalService.Search(), buildRetrievalFusionExpr() sends real caller weights only to EngineInfinity; all other backends receive fixed esFusionWeights = "0.001,1" so candidate recall behaves as a vector pass (0.001 prevents zero-weight rejection). RerankStandard() and HybridSimilarity() then recompute final hybrid scores with caller tkWeight/vtWeight plus pagerank and tag rank features.'] },
      ],
      evidence: [
        { from: 'template_registry', to: 'parser_chunker', kind: 'DSL template compilation', summary: 'builtin_registry.go embeds 15 parsing templates (separating memory pipelines and aliasing naive->general); NewPipelineFromDSL() validates the canvas.', sources: [{ path: 'internal/ingestion/pipeline/builtin_registry.go', line: 46, endLine: 120 }, { path: 'internal/ingestion/pipeline/pipeline.go', line: 117, endLine: 140 }] },
        { from: 'template_registry', to: 'storage_ref', kind: 'blob & locator access', summary: 'DocumentStorageRef separates KindObject (bucket/path FetchBinary) from zero-copy KindLocator reads via blobs.FetchLimited.', sources: [{ path: 'internal/ingestion/component/document_storage.go', line: 38, endLine: 92 }] },
        { from: 'parser_chunker', to: 'tokenizer_embed', kind: 'parse & strategy chunking', summary: 'dispatchParse() applies parse_method overrides without partial results; GeneralChunkerComponent dispatches PDF, DOCX, Markdown, spreadsheet, and text strategies.', sources: [{ path: 'internal/ingestion/component/parser_dispatch.go', line: 80, endLine: 160 }, { path: 'internal/ingestion/component/chunker/general.go', line: 150, endLine: 212 }] },
        { from: 'storage_ref', to: 'tokenizer_embed', kind: 'conditional tokenization', summary: 'TokenizerComponent.Invoke() sets chunk_order_int, populates *_tks for full_text, and skips embedding when kb_id and memory_id are empty.', sources: [{ path: 'internal/ingestion/component/tokenizer.go', line: 378, endLine: 452 }] },
        { from: 'parser_chunker', to: 'doc_engine', kind: 'DocEngine SPI contract', summary: 'DocEngine abstracts eight backends (Elasticsearch, OpenSearch, Infinity, OceanBase, SeekDB, SereneDB, OpenGauss, Vastbase) with optional metadata pushdown.', sources: [{ path: 'internal/engine/engine.go', line: 32, endLine: 103 }] },
        { from: 'doc_engine', to: 'hybrid_retrieval', kind: 'two-stage hybrid fusion', summary: 'buildRetrievalFusionExpr() forwards caller weights only to EngineInfinity; others use fixed "0.001,1" recall before RerankStandard() applies tkWeight/vtWeight.', sources: [{ path: 'internal/service/nlp/retrieval.go', line: 948, endLine: 986 }, { path: 'internal/service/nlp/reranker.go', line: 215, endLine: 285 }] },
      ],
      boundaries: [
        { heading: 'Non-Infinity backends use fixed fusion weights for first recall', paragraphs: ['In internal/service/nlp/retrieval.go (L964-997, L1125), only EngineInfinity receives the caller’s real term/vector weights in buildInfinityFusionExpr(). Every other backend uses fixed esFusionWeights = "0.001,1" for the fusion pair (0.001 keeps a lexical leg for engines rejecting zero weight), leaving RerankStandard() to apply tkWeight = 1-vw and vtWeight = vw afterward; however, minMatch() still inspects vector_similarity_weight during first recall (switching the text query threshold from 0.3 to 0 at >= 0.8).'], sources: [{ path: 'internal/service/nlp/retrieval.go', line: 948, endLine: 997 }, { path: 'internal/service/nlp/retrieval.go', line: 1125 }] },
        { heading: 'Current RAGFlow ingestion is Go canvas DSL, not legacy Python task_executor.py', paragraphs: ['At commit 99b7142, there is no top-level rag/ directory; parsing templates, chunkers, tokenizers, and retrieval live under internal/ingestion/, internal/engine/, and internal/service/nlp/. Guides referencing rag/svr/task_executor.py describe older releases rather than this pinned snapshot.'], sources: [{ path: 'internal/ingestion/pipeline/builtin_registry.go', line: 64, endLine: 120 }, { path: 'internal/ingestion/pipeline/pipeline.go', line: 117, endLine: 140 }] },
      ],
      limits: [
        'This article is independent static source analysis, not an endorsement by the InfiniFlow or RAGFlow maintainers. Conclusions are limited to infiniflow/ragflow commit 99b71423cfb31fbd251592837c3c4bc8c7ff2cbb.',
        'The six evidence rows cover pipeline DSL loading, DocumentStorageRef, parser dispatch, GeneralChunkerComponent, TokenizerComponent, DocEngine SPI, and hybrid fusion/reranking; OCR/DeepDOC CGo models, external embedding provider APIs, web UI components, and knowledge-compile wiki writers are outside this scope.',
        'Static source review does not prove recall@k accuracy, OCR quality across scanned layouts, or indexing throughput on specific storage backends.',
        'Actual retrieval scoring depends on the chosen DocEngine backend, embedding model dimensions, configured similarity weights, and optional reranker model settings.',
      ],
      starterPrompt: 'Audit only infiniflow/ragflow commit 99b71423cfb31fbd251592837c3c4bc8c7ff2cbb. Trace internal/ingestion/pipeline/builtin_registry.go (15 embedded templates, parsing vs memory, naive->general alias), pipeline.go (NewPipelineFromDSL), internal/ingestion/component/document_storage.go (KindObject vs zero-copy KindLocator), parser_dispatch.go (selectParserForRequest, dispatchParse), chunker/general.go (PDF/DOCX/MD/spreadsheet dispatch), tokenizer.go (conditional embedding skipping debug runs without kb_id/memory_id), internal/engine/engine.go (8 DocEngine backends), internal/service/nlp/retrieval.go (EngineInfinity weights vs fixed esFusionWeights="0.001,1"), and reranker.go (RerankStandard, HybridSimilarity). Do not cite legacy Python rag/svr/task_executor.py paths.',
    },
    zh: {
      title: 'RAGFlow 架构图：文档解析切分与混合检索链路 — Archify',
      description: 'RAGFlow 架构图：对照固定提交 99b7142 永久链接，拆解新版 Go Canvas DSL 模板、解析分派、策略切分、条件向量化与 ES/Infinity 混合检索链路。',
      question: 'RAGFlow 如何把上传文档路由到 Go 流水线模板、分策略切分与向量化，并完成向量+全文混合检索？',
      shortAnswer: [
        '在固定提交 99b7142 中，RAGFlow 的文档摄取与检索核心已迁移为 internal/ingestion/ 与 internal/service/nlp/ 下的 Go Canvas DSL 流水线，而非早期 Python 版的 rag/svr/task_executor.py。内置 15 套解析模板（general、qa、manual、table、paper 等）经 builtinTemplateFS 内嵌为 JSON DSL，保留 naive->general 别名并通过 NewPipelineFromDSL() 编译校验。',
        '文档字节通过 DocumentStorageRef（对象存储 KindObject 或零拷贝 KindLocator FetchLimited）读取，经 selectParserForRequest() 与 GeneralChunkerComponent 切分后进入 TokenizerComponent.Invoke()：当 kb_id 与 memory_id 均为空时自动跳过向量化（让画布调试保持零副作用）。检索阶段，buildRetrievalFusionExpr() 仅向 EngineInfinity 传入调用方真实权重；其他后端统一使用固定 esFusionWeights = "0.001,1" 做首轮召回，再由 RerankStandard() 按 tkWeight = 1-vw 与 vtWeight = vw 重排。本文为独立静态源码分析，不代表上游背书，也不是运行时 trace。',
      ],
      path: [
        { heading: '1. 内嵌 Go Canvas DSL 模板与双模式存储引用', paragraphs: ['internal/ingestion/pipeline/builtin_registry.go 通过 builtinTemplateFS 内嵌 template/*.json，明确区分数据集解析流水线与记忆流水线；pipeline.NewPipelineFromDSL() 剥离外层 {"dsl": ...} 信封并校验画布结构。document_storage.go 中的 DocumentStorageRef 同时支持 KindObject（bucket/path 拉取）与 KindLocator（blobs.FetchLimited 零拷贝直读）。'] },
        { heading: '2. 解析方法覆盖、分格式切分与条件向量化', paragraphs: ['parser_dispatch.go 的 selectParserForRequest() 与 dispatchParse() 优先尊重模板中的 parse_method 覆盖（如显式 OCR 与默认 DeepDOC），且错误路径绝不返回部分结果。GeneralChunkerComponent.Invoke() 按 PDF、DOCX、Markdown、表格与纯文本分派切分策略。TokenizerComponent.Invoke() 写入连续 chunk_order_int、按语言分词 full_text 字段，仅在拥有 kb_id 或 memory_id 时才调用 embedChunks()。'] },
        { heading: '3. 八大 DocEngine 后端与两阶段混合融合', paragraphs: ['internal/engine/engine.go 将 Elasticsearch、OpenSearch、Infinity、OceanBase、SeekDB、SereneDB、OpenGauss 与 Vastbase 抽象在同一 DocEngine SPI 之下。RetrievalService.Search() 中，buildRetrievalFusionExpr() 仅对 EngineInfinity 传递调用方权重；其余后端固定使用 "0.001,1"（保留 0.001 兼容拒绝零权重的引擎）作为向量候选召回窗口，随后在 RerankStandard() 与 HybridSimilarity() 中按 tkWeight/vtWeight 并叠加 pagerank 与标签权重计算最终分数。'] },
      ],
      evidence: [
        { from: 'template_registry', to: 'parser_chunker', kind: 'DSL 模板编译', summary: 'builtin_registry.go 内嵌 15 套解析模板（区分 memory 流水线并映射 naive->general）；NewPipelineFromDSL() 校验画布。', sources: [{ path: 'internal/ingestion/pipeline/builtin_registry.go', line: 46, endLine: 120 }, { path: 'internal/ingestion/pipeline/pipeline.go', line: 117, endLine: 140 }] },
        { from: 'template_registry', to: 'storage_ref', kind: '对象与零拷贝读取', summary: 'DocumentStorageRef 区分对象存储 KindObject（FetchBinary）与零拷贝 KindLocator（blobs.FetchLimited）。', sources: [{ path: 'internal/ingestion/component/document_storage.go', line: 38, endLine: 92 }] },
        { from: 'parser_chunker', to: 'tokenizer_embed', kind: '解析覆盖与策略切分', summary: 'dispatchParse() 支持 parse_method 覆盖且不返回残缺结果；GeneralChunkerComponent 按 PDF/DOCX/MD/表格/文本分派切分。', sources: [{ path: 'internal/ingestion/component/parser_dispatch.go', line: 80, endLine: 160 }, { path: 'internal/ingestion/component/chunker/general.go', line: 150, endLine: 212 }] },
        { from: 'storage_ref', to: 'tokenizer_embed', kind: '分词与条件向量化', summary: 'TokenizerComponent.Invoke() 写入 chunk_order_int、生成 full_text *_tks，且在 kb_id 与 memory_id 均为空时跳过向量化。', sources: [{ path: 'internal/ingestion/component/tokenizer.go', line: 378, endLine: 452 }] },
        { from: 'parser_chunker', to: 'doc_engine', kind: 'DocEngine SPI 契约', summary: 'DocEngine 统一封装 ES、OpenSearch、Infinity、OceanBase、SeekDB、SereneDB、OpenGauss 与 Vastbase 八种存储引擎。', sources: [{ path: 'internal/engine/engine.go', line: 32, endLine: 103 }] },
        { from: 'doc_engine', to: 'hybrid_retrieval', kind: '两阶段混合融合', summary: 'buildRetrievalFusionExpr() 仅对 Infinity 传入真实权重，其余后端固定用 "0.001,1" 首轮召回，再经 RerankStandard() 应用 tkWeight/vtWeight。', sources: [{ path: 'internal/service/nlp/retrieval.go', line: 948, endLine: 986 }, { path: 'internal/service/nlp/reranker.go', line: 215, endLine: 285 }] },
      ],
      boundaries: [
        { heading: '非 Infinity 后端在首轮召回时使用固定融合权重', paragraphs: ['在 internal/service/nlp/retrieval.go（L964-997、L1125）中，只有 EngineInfinity 会把调用方真实权重传入 buildInfinityFusionExpr()。其余后端固定使用 esFusionWeights = "0.001,1" 作为融合权重（保留 0.001 避免部分引擎拒绝零权重），再交由 RerankStandard() 应用 tkWeight = 1-vw 与 vtWeight = vw；但 minMatch() 在首轮召回仍会检查 vector_similarity_weight（>= 0.8 时将文本查询阈值从 0.3 降为 0）。'], sources: [{ path: 'internal/service/nlp/retrieval.go', line: 948, endLine: 997 }, { path: 'internal/service/nlp/retrieval.go', line: 1125 }] },
        { heading: '当前 RAGFlow 核心为 Go Canvas DSL，已不存在顶层 rag/ Python 目录', paragraphs: ['在固定提交 99b7142 中，顶层已无 rag/ 目录；模板、切分器、分词器与混合检索均位于 internal/ingestion/、internal/engine/ 与 internal/service/nlp/。若文档仍引用 rag/svr/task_executor.py，描述的是更早期的版本而非本快照。'], sources: [{ path: 'internal/ingestion/pipeline/builtin_registry.go', line: 64, endLine: 120 }, { path: 'internal/ingestion/pipeline/pipeline.go', line: 117, endLine: 140 }] },
      ],
      limits: [
        '本文是独立静态源码分析，不代表 InfiniFlow 或 RAGFlow 维护者背书；结论仅限 infiniflow/ragflow 固定提交 99b71423cfb31fbd251592837c3c4bc8c7ff2cbb。',
        '6 条证据聚焦流水线 DSL 加载、DocumentStorageRef、解析分派、GeneralChunkerComponent、TokenizerComponent、DocEngine SPI 与混合融合/重排；OCR/DeepDOC CGo 模型、外部向量 API、前端 UI 与知识编译 Wiki 写入器不在本轮范围内。',
        '静态源码核对不能证明 recall@k 召回质量、扫描版面 OCR 准确率或具体引擎写入吞吐。',
        '实际检索打分取决于所选 DocEngine 后端、向量维度、相似度权重配置与可选重排模型参数。',
      ],
      starterPrompt: '只审查 infiniflow/ragflow 固定提交 99b71423cfb31fbd251592837c3c4bc8c7ff2cbb。追踪 internal/ingestion/pipeline/builtin_registry.go（15 套内嵌模板、parsing 与 memory 区分、naive->general 别名）、pipeline.go（NewPipelineFromDSL）、internal/ingestion/component/document_storage.go（KindObject 与零拷贝 KindLocator）、parser_dispatch.go（selectParserForRequest、dispatchParse）、chunker/general.go（PDF/DOCX/MD/表格策略分派）、tokenizer.go（调试态无 kb_id/memory_id 跳过向量化）、internal/engine/engine.go（8 种 DocEngine 后端）、internal/service/nlp/retrieval.go（Infinity 权重与非 Infinity 固定 "0.001,1"）及 reranker.go（RerankStandard、HybridSimilarity）。不要引用旧版 Python rag/svr/task_executor.py 路径。',
    },
  },
  {
    "slug": "nextjs-app-router-rsc-cache",
    "page": "cases/nextjs-app-router-rsc-cache",
    "artifact": "cases/nextjs-app-router-rsc-cache.architecture.html",
    "input": "cases/nextjs-app-router-rsc-cache.architecture.json",
    "diagramType": "architecture",
    "repository": {
      "name": "vercel/next.js",
      "url": "https://github.com/vercel/next.js",
      "revision": "55373feb878d74901a7a7d3b9d8139c4c169dfe7"
    },
    "en": {
      "title": "Next.js App Router: RSC Flight & Cache Map — Archify",
      "description": "Next.js App Router architecture diagram at 55373fe: trace handleRequest, RSC Flight streaming, ResponseCache batchers, tiered use-cache, and revalidateTag.",
      "question": "How does Next.js App Router route requests through RSC Flight streaming, ResponseCache batchers, and multi-layer tag-invalidated caching?",
      "shortAnswer": [
        "At pinned commit 55373fe, incoming requests enter BaseServer.handleRequest() (recording next.rsc spans around handleRequestImpl()), while Server Action POSTs route into handleAction() in action-handler.ts (stripping ACTION_HEADER from forwarded headers). Standard App Router rendering flows into renderToHTMLOrFlightImpl(), which streams Flight payloads through ComponentMod.renderToReadableStream().",
        "Caching splits across three coordinated layers: ResponseCache maintains separate getBatcher and revalidateBatcher instances (keying on-demand revalidation with -1 vs -0 so normal reads never block), createTieredCacheHandler() (constructed only in development when process.env.__NEXT_DEV_SERVER is set) serializes background backing-to-front reconciliations per key and tees single-use streams on write, and IncrementalCache.revalidateTag() notifies Symbol.for(\"next.staticRouteInvalidator\") across bundle boundaries. This is independent static source analysis, not upstream endorsement or a runtime trace."
      ],
      "path": [
        {
          "heading": "1. Server ingress, RSC span tracking, and Server Action isolation",
          "paragraphs": [
            "packages/next/src/server/base-server.ts routes HTTP requests from handleRequest() into handleRequestImpl(), tagging OpenTelemetry spans with next.rsc in a finally block. Server Actions enter handleAction() in packages/next/src/server/app-render/action-handler.ts, which deletes ACTION_HEADER from forwarded headers before inspecting content-type and serverModuleMap."
          ]
        },
        {
          "heading": "2. App Render Flight streaming and non-blocking ResponseCache",
          "paragraphs": [
            "renderToHTMLOrFlightImpl() in app-render.tsx calls ComponentMod.renderToReadableStream() to produce RSC Flight streams. ResponseCache in response-cache/index.ts wraps pending renders in two distinct batchers: getBatcher (with cacheKeyFn appending -1 for on-demand revalidation and -0 for normal traffic) and revalidateBatcher so concurrent background refreshes share work without stalling normal requests."
          ]
        },
        {
          "heading": "3. Tiered use-cache reconciliation and cross-bundle tag invalidation",
          "paragraphs": [
            "In development (packages/next/src/server/use-cache/handlers.ts:347 gates construction on process.env.__NEXT_DEV_SERVER), createTieredCacheHandler() in use-cache/tiered-cache-handler.ts keeps an inFlightSyncs map that chains follow-up background backing-to-front syncs per cacheKey rather than issuing parallel backing reads, and calls cloneCacheEntry() to tee single-use value streams before writing through to both tiers. IncrementalCache checks resumeDataCache ahead of normal fetch cache lookups, while DefaultCacheHandler backs memory with an LRUCache weighted by entry bytes plus key length. revalidateTag() invokes globalThis[Symbol.for(\"next.staticRouteInvalidator\")] to invalidate compiled static fast paths across module bundles."
          ]
        }
      ],
      "evidence": [
        {
          "from": "base_server",
          "to": "rsc_renderer",
          "kind": "request dispatch",
          "summary": "BaseServer.handleRequest() delegates to handleRequestImpl(), annotates next.rsc spans, and dispatches into renderToResponseWithComponentsImpl().",
          "sources": [
            {
              "path": "packages/next/src/server/base-server.ts",
              "line": 893
            },
            {
              "path": "packages/next/src/server/base-server.ts",
              "line": 966,
              "endLine": 974
            },
            {
              "path": "packages/next/src/server/base-server.ts",
              "line": 2487
            }
          ]
        },
        {
          "from": "base_server",
          "to": "action_handler",
          "kind": "action mutation gate",
          "summary": "handleAction() handles Server Actions, inspects content-type and serverModuleMap, and strips ACTION_HEADER from forwarded headers.",
          "sources": [
            {
              "path": "packages/next/src/server/app-render/action-handler.ts",
              "line": 512
            },
            {
              "path": "packages/next/src/server/app-render/action-handler.ts",
              "line": 685
            },
            {
              "path": "packages/next/src/server/app-render/action-handler.ts",
              "line": 708
            }
          ]
        },
        {
          "from": "rsc_renderer",
          "to": "tiered_cache",
          "kind": "RSC Flight stream",
          "summary": "renderToHTMLOrFlightImpl() coordinates App Router rendering and invokes ComponentMod.renderToReadableStream() for Flight streaming.",
          "sources": [
            {
              "path": "packages/next/src/server/app-render/app-render.tsx",
              "line": 1907
            },
            {
              "path": "packages/next/src/server/app-render/app-render.tsx",
              "line": 3153
            },
            {
              "path": "packages/next/src/server/app-render/app-render.tsx",
              "line": 9912
            }
          ]
        },
        {
          "from": "action_handler",
          "to": "response_cache",
          "kind": "batcher isolation",
          "summary": "ResponseCache appends -1/-0 to isolate on-demand revalidation from normal reads and maintains a separate revalidateBatcher.",
          "sources": [
            {
              "path": "packages/next/src/server/response-cache/index.ts",
              "line": 118
            },
            {
              "path": "packages/next/src/server/response-cache/index.ts",
              "line": 129,
              "endLine": 130
            },
            {
              "path": "packages/next/src/server/response-cache/index.ts",
              "line": 137
            }
          ]
        },
        {
          "from": "tiered_cache",
          "to": "incremental_cache",
          "kind": "tiered stream sync",
          "summary": "createTieredCacheHandler() chains per-key background reconciliations via inFlightSyncs and tees single-use streams on set().",
          "sources": [
            {
              "path": "packages/next/src/server/use-cache/tiered-cache-handler.ts",
              "line": 29
            },
            {
              "path": "packages/next/src/server/use-cache/tiered-cache-handler.ts",
              "line": 45,
              "endLine": 51
            },
            {
              "path": "packages/next/src/server/use-cache/tiered-cache-handler.ts",
              "line": 122
            }
          ]
        },
        {
          "from": "response_cache",
          "to": "incremental_cache",
          "kind": "tag invalidation",
          "summary": "IncrementalCache.revalidateTag() calls Symbol.for(\"next.staticRouteInvalidator\"), prioritizes resumeDataCache for fetch, and DefaultCacheHandler sizes LRUCache by entry + key length.",
          "sources": [
            {
              "path": "packages/next/src/server/lib/incremental-cache/index.ts",
              "line": 377,
              "endLine": 391
            },
            {
              "path": "packages/next/src/server/lib/incremental-cache/index.ts",
              "line": 552,
              "endLine": 560
            },
            {
              "path": "packages/next/src/server/lib/cache-handlers/default.ts",
              "line": 64,
              "endLine": 67
            }
          ]
        }
      ],
      "boundaries": [
        {
          "heading": "On-demand revalidation does not share a batcher key with normal requests",
          "paragraphs": [
            "ResponseCache.getBatcher appends -1 for isOnDemandRevalidate and -0 for normal requests in cacheKeyFn (response-cache/index.ts:129-130). Treating both as a single coalesced key misses that Next.js explicitly lets an on-demand revalidation run concurrently without blocking normal traffic."
          ],
          "sources": [
            {
              "path": "packages/next/src/server/response-cache/index.ts",
              "line": 129,
              "endLine": 137
            }
          ]
        },
        {
          "heading": "Tiered cache (dev-only) hits still trigger serialized backing-to-front reconciliation",
          "paragraphs": [
            "At commit 55373fe, createTieredCacheHandler() is wired only in development when process.env.__NEXT_DEV_SERVER is set (use-cache/handlers.ts:347-354). Inside it, even a front-tier hit schedules reconcileFrontFromBacking() via inFlightSyncs, reading backing.get() and updating front.set() serially per key instead of firing parallel backing reads or skipping re-checks altogether. On writes, single-use value streams are teed with cloneCacheEntry() so front and backing tiers each receive their own stream."
          ],
          "sources": [
            {
              "path": "packages/next/src/server/use-cache/tiered-cache-handler.ts",
              "line": 45,
              "endLine": 51
            },
            {
              "path": "packages/next/src/server/use-cache/tiered-cache-handler.ts",
              "line": 75,
              "endLine": 94
            },
            {
              "path": "packages/next/src/server/use-cache/tiered-cache-handler.ts",
              "line": 122
            }
          ]
        }
      ],
      "limits": [
        "This article is independent static source analysis, not an endorsement by Vercel or the Next.js maintainers. Conclusions are limited to vercel/next.js commit 55373feb878d74901a7a7d3b9d8139c4c169dfe7.",
        "The six evidence rows cover BaseServer ingress, Server Action header hygiene, renderToHTMLOrFlightImpl, ResponseCache dual batchers, tiered use-cache handlers, and IncrementalCache/DefaultCacheHandler; client router navigation, Turbopack compilation, Edge middleware runtime, and external CDN adapters are outside this scope.",
        "Static source review does not prove production cache hit rates, TTFB latency, or serverless cold-start behavior.",
        "Actual caching behavior depends on deployment mode (minimal vs self-hosted), custom cacheHandler configuration, PPR settings, and explicit cache-life / revalidateTag profiles."
      ],
      "starterPrompt": "Audit only vercel/next.js commit 55373feb878d74901a7a7d3b9d8139c4c169dfe7. Trace packages/next/src/server/base-server.ts (handleRequest, handleRequestImpl, renderToResponseWithComponentsImpl), app-render/action-handler.ts (handleAction, ACTION_HEADER stripping), app-render/app-render.tsx (renderToHTMLOrFlightImpl, renderToReadableStream), response-cache/index.ts (getBatcher -1/-0 key separation, revalidateBatcher), use-cache/tiered-cache-handler.ts (inFlightSyncs serialization, cloneCacheEntry stream tee), incremental-cache/index.ts (Symbol.for(\"next.staticRouteInvalidator\"), resumeDataCache), and lib/cache-handlers/default.ts (LRUCache). Do not infer external CDN internals."
    },
    "zh": {
      "title": "Next.js App Router 架构图：RSC 流与多层缓存 — Archify",
      "description": "Next.js App Router 架构图：对照固定提交 55373fe 永久链接，拆解 handleRequest、RSC Flight 流式渲染、ResponseCache 双批处理、分层 use-cache 与标签失效链路。",
      "question": "Next.js App Router 如何把请求一路推进 RSC Flight 流式渲染、ResponseCache 去重与多层标签缓存？",
      "shortAnswer": [
        "在固定提交 55373fe 中，入站请求从 BaseServer.handleRequest() 进入 handleRequestImpl()（并在 finally 块记录 next.rsc span）；Server Action POST 则进入 action-handler.ts 的 handleAction()，先从转发请求头中移除 ACTION_HEADER。常规 App Router 页面进入 renderToHTMLOrFlightImpl()，调用 ComponentMod.renderToReadableStream() 流式输出 RSC Flight 载荷。",
        "缓存由三层协作完成：ResponseCache 拆出 getBatcher 与 revalidateBatcher（按需重验证通过 -1 与 -0 后缀隔离，不阻塞普通请求）；createTieredCacheHandler()（在固定提交 55373fe 仅当 process.env.__NEXT_DEV_SERVER 置位时在开发模式启用）按 key 串行化从后端到前层的后台对账，并在双写时对单次流做 tee 分叉；IncrementalCache.revalidateTag() 通过 Symbol.for(\"next.staticRouteInvalidator\") 跨 bundle 通知静态快路径失效。本文为独立静态源码分析，不代表上游背书，也不是运行时 trace。"
      ],
      "path": [
        {
          "heading": "1. 服务端入口、RSC span 与 Server Action 请求头隔离",
          "paragraphs": [
            "packages/next/src/server/base-server.ts 将 HTTP 请求从 handleRequest() 委托给 handleRequestImpl()，结束时写入 next.rsc span 属性。Server Action 进入 action-handler.ts 的 handleAction()，转发前会删除 ACTION_HEADER，再检查 content-type 与 serverModuleMap。"
          ]
        },
        {
          "heading": "2. App Render Flight 流与不阻塞普通读的 ResponseCache",
          "paragraphs": [
            "app-render.tsx 的 renderToHTMLOrFlightImpl() 通过 ComponentMod.renderToReadableStream() 输出 Flight 流。response-cache/index.ts 中的 ResponseCache 用两个独立 Batcher 合并并发渲染：getBatcher 在 cacheKeyFn 中追加 -1（按需重验证）或 -0（普通请求），revalidateBatcher 独立承接后台刷新。"
          ]
        },
        {
          "heading": "3. 分层 use-cache 串行对账与跨 bundle 标签失效",
          "paragraphs": [
            "仅在开发模式下（use-cache/handlers.ts:347 通过 process.env.__NEXT_DEV_SERVER 门控构建），use-cache/tiered-cache-handler.ts 的 createTieredCacheHandler() 维护 inFlightSyncs，将同一 cacheKey 从后端到前层的后台同步串联执行而非并发打穿后端，并在 set() 时通过 cloneCacheEntry() 对单次流做 tee 以双写前后端两层。IncrementalCache 对 fetch 优先检查 resumeDataCache；DefaultCacheHandler 使用按条目字节与 key 长度计权的 LRUCache；revalidateTag() 则通过 globalThis 上的 Symbol.for(\"next.staticRouteInvalidator\") 失效已编译静态快路径。"
          ]
        }
      ],
      "evidence": [
        {
          "from": "base_server",
          "to": "rsc_renderer",
          "kind": "请求分派",
          "summary": "BaseServer.handleRequest() 委托给 handleRequestImpl()，记录 next.rsc span 并进入 renderToResponseWithComponentsImpl()。",
          "sources": [
            {
              "path": "packages/next/src/server/base-server.ts",
              "line": 893
            },
            {
              "path": "packages/next/src/server/base-server.ts",
              "line": 966,
              "endLine": 974
            },
            {
              "path": "packages/next/src/server/base-server.ts",
              "line": 2487
            }
          ]
        },
        {
          "from": "base_server",
          "to": "action_handler",
          "kind": "Action 隔离入口",
          "summary": "handleAction() 处理 Server Actions、校验 content-type 与 serverModuleMap，并从转发头移除 ACTION_HEADER。",
          "sources": [
            {
              "path": "packages/next/src/server/app-render/action-handler.ts",
              "line": 512
            },
            {
              "path": "packages/next/src/server/app-render/action-handler.ts",
              "line": 685
            },
            {
              "path": "packages/next/src/server/app-render/action-handler.ts",
              "line": 708
            }
          ]
        },
        {
          "from": "rsc_renderer",
          "to": "tiered_cache",
          "kind": "RSC Flight 流",
          "summary": "renderToHTMLOrFlightImpl() 驱动 App Router 渲染并调用 ComponentMod.renderToReadableStream() 输出 Flight 流。",
          "sources": [
            {
              "path": "packages/next/src/server/app-render/app-render.tsx",
              "line": 1907
            },
            {
              "path": "packages/next/src/server/app-render/app-render.tsx",
              "line": 3153
            },
            {
              "path": "packages/next/src/server/app-render/app-render.tsx",
              "line": 9912
            }
          ]
        },
        {
          "from": "action_handler",
          "to": "response_cache",
          "kind": "双批处理隔离",
          "summary": "ResponseCache 用 -1/-0 后缀将按需重验证与普通请求拆开，并单独维护 revalidateBatcher。",
          "sources": [
            {
              "path": "packages/next/src/server/response-cache/index.ts",
              "line": 118
            },
            {
              "path": "packages/next/src/server/response-cache/index.ts",
              "line": 129,
              "endLine": 130
            },
            {
              "path": "packages/next/src/server/response-cache/index.ts",
              "line": 137
            }
          ]
        },
        {
          "from": "tiered_cache",
          "to": "incremental_cache",
          "kind": "分层流同步",
          "summary": "createTieredCacheHandler() 通过 inFlightSyncs 按 key 串行化后台对账，写入时 tee 单次流到前后端两层。",
          "sources": [
            {
              "path": "packages/next/src/server/use-cache/tiered-cache-handler.ts",
              "line": 29
            },
            {
              "path": "packages/next/src/server/use-cache/tiered-cache-handler.ts",
              "line": 45,
              "endLine": 51
            },
            {
              "path": "packages/next/src/server/use-cache/tiered-cache-handler.ts",
              "line": 122
            }
          ]
        },
        {
          "from": "response_cache",
          "to": "incremental_cache",
          "kind": "跨包标签失效",
          "summary": "IncrementalCache.revalidateTag() 触发 Symbol.for(\"next.staticRouteInvalidator\")，fetch 优先读取 resumeDataCache，DefaultCacheHandler 用按字节计权的 LRUCache。",
          "sources": [
            {
              "path": "packages/next/src/server/lib/incremental-cache/index.ts",
              "line": 377,
              "endLine": 391
            },
            {
              "path": "packages/next/src/server/lib/incremental-cache/index.ts",
              "line": 552,
              "endLine": 560
            },
            {
              "path": "packages/next/src/server/lib/cache-handlers/default.ts",
              "line": 64,
              "endLine": 67
            }
          ]
        }
      ],
      "boundaries": [
        {
          "heading": "按需重验证与普通请求不共用同一批处理键",
          "paragraphs": [
            "ResponseCache.getBatcher 的 cacheKeyFn 会为 isOnDemandRevalidate 附加 -1、为普通请求附加 -0（response-cache/index.ts:129-130）。若将其误看作同一个合并键，就会忽略按需重验证可与普通请求并行而互不阻塞的设计。"
          ],
          "sources": [
            {
              "path": "packages/next/src/server/response-cache/index.ts",
              "line": 129,
              "endLine": 137
            }
          ]
        },
        {
          "heading": "开发态分层缓存命中前层后仍会串行调度后端到前层对账",
          "paragraphs": [
            "在固定提交 55373fe 中，createTieredCacheHandler() 仅在 process.env.__NEXT_DEV_SERVER 置位的开发模式下挂载（use-cache/handlers.ts:347-354）。即便是前层命中，它也会通过 inFlightSyncs 调度 reconcileFrontFromBacking()，串行读取 backing.get() 并回填 front.set() 而非并发回源；写入时则用 cloneCacheEntry() 将单次流分叉为两份双写前后端。"
          ],
          "sources": [
            {
              "path": "packages/next/src/server/use-cache/tiered-cache-handler.ts",
              "line": 45,
              "endLine": 51
            },
            {
              "path": "packages/next/src/server/use-cache/tiered-cache-handler.ts",
              "line": 75,
              "endLine": 94
            },
            {
              "path": "packages/next/src/server/use-cache/tiered-cache-handler.ts",
              "line": 122
            }
          ]
        }
      ],
      "limits": [
        "本文是独立静态源码分析，不代表 Vercel 或 Next.js 维护者背书；结论仅限 vercel/next.js 固定提交 55373feb878d74901a7a7d3b9d8139c4c169dfe7。",
        "6 条证据覆盖 BaseServer 入口、Server Action 请求头隔离、renderToHTMLOrFlightImpl、ResponseCache 双批处理、分层 use-cache 与 IncrementalCache/DefaultCacheHandler；客户端路由导航、Turbopack 编译、Edge Middleware 运行时与外部 CDN 适配器不在本轮范围内。",
        "静态源码核对不能证明真实生产环境的缓存命中率、TTFB 延迟或无服务器冷启动表现。",
        "实际缓存行为取决于部署模式（minimal 与自托管）、自定义 cacheHandler、PPR 开关以及 cache-life / revalidateTag 配置。"
      ],
      "starterPrompt": "只审查 vercel/next.js 固定提交 55373feb878d74901a7a7d3b9d8139c4c169dfe7。追踪 packages/next/src/server/base-server.ts（handleRequest、handleRequestImpl、renderToResponseWithComponentsImpl）、app-render/action-handler.ts（handleAction、ACTION_HEADER 剥离）、app-render/app-render.tsx（renderToHTMLOrFlightImpl、renderToReadableStream）、response-cache/index.ts（getBatcher -1/-0 键隔离、revalidateBatcher）、use-cache/tiered-cache-handler.ts（inFlightSyncs 串行对账、cloneCacheEntry 流分叉）、incremental-cache/index.ts（Symbol.for(\"next.staticRouteInvalidator\")、resumeDataCache）与 lib/cache-handlers/default.ts（LRUCache）。不要推断外部 CDN 实现。"
    }
  },
  {
    "slug": "redis-event-loop-persistence",
    "page": "cases/redis-event-loop-persistence",
    "artifact": "cases/redis-event-loop-persistence.architecture.html",
    "input": "cases/redis-event-loop-persistence.architecture.json",
    "diagramType": "architecture",
    "repository": {
      "name": "redis/redis",
      "url": "https://github.com/redis/redis",
      "revision": "a4bb3543834eb6a0625fb77f182d424a7a05c1c0"
    },
    "en": {
      "title": "Redis Event Loop & Persistence Architecture — Archify",
      "description": "Redis architecture diagram at a4bb354: trace aeMain event loop, RESP networking, processCommand, AOF 2s fsync postponement, BIO threads, and CoW fork.",
      "question": "How does Redis combine a single-threaded ae event loop with BIO fsync threads and copy-on-write fork persistence without locking commands?",
      "shortAnswer": [
        "At pinned commit a4bb354, main() enters aeMain(server.el), which repeatedly invokes aeProcessEvents() with AE_CALL_BEFORE_SLEEP and AE_CALL_AFTER_SLEEP around aeApiPoll(). Socket reads flow through readQueryFromClient() and processInputBuffer() into processCommand() and call() on the main thread.",
        "Durability is split off the main thread in two ways: AOF appends format mutations via feedAppendOnlyFile() and write via flushAppendOnlyFile(), delegating fsync to a dedicated BIO_AOF_FSYNC pthread (though AOF_FSYNC_EVERYSEC only postpones writes for up to 2000ms before falling through and risking main-thread stalls). RDB snapshots and AOF rewrites use redisFork(CHILD_TYPE_RDB) / rewriteAppendOnlyFileBackground(), both gated by hasActiveChildProcess(). This is independent static source analysis, not upstream endorsement or a runtime trace."
      ],
      "path": [
        {
          "heading": "1. aeMain multiplexing loop and sleep hooks",
          "paragraphs": [
            "src/server.c starts aeMain(server.el) after initialization. src/ae.c runs beforesleep, computes wait duration from usUntilEarliestTimer(), calls aeApiPoll(), runs aftersleep, and normally dispatches readable events before writable events so immediate query replies can flush in the same cycle (unless AE_BARRIER is set in fe->mask, which inverts the order to writable before readable)."
          ]
        },
        {
          "heading": "2. Socket I/O parsing and serialized command dispatch",
          "paragraphs": [
            "src/networking.c reads client bytes in readQueryFromClient(), parses RESP frames in processInputBuffer(), and flushes replies in writeToClient(). Validated commands execute sequentially inside processCommand() and call() in src/server.c, running module command filters on first attempt only."
          ]
        },
        {
          "heading": "3. AOF 2-second postponement, BIO threads, and CoW fork serialization",
          "paragraphs": [
            "Mutations append via feedAppendOnlyFile() and flush via flushAppendOnlyFile() in src/aof.c. Under AOF_FSYNC_EVERYSEC, if a BIO_AOF_FSYNC pthread job (src/bio.c) is still busy, writes are postponed for up to 2000ms before incrementing aof_delayed_fsync and falling through to write(). RDB BGSAVE (src/rdb.c) and AOF background rewrite both call hasActiveChildProcess() so only one fork child runs at a time."
          ]
        }
      ],
      "evidence": [
        {
          "from": "ae_loop",
          "to": "networking",
          "kind": "event multiplexing",
          "summary": "aeMain() loops aeProcessEvents() with beforesleep/aftersleep callbacks around aeApiPoll() and dispatches readable/writable file events.",
          "sources": [
            {
              "path": "src/ae.c",
              "line": 367,
              "endLine": 416
            },
            {
              "path": "src/ae.c",
              "line": 499,
              "endLine": 506
            }
          ]
        },
        {
          "from": "networking",
          "to": "cmd_dispatch",
          "kind": "RESP framing & I/O",
          "summary": "readQueryFromClient() ingests socket bytes, processInputBuffer() parses queries, and writeToClient() sends pending reply buffers.",
          "sources": [
            {
              "path": "src/networking.c",
              "line": 2970
            },
            {
              "path": "src/networking.c",
              "line": 3857
            },
            {
              "path": "src/networking.c",
              "line": 4062
            }
          ]
        },
        {
          "from": "ae_loop",
          "to": "cmd_dispatch",
          "kind": "command execution",
          "summary": "main() starts aeMain(server.el), while processCommand() gates commands and call() runs execution on the main thread.",
          "sources": [
            {
              "path": "src/server.c",
              "line": 4228
            },
            {
              "path": "src/server.c",
              "line": 4766,
              "endLine": 4784
            },
            {
              "path": "src/server.c",
              "line": 8839
            }
          ]
        },
        {
          "from": "cmd_dispatch",
          "to": "aof_buffer",
          "kind": "AOF append & gate",
          "summary": "feedAppendOnlyFile() formats RESP mutations; flushAppendOnlyFile() postpones writes up to 2000ms during an in-flight everysec fsync.",
          "sources": [
            {
              "path": "src/aof.c",
              "line": 1455
            },
            {
              "path": "src/aof.c",
              "line": 1499,
              "endLine": 1518
            },
            {
              "path": "src/aof.c",
              "line": 1722
            }
          ]
        },
        {
          "from": "aof_buffer",
          "to": "bio_threads",
          "kind": "background fsync",
          "summary": "bioCreateFsyncJob() submits BIO_AOF_FSYNC to a dedicated worker thread running bioProcessBackgroundJobs() with SIGALRM masked.",
          "sources": [
            {
              "path": "src/bio.c",
              "line": 61
            },
            {
              "path": "src/bio.c",
              "line": 252,
              "endLine": 261
            }
          ]
        },
        {
          "from": "aof_buffer",
          "to": "fork_persist",
          "kind": "CoW fork snapshots",
          "summary": "rdbSaveBackground() forks CHILD_TYPE_RDB and rewriteAppendOnlyFileBackground() rewrites AOF; both refuse to run if hasActiveChildProcess() is true.",
          "sources": [
            {
              "path": "src/rdb.c",
              "line": 2352,
              "endLine": 2361
            },
            {
              "path": "src/aof.c",
              "line": 3338,
              "endLine": 3341
            }
          ]
        }
      ],
      "boundaries": [
        {
          "heading": "AOF_FSYNC_EVERYSEC is not immune to main-thread disk stalls",
          "paragraphs": [
            "In src/aof.c (L1499-1518), flushAppendOnlyFile() only delays write() while an in-flight background fsync has been running for less than 2000ms. Once 2 seconds elapse, Redis increments aof_delayed_fsync and falls through to write(), which can block the single-threaded event loop on saturated storage."
          ],
          "sources": [
            {
              "path": "src/aof.c",
              "line": 1499,
              "endLine": 1518
            }
          ]
        },
        {
          "heading": "RDB BGSAVE and AOF rewrite never overlap concurrently",
          "paragraphs": [
            "Both rdbSaveBackground() (src/rdb.c:2355) and rewriteAppendOnlyFileBackground() (src/aof.c:3341) return C_ERR immediately when hasActiveChildProcess() is true, serializing copy-on-write fork pressure rather than spawning parallel snapshot children."
          ],
          "sources": [
            {
              "path": "src/rdb.c",
              "line": 2352,
              "endLine": 2356
            },
            {
              "path": "src/aof.c",
              "line": 3338,
              "endLine": 3346
            }
          ]
        }
      ],
      "limits": [
        "This article is independent static source analysis, not an endorsement by Redis maintainers. Conclusions are limited to redis/redis commit a4bb3543834eb6a0625fb77f182d424a7a05c1c0.",
        "The six evidence rows cover aeMain/aeProcessEvents, client networking, processCommand/call, AOF flush postponement, BIO_AOF_FSYNC workers, and RDB/AOF fork guards; Redis Cluster gossip, Lua/Function execution, replication backlog sync, and optional I/O thread tuning are outside this scope.",
        "Static source review does not prove ops/sec throughput, tail latency under CoW page faults, or SSD fsync durations.",
        "Actual latency and durability depend on appendfsync policy, disk scheduler, Linux Transparent Huge Pages, and io-threads configuration."
      ],
      "starterPrompt": "Audit only redis/redis commit a4bb3543834eb6a0625fb77f182d424a7a05c1c0. Trace src/ae.c (aeMain, aeProcessEvents, aeApiPoll), src/networking.c (readQueryFromClient, processInputBuffer, writeToClient), src/server.c (processCommand, call, main entering aeMain), src/aof.c (feedAppendOnlyFile, flushAppendOnlyFile 2000ms postponement and aof_delayed_fsync, rewriteAppendOnlyFileBackground), src/bio.c (BIO_AOF_FSYNC, bioCreateFsyncJob, bioProcessBackgroundJobs), and src/rdb.c (rdbSaveBackground, hasActiveChildProcess, redisFork). Do not infer cluster gossip or production benchmarks."
    },
    "zh": {
      "title": "Redis 架构图：单线程事件循环与 AOF/RDB 持久化 — Archify",
      "description": "Redis 架构图：对照固定提交 a4bb354 永久链接，拆解 aeMain 事件循环、RESP 网络解析、processCommand、AOF 2 秒推迟落盘、BIO 后台线程与 CoW fork 快照。",
      "question": "Redis 如何把单线程 ae 事件循环与 BIO 异步 fsync、CoW fork 持久化结合起来而不锁住命令执行？",
      "shortAnswer": [
        "在固定提交 a4bb354 中，main() 进入 aeMain(server.el)，循环调用 aeProcessEvents() 并在 aeApiPoll() 前后触发 beforesleep 与 aftersleep 钩子。客户端字节经 readQueryFromClient() 与 processInputBuffer() 解析后，在主线程串行进入 processCommand() 与 call()。",
        "持久化通过两条异步路径卸出主线程：AOF 通过 feedAppendOnlyFile() 拼接命令、flushAppendOnlyFile() 写入缓冲并把 fsync 交给独立 BIO_AOF_FSYNC 线程（但 AOF_FSYNC_EVERYSEC 最多推迟写入 2000ms，超时仍会回落主线程触发阻塞风险）；RDB 与 AOF 重写则走 redisFork(CHILD_TYPE_RDB) 与 rewriteAppendOnlyFileBackground()，二者均受 hasActiveChildProcess() 串行保护。本文为独立静态源码分析，不代表上游背书，也不是运行时 trace。"
      ],
      "path": [
        {
          "heading": "1. aeMain 多路复用循环与睡眠前后钩子",
          "paragraphs": [
            "src/server.c 初始化后进入 aeMain(server.el)。src/ae.c 在每次循环先执行 beforesleep，再根据 usUntilEarliestTimer() 计算超时并调用 aeApiPoll()，醒来后执行 aftersleep，并默认优先处理可读事件以便同轮直接回写响应（当 fe->mask 设置 AE_BARRIER 时会反转为先写后读）。"
          ]
        },
        {
          "heading": "2. Socket 读取解析与主线程串行命令分派",
          "paragraphs": [
            "src/networking.c 的 readQueryFromClient() 读取网络字节，processInputBuffer() 解析 RESP 协议帧，writeToClient() 刷新回复缓冲。合法命令在 src/server.c 的 processCommand() 与 call() 中串行执行，模块命令过滤器仅在首次进入时运行。"
          ]
        },
        {
          "heading": "3. AOF 2 秒延迟门、BIO 线程与 CoW fork 互斥",
          "paragraphs": [
            "写命令经 feedAppendOnlyFile() 追加至缓冲，再由 src/aof.c 的 flushAppendOnlyFile() 落盘；在 AOF_FSYNC_EVERYSEC 模式下，若后台 BIO_AOF_FSYNC（src/bio.c）仍未结束，最多推迟 2000ms，随后递增 aof_delayed_fsync 并强行执行 write()。RDB BGSAVE（src/rdb.c）与 AOF 后台重写都会检查 hasActiveChildProcess()，避免并发 fork 加倍写时复制压力。"
          ]
        }
      ],
      "evidence": [
        {
          "from": "ae_loop",
          "to": "networking",
          "kind": "事件多路复用",
          "summary": "aeMain() 驱动 aeProcessEvents()，在 aeApiPoll() 前后调用 beforesleep/aftersleep 并分派读写事件。",
          "sources": [
            {
              "path": "src/ae.c",
              "line": 367,
              "endLine": 416
            },
            {
              "path": "src/ae.c",
              "line": 499,
              "endLine": 506
            }
          ]
        },
        {
          "from": "networking",
          "to": "cmd_dispatch",
          "kind": "RESP 收发解析",
          "summary": "readQueryFromClient() 收包、processInputBuffer() 解析协议帧、writeToClient() 回写响应缓冲。",
          "sources": [
            {
              "path": "src/networking.c",
              "line": 2970
            },
            {
              "path": "src/networking.c",
              "line": 3857
            },
            {
              "path": "src/networking.c",
              "line": 4062
            }
          ]
        },
        {
          "from": "ae_loop",
          "to": "cmd_dispatch",
          "kind": "命令串行执行",
          "summary": "main() 启动 aeMain(server.el)，processCommand() 完成校验过滤后由 call() 在主线程执行。",
          "sources": [
            {
              "path": "src/server.c",
              "line": 4228
            },
            {
              "path": "src/server.c",
              "line": 4766,
              "endLine": 4784
            },
            {
              "path": "src/server.c",
              "line": 8839
            }
          ]
        },
        {
          "from": "cmd_dispatch",
          "to": "aof_buffer",
          "kind": "AOF 追加与推迟",
          "summary": "feedAppendOnlyFile() 记录写操作；flushAppendOnlyFile() 在 everysec 同步未完成时最多推迟写入 2000ms。",
          "sources": [
            {
              "path": "src/aof.c",
              "line": 1455
            },
            {
              "path": "src/aof.c",
              "line": 1499,
              "endLine": 1518
            },
            {
              "path": "src/aof.c",
              "line": 1722
            }
          ]
        },
        {
          "from": "aof_buffer",
          "to": "bio_threads",
          "kind": "后台 fsync 队列",
          "summary": "bioCreateFsyncJob() 向 BIO_AOF_FSYNC 槽位投递任务，由屏蔽 SIGALRM 的独立 pthread 消费。",
          "sources": [
            {
              "path": "src/bio.c",
              "line": 61
            },
            {
              "path": "src/bio.c",
              "line": 252,
              "endLine": 261
            }
          ]
        },
        {
          "from": "aof_buffer",
          "to": "fork_persist",
          "kind": "CoW fork 快照",
          "summary": "rdbSaveBackground() fork CHILD_TYPE_RDB，rewriteAppendOnlyFileBackground() 重写 AOF；二者均检查 hasActiveChildProcess()。",
          "sources": [
            {
              "path": "src/rdb.c",
              "line": 2352,
              "endLine": 2361
            },
            {
              "path": "src/aof.c",
              "line": 3338,
              "endLine": 3341
            }
          ]
        }
      ],
      "boundaries": [
        {
          "heading": "AOF_FSYNC_EVERYSEC 并非绝对不阻塞主线程",
          "paragraphs": [
            "在 src/aof.c（L1499-1518）中，flushAppendOnlyFile() 仅在后台 fsync 耗时低于 2000ms 时推迟 write()；一旦超过 2 秒，就会累加 aof_delayed_fsync 并直接落盘，磁盘拥塞时仍会拖慢单线程事件循环。"
          ],
          "sources": [
            {
              "path": "src/aof.c",
              "line": 1499,
              "endLine": 1518
            }
          ]
        },
        {
          "heading": "RDB BGSAVE 与 AOF 重写严格互斥",
          "paragraphs": [
            "rdbSaveBackground()（src/rdb.c:2355）与 rewriteAppendOnlyFileBackground()（src/aof.c:3341）只要检测到 hasActiveChildProcess() 为真便立即返回 C_ERR，串行化 CoW fork 内存开销。"
          ],
          "sources": [
            {
              "path": "src/rdb.c",
              "line": 2352,
              "endLine": 2356
            },
            {
              "path": "src/aof.c",
              "line": 3338,
              "endLine": 3346
            }
          ]
        }
      ],
      "limits": [
        "本文是独立静态源码分析，不代表 Redis 维护者背书；结论仅限 redis/redis 固定提交 a4bb3543834eb6a0625fb77f182d424a7a05c1c0。",
        "6 条证据涵盖 aeMain/aeProcessEvents、网络读写解析、processCommand/call、AOF 2 秒推迟机制、BIO_AOF_FSYNC 与 RDB/AOF fork 互斥；集群 Gossip、Lua/Function、复制积压与多线程 I/O 调优不在本轮范围内。",
        "静态源码核对不能证明 QPS 吞吐、CoW 缺页引起的长尾延迟或具体 SSD fsync 耗时。",
        "真实延迟与持久性取决于 appendfsync 策略、磁盘调度器、透明大页与 io-threads 配置。"
      ],
      "starterPrompt": "只审查 redis/redis 固定提交 a4bb3543834eb6a0625fb77f182d424a7a05c1c0。追踪 src/ae.c（aeMain、aeProcessEvents、aeApiPoll）、src/networking.c（readQueryFromClient、processInputBuffer、writeToClient）、src/server.c（processCommand、call、main 调用 aeMain）、src/aof.c（feedAppendOnlyFile、flushAppendOnlyFile 2000ms 推迟与 aof_delayed_fsync、rewriteAppendOnlyFileBackground）、src/bio.c（BIO_AOF_FSYNC、bioCreateFsyncJob、bioProcessBackgroundJobs）及 src/rdb.c（rdbSaveBackground、hasActiveChildProcess、redisFork）。不要推断集群协议或生产基准。"
    }
  },
  {
    "slug": "kubernetes-apiserver-scheduler-controller",
    "page": "cases/kubernetes-apiserver-scheduler-controller",
    "artifact": "cases/kubernetes-apiserver-scheduler-controller.architecture.html",
    "input": "cases/kubernetes-apiserver-scheduler-controller.architecture.json",
    "diagramType": "architecture",
    "repository": {
      "name": "kubernetes/kubernetes",
      "url": "https://github.com/kubernetes/kubernetes",
      "revision": "8bee682f9af5b0dfe47a353d6256d6b6231cf65d"
    },
    "en": {
      "title": "Kubernetes Control Plane Architecture Map — Archify",
      "description": "Kubernetes architecture diagram at 8bee682: trace API Server admission, pods/binding, etcd3 Create/Watch, ScheduleOne, and DeploymentController.",
      "question": "How does the Kubernetes control plane connect API Server admission, etcd3 watches, async scheduler binding, and controller reconciliation?",
      "shortAnswer": [
        "At pinned commit 8bee682, write requests enter createHandler(), construct admission AttributesRecord, and run through chainAdmissionHandler. Mutating webhooks dispatch serially with IfNeeded reinvocation tracking, whereas validating webhooks fan out concurrently via sync.WaitGroup before generic registry Store.Create() persists encoded bytes into etcd3 (refusing non-zero resourceVersion on Create).",
        "Downstream loops consume API Server informers backed by etcd3 Watch streams: Scheduler.ScheduleOne() runs schedulingCycle() synchronously to score and assume a node, then launches runBindingCycle() asynchronously, where DefaultBinder sends POST pods/{name}/binding back to API Server's pods/binding subresource (BindingREST.Create() -> GuaranteedUpdate()). DeploymentController.Run() waits for WaitForNamedCacheSyncWithContext() and only registers DeleteFunc on podInformer for Recreate Deployments. This is independent static source analysis, not upstream endorsement or a runtime trace."
      ],
      "path": [
        {
          "heading": "1. API Server create handler and asymmetric webhook admission",
          "paragraphs": [
            "createHandler() in staging/src/k8s.io/apiserver/pkg/endpoints/handlers/create.go builds admission AttributesRecord and wraps validating admission into r.Create(). chainAdmissionHandler executes Admit() and Validate() sequentially stopping on first error; inside webhook dispatchers, mutating runs serially with reinvocation when an earlier mutation changes the object, while validating fans out concurrently via sync.WaitGroup."
          ]
        },
        {
          "heading": "2. Registry strategy and etcd3 Create/Watch boundary",
          "paragraphs": [
            "Store.Create() handles generateName retries and delegates persistence to e.Storage.Create(). In etcd3/store.go, store.Create() rejects objects that already carry a non-zero resourceVersion, encodes via runtime.Encode(), optionally acquires a TTL lease, and exposes store.Watch() to back API Server informer revision streams."
          ]
        },
        {
          "heading": "3. Async pods/binding and informer-gated controller reconciliation",
          "paragraphs": [
            "Scheduler.Run() schedules ScheduleOne() continuously. After schedulingCycle() filters/scores nodes (RunScorePlugins()) and assumes the Pod in local cache, go sched.runBindingCycle() runs DefaultBinder.Bind(), which sends POST pods/{name}/binding (via APICacher().BindPod / PodBindingCall.Execute or util.BindPod) to API Server's BindingREST.Create(). setPodNodeAndMetadata() commits spec.nodeName via GuaranteedUpdate() in etcd3. Meanwhile, DeploymentController.Run() blocks workers on WaitForNamedCacheSyncWithContext(), and its podInformer registers only DeleteFunc to wake Recreate Deployments."
          ]
        }
      ],
      "evidence": [
        {
          "from": "api_create",
          "to": "admission_chain",
          "kind": "REST ingress & admission",
          "summary": "createHandler() constructs AttributesRecord; chainAdmissionHandler runs Admit/Validate with serial mutating IfNeeded reinvocation and parallel validating sync.WaitGroup fan-out.",
          "sources": [
            {
              "path": "staging/src/k8s.io/apiserver/pkg/endpoints/handlers/create.go",
              "line": 53
            },
            {
              "path": "staging/src/k8s.io/apiserver/pkg/admission/chain.go",
              "line": 31,
              "endLine": 59
            },
            {
              "path": "staging/src/k8s.io/apiserver/pkg/admission/plugin/webhook/mutating/dispatcher.go",
              "line": 105
            },
            {
              "path": "staging/src/k8s.io/apiserver/pkg/admission/plugin/webhook/validating/dispatcher.go",
              "line": 126,
              "endLine": 130
            }
          ]
        },
        {
          "from": "api_create",
          "to": "registry_store",
          "kind": "registry persistence",
          "summary": "Store.Create() handles generateName retries and invokes e.Storage.Create() with dry-run awareness.",
          "sources": [
            {
              "path": "staging/src/k8s.io/apiserver/pkg/registry/generic/registry/store.go",
              "line": 564,
              "endLine": 570
            },
            {
              "path": "staging/src/k8s.io/apiserver/pkg/registry/generic/registry/store.go",
              "line": 644
            }
          ]
        },
        {
          "from": "registry_store",
          "to": "etcd3_store",
          "kind": "etcd3 Create & Watch",
          "summary": "etcd3 store.Create() rejects non-zero resourceVersion and encodes objects; store.Watch() backs API Server watch streams.",
          "sources": [
            {
              "path": "staging/src/k8s.io/apiserver/pkg/storage/etcd3/store.go",
              "line": 293,
              "endLine": 313
            },
            {
              "path": "staging/src/k8s.io/apiserver/pkg/storage/etcd3/store.go",
              "line": 1115,
              "endLine": 1125
            }
          ]
        },
        {
          "from": "etcd3_store",
          "to": "scheduler",
          "kind": "two-phase scheduling",
          "summary": "Scheduler watches Pods/Nodes via API Server informers; ScheduleOne() runs schedulingCycle() synchronously and runBindingCycle() in a goroutine.",
          "sources": [
            {
              "path": "pkg/scheduler/eventhandlers.go",
              "line": 727,
              "endLine": 737
            },
            {
              "path": "pkg/scheduler/scheduler.go",
              "line": 543,
              "endLine": 557
            },
            {
              "path": "pkg/scheduler/schedule_one.go",
              "line": 136,
              "endLine": 143
            }
          ]
        },
        {
          "from": "scheduler",
          "to": "pod_binding",
          "kind": "pods/binding POST",
          "summary": "DefaultBinder sends POST pods/{name}/binding to API Server; BindingREST.Create() calls setPodNodeAndMetadata() and GuaranteedUpdate() to write spec.nodeName to etcd3.",
          "sources": [
            {
              "path": "pkg/scheduler/framework/plugins/defaultbinder/default_binder.go",
              "line": 52,
              "endLine": 76
            },
            {
              "path": "staging/src/k8s.io/client-go/kubernetes/typed/core/v1/pod_expansion.go",
              "line": 50,
              "endLine": 52
            },
            {
              "path": "pkg/registry/core/rest/storage_core.go",
              "line": 247,
              "endLine": 261
            },
            {
              "path": "pkg/registry/core/pod/storage/storage.go",
              "line": 189,
              "endLine": 266
            }
          ]
        },
        {
          "from": "etcd3_store",
          "to": "controller",
          "kind": "reconciliation loop",
          "summary": "DeploymentController watches via API Server informers (podInformer registers only DeleteFunc for Recreate Deployments), waits for cache sync, and runs syncDeployment().",
          "sources": [
            {
              "path": "cmd/kube-controller-manager/app/apps.go",
              "line": 154,
              "endLine": 160
            },
            {
              "path": "pkg/controller/deployment/deployment_controller.go",
              "line": 135,
              "endLine": 162
            },
            {
              "path": "pkg/controller/deployment/deployment_controller.go",
              "line": 189,
              "endLine": 215
            },
            {
              "path": "pkg/controller/deployment/deployment_controller.go",
              "line": 414,
              "endLine": 417
            }
          ]
        }
      ],
      "boundaries": [
        {
          "heading": "Mutating and validating webhooks do not share the same execution model",
          "paragraphs": [
            "mutating/dispatcher.go iterates sequentially so later patches can trigger RequireReinvokingPreviouslyInvokedPlugins() for IfNeeded webhooks (L192-199), whereas validating/dispatcher.go fans out across hooks concurrently with sync.WaitGroup (L126-130) because validation does not mutate the object."
          ],
          "sources": [
            {
              "path": "staging/src/k8s.io/apiserver/pkg/admission/plugin/webhook/mutating/dispatcher.go",
              "line": 192,
              "endLine": 199
            },
            {
              "path": "staging/src/k8s.io/apiserver/pkg/admission/plugin/webhook/validating/dispatcher.go",
              "line": 126,
              "endLine": 130
            }
          ]
        },
        {
          "heading": "Scheduler binds asynchronously to API Server pods/binding, not DeploymentController",
          "paragraphs": [
            "ScheduleOne() assumes the selected node inside schedulingCycle() and launches go sched.runBindingCycle() (schedule_one.go:136-143). DefaultBinder.Bind() submits POST pods/{name}/binding (via APICacher().BindPod or util.BindPod) to API Server's BindingREST.Create(), which calls GuaranteedUpdate() directly on etcd3. DeploymentController's podInformer registers only DeleteFunc for Recreate Deployments."
          ],
          "sources": [
            {
              "path": "pkg/scheduler/schedule_one.go",
              "line": 136,
              "endLine": 143
            },
            {
              "path": "pkg/scheduler/framework/plugins/defaultbinder/default_binder.go",
              "line": 52,
              "endLine": 76
            },
            {
              "path": "pkg/registry/core/pod/storage/storage.go",
              "line": 189,
              "endLine": 266
            },
            {
              "path": "pkg/controller/deployment/deployment_controller.go",
              "line": 158,
              "endLine": 162
            }
          ]
        }
      ],
      "limits": [
        "This article is independent static source analysis, not an endorsement by CNCF or Kubernetes maintainers. Conclusions are limited to kubernetes/kubernetes commit 8bee682f9af5b0dfe47a353d6256d6b6231cf65d.",
        "The six evidence rows cover apiserver createHandler, mutating/validating webhook dispatchers, generic registry Store.Create, etcd3 Create/Watch, kube-scheduler ScheduleOne & DefaultBinder -> pods/binding (BindingREST), and DeploymentController; kubelet pod runtime, CRI/CNI plugins, etcd Raft internals, and CRD conversion webhooks are outside this scope.",
        "Static source review does not prove cluster scheduling throughput, API server p99 latency, or webhook timeout failure rates.",
        "Actual cluster behavior depends on webhook FailurePolicy, admission plugin order, scheduler profiles, APICacher/SchedulerAsyncAPICalls gating, and controller worker concurrency."
      ],
      "starterPrompt": "Audit only kubernetes/kubernetes commit 8bee682f9af5b0dfe47a353d6256d6b6231cf65d. Trace staging/src/k8s.io/apiserver/pkg/endpoints/handlers/create.go (createHandler, CreateNamedResource), admission/chain.go (Admit, Validate), webhook/mutating/dispatcher.go (IfNeeded reinvocation), webhook/validating/dispatcher.go (WaitGroup fan-out), registry/generic/registry/store.go (Store.Create), storage/etcd3/store.go (Create, GuaranteedUpdate, Watch), pkg/scheduler/schedule_one.go (schedulingCycle, runBindingCycle), defaultbinder/default_binder.go (APICacher.BindPod vs util.BindPod), client-go pod_expansion.go (POST pods/{name}/binding), pkg/registry/core/rest/storage_core.go (pods/binding), pkg/registry/core/pod/storage/storage.go (BindingREST.Create, setPodNodeAndMetadata), and pkg/controller/deployment/deployment_controller.go (podInformer DeleteFunc, WaitForNamedCacheSyncWithContext, syncDeployment)."
    },
    "zh": {
      "title": "Kubernetes 控制面架构图：准入、调度与控制器 — Archify",
      "description": "对照固定提交 8bee682，拆解 Kubernetes API Server 准入、pods/binding 绑定、etcd3 Create/Watch、调度器与 DeploymentController。",
      "question": "Kubernetes 控制面如何串联 API Server 准入链、etcd3 监听流、异步调度绑定与控制器调谐循环？",
      "shortAnswer": [
        "在固定提交 8bee682 中，创建请求进入 createHandler() 构建 admission AttributesRecord，经 chainAdmissionHandler 依次穿过变更与校验准入链：Mutating Webhook 串行执行并支持 IfNeeded 重入，Validating Webhook 则通过 sync.WaitGroup 并发扇出。对象通过 Store.Create() 校验后由 etcd3 store.Create() 编码落盘（拒绝已带非零 resourceVersion 的 Create）。",
        "下游控制循环通过由 etcd3 Watch 支撑的 API Server informer 解耦：Scheduler.ScheduleOne() 在同步 schedulingCycle() 内打分并假定节点（assume），再另起 goroutine 异步执行 runBindingCycle()，由 DefaultBinder 发送 POST pods/{name}/binding 回到 API Server 的 pods/binding 子资源（BindingREST.Create() → GuaranteedUpdate()）；DeploymentController.Run() 等待 WaitForNamedCacheSyncWithContext()，其 podInformer 仅为 Recreate Deployment 注册 DeleteFunc。本文为独立静态源码分析，不代表上游背书，也不是运行时 trace。"
      ],
      "path": [
        {
          "heading": "1. API Server 创建入口与非对称 Webhook 模型",
          "paragraphs": [
            "staging/src/k8s.io/apiserver/pkg/endpoints/handlers/create.go 的 createHandler() 组装 AttributesRecord 并把校验准入包裹进 r.Create()。chainAdmissionHandler 按序执行 Admit/Validate 且遇错即停；Mutating 分发器串行执行以追踪对象变更并触发重入，Validating 分发器则用 sync.WaitGroup 并发扇出。"
          ]
        },
        {
          "heading": "2. Registry 存储策略与 etcd3 Create/Watch 边界",
          "paragraphs": [
            "Store.Create() 处理 generateName 重试后调用 e.Storage.Create()。etcd3/store.go 的 store.Create() 拒绝非零 resourceVersion，完成 runtime.Encode() 与可选租约获取；store.Watch() 则支撑 API Server 向各 informer 持续推送修订流。"
          ]
        },
        {
          "heading": "3. 异步 pods/binding 绑定与缓存门控控制器调谐",
          "paragraphs": [
            "Scheduler.Run() 持续驱动 ScheduleOne()：同步 schedulingCycle() 完成过滤打分（RunScorePlugins()）并在本地缓存 assume 节点后，立即启动 go sched.runBindingCycle() 调用 DefaultBinder.Bind()，经 APICacher().BindPod / PodBindingCall.Execute 或 util.BindPod 发送 POST pods/{name}/binding 至 API Server 的 BindingREST.Create()，由 setPodNodeAndMetadata() 通过 GuaranteedUpdate() 将 spec.nodeName 写入 etcd3。DeploymentController.Run() 先等待 informer 缓存同步，其 podInformer 仅注册 DeleteFunc 以唤醒 Recreate 策略的 Deployment。"
          ]
        }
      ],
      "evidence": [
        {
          "from": "api_create",
          "to": "admission_chain",
          "kind": "REST 入口与准入",
          "summary": "createHandler() 构造 AttributesRecord；chainAdmissionHandler 串行执行 mutating（支持 IfNeeded 重入）并用 sync.WaitGroup 并发执行 validating。",
          "sources": [
            {
              "path": "staging/src/k8s.io/apiserver/pkg/endpoints/handlers/create.go",
              "line": 53
            },
            {
              "path": "staging/src/k8s.io/apiserver/pkg/admission/chain.go",
              "line": 31,
              "endLine": 59
            },
            {
              "path": "staging/src/k8s.io/apiserver/pkg/admission/plugin/webhook/mutating/dispatcher.go",
              "line": 105
            },
            {
              "path": "staging/src/k8s.io/apiserver/pkg/admission/plugin/webhook/validating/dispatcher.go",
              "line": 126,
              "endLine": 130
            }
          ]
        },
        {
          "from": "api_create",
          "to": "registry_store",
          "kind": "Registry 持久化",
          "summary": "Store.Create() 支持 generateName 重试并携 dry-run 标记调用 e.Storage.Create()。",
          "sources": [
            {
              "path": "staging/src/k8s.io/apiserver/pkg/registry/generic/registry/store.go",
              "line": 564,
              "endLine": 570
            },
            {
              "path": "staging/src/k8s.io/apiserver/pkg/registry/generic/registry/store.go",
              "line": 644
            }
          ]
        },
        {
          "from": "registry_store",
          "to": "etcd3_store",
          "kind": "etcd3 Create 与 Watch",
          "summary": "etcd3 store.Create() 拒绝非零 resourceVersion 并编码对象；store.Watch() 支撑 API Server 监听事件流。",
          "sources": [
            {
              "path": "staging/src/k8s.io/apiserver/pkg/storage/etcd3/store.go",
              "line": 293,
              "endLine": 313
            },
            {
              "path": "staging/src/k8s.io/apiserver/pkg/storage/etcd3/store.go",
              "line": 1115,
              "endLine": 1125
            }
          ]
        },
        {
          "from": "etcd3_store",
          "to": "scheduler",
          "kind": "两阶段调度",
          "summary": "调度器经 API Server informer 监听 Pod/Node；ScheduleOne() 同步执行 schedulingCycle() 后另起 goroutine 执行 runBindingCycle()。",
          "sources": [
            {
              "path": "pkg/scheduler/eventhandlers.go",
              "line": 727,
              "endLine": 737
            },
            {
              "path": "pkg/scheduler/scheduler.go",
              "line": 543,
              "endLine": 557
            },
            {
              "path": "pkg/scheduler/schedule_one.go",
              "line": 136,
              "endLine": 143
            }
          ]
        },
        {
          "from": "scheduler",
          "to": "pod_binding",
          "kind": "pods/binding POST",
          "summary": "DefaultBinder 向 API Server 发送 POST pods/{name}/binding；BindingREST.Create() 经 setPodNodeAndMetadata() 调用 GuaranteedUpdate() 将 spec.nodeName 写入 etcd3。",
          "sources": [
            {
              "path": "pkg/scheduler/framework/plugins/defaultbinder/default_binder.go",
              "line": 52,
              "endLine": 76
            },
            {
              "path": "staging/src/k8s.io/client-go/kubernetes/typed/core/v1/pod_expansion.go",
              "line": 50,
              "endLine": 52
            },
            {
              "path": "pkg/registry/core/rest/storage_core.go",
              "line": 247,
              "endLine": 261
            },
            {
              "path": "pkg/registry/core/pod/storage/storage.go",
              "line": 189,
              "endLine": 266
            }
          ]
        },
        {
          "from": "etcd3_store",
          "to": "controller",
          "kind": "调谐循环",
          "summary": "DeploymentController 经 API Server informer 监听（podInformer 仅为 Recreate 策略注册 DeleteFunc），等待缓存同步后执行 syncDeployment()。",
          "sources": [
            {
              "path": "cmd/kube-controller-manager/app/apps.go",
              "line": 154,
              "endLine": 160
            },
            {
              "path": "pkg/controller/deployment/deployment_controller.go",
              "line": 135,
              "endLine": 162
            },
            {
              "path": "pkg/controller/deployment/deployment_controller.go",
              "line": 189,
              "endLine": 215
            },
            {
              "path": "pkg/controller/deployment/deployment_controller.go",
              "line": 414,
              "endLine": 417
            }
          ]
        }
      ],
      "boundaries": [
        {
          "heading": "Mutating 与 Validating Webhook 执行模型截然不同",
          "paragraphs": [
            "mutating/dispatcher.go 串行执行，若对象被修改则触发 RequireReinvokingPreviouslyInvokedPlugins()（L192-199）；validating/dispatcher.go 不修改对象，因此使用 sync.WaitGroup 并发调用所有校验钩子（L126-130）。"
          ],
          "sources": [
            {
              "path": "staging/src/k8s.io/apiserver/pkg/admission/plugin/webhook/mutating/dispatcher.go",
              "line": 192,
              "endLine": 199
            },
            {
              "path": "staging/src/k8s.io/apiserver/pkg/admission/plugin/webhook/validating/dispatcher.go",
              "line": 126,
              "endLine": 130
            }
          ]
        },
        {
          "heading": "调度绑定异步发往 API Server pods/binding，而非 DeploymentController",
          "paragraphs": [
            "ScheduleOne() 在同步 schedulingCycle() 内先假定节点（assume），随后启动 go sched.runBindingCycle()（schedule_one.go:136-143）。DefaultBinder.Bind() 通过 APICacher().BindPod 或 util.BindPod 发送 POST pods/{name}/binding 到 API Server 的 BindingREST.Create()，直接经 GuaranteedUpdate() 更新 etcd3。DeploymentController 的 podInformer 仅为 Recreate Deployment 注册 DeleteFunc。"
          ],
          "sources": [
            {
              "path": "pkg/scheduler/schedule_one.go",
              "line": 136,
              "endLine": 143
            },
            {
              "path": "pkg/scheduler/framework/plugins/defaultbinder/default_binder.go",
              "line": 52,
              "endLine": 76
            },
            {
              "path": "pkg/registry/core/pod/storage/storage.go",
              "line": 189,
              "endLine": 266
            },
            {
              "path": "pkg/controller/deployment/deployment_controller.go",
              "line": 158,
              "endLine": 162
            }
          ]
        }
      ],
      "limits": [
        "本文是独立静态源码分析，不代表 CNCF 或 Kubernetes 维护者背书；结论仅限 kubernetes/kubernetes 固定提交 8bee682f9af5b0dfe47a353d6256d6b6231cf65d。",
        "6 条证据覆盖 apiserver createHandler、Mutating/Validating Webhook 分发器、generic registry Store.Create、etcd3 Create/Watch、kube-scheduler ScheduleOne 与 DefaultBinder → pods/binding（BindingREST）及 DeploymentController；kubelet 运行时、CRI/CNI 插件、etcd Raft 内部与 CRD 转换 Webhook 不在本轮范围内。",
        "静态源码核对不能证明集群调度吞吐、API Server P99 延迟或 Webhook 超时率。",
        "实际集群行为取决于 Webhook FailurePolicy、准入插件顺序、调度 Profile、APICacher/SchedulerAsyncAPICalls 开关与控制器 worker 并发数。"
      ],
      "starterPrompt": "只审查 kubernetes/kubernetes 固定提交 8bee682f9af5b0dfe47a353d6256d6b6231cf65d。追踪 staging/src/k8s.io/apiserver/pkg/endpoints/handlers/create.go（createHandler、CreateNamedResource）、admission/chain.go（Admit、Validate）、webhook/mutating/dispatcher.go（IfNeeded 重入）、webhook/validating/dispatcher.go（WaitGroup 并发扇出）、registry/generic/registry/store.go（Store.Create）、storage/etcd3/store.go（Create、GuaranteedUpdate、Watch）、pkg/scheduler/schedule_one.go（schedulingCycle、runBindingCycle）、defaultbinder/default_binder.go（APICacher.BindPod 与 util.BindPod）、client-go pod_expansion.go（POST pods/{name}/binding）、pkg/registry/core/rest/storage_core.go（pods/binding）、pkg/registry/core/pod/storage/storage.go（BindingREST.Create、setPodNodeAndMetadata），以及 pkg/controller/deployment/deployment_controller.go（podInformer DeleteFunc、WaitForNamedCacheSyncWithContext、syncDeployment）。"
    }
  },
  {
    "slug": "litellm-proxy-router-guardrails",
    "page": "cases/litellm-proxy-router-guardrails",
    "artifact": "cases/litellm-proxy-router-guardrails.architecture.html",
    "input": "cases/litellm-proxy-router-guardrails.architecture.json",
    "diagramType": "architecture",
    "repository": {
      "name": "BerriAI/litellm",
      "url": "https://github.com/BerriAI/litellm",
      "revision": "0f6696029bfac15bc9dfe443f3799a8932c5ae35"
    },
    "en": {
      "title": "LiteLLM Proxy Architecture: Router & Guardrails — Archify",
      "description": "LiteLLM Proxy architecture diagram at 0f66960: trace FastAPI auth, budget reservation & throttling, RustCore Router delegation, cooldowns, and fallbacks.",
      "question": "How does LiteLLM Proxy combine budget guardrails, RustCore Router delegation, cooldown filtering, and fallback chains per request?",
      "shortAnswer": [
        "At pinned commit 0f66960, requests enter FastAPI chat_completion() guarded by Depends(user_api_key_auth). common_checks() enforces org/team/project/user permissions and _global_proxy_budget_check(), while budget_throttle.py scales over-budget RPM/TPM limits down to max(1, floor(limit * pct)) when throttling is enabled instead of hard-locking traffic. reserve_budget_for_request() reserves counters for billable inference routes, and _PROXY_VirtualKeyModelMaxBudgetLimiter tracks per-model spend caps.",
        "One major architectural change is easy to miss: litellm.Router itself holds no routing logic at commit 0f66960. It builds a RouterConfig and delegates every member to RustCore via make_core(). Cooldown classification explicitly skips APIConnectionError substrings while cooling down HTTP 429/401/402/408/404, and fallback resolution checks every lookup group for a specific chain before letting a wildcard \"*\" fallback apply. This is independent static source analysis, not upstream endorsement or a runtime trace."
      ],
      "path": [
        {
          "heading": "1. FastAPI proxy auth and layered budget checks",
          "paragraphs": [
            "litellm/proxy/proxy_server.py wires chat_completion() with Depends(user_api_key_auth) and reads the JSON payload. litellm/proxy/auth/auth_checks.py runs common_checks() across team, project, user, end-user, and _global_proxy_budget_check(). When budget-exceeded throttling is enabled, throttled_limit() clamps RPM/TPM to at least 1."
          ]
        },
        {
          "heading": "2. Budget reservation, per-model caps, and RustCore delegation",
          "paragraphs": [
            "reserve_budget_for_request() in budget_reservation.py skips unbilled routes and missing tokens before reserving native spend counters, paired with _PROXY_VirtualKeyModelMaxBudgetLimiter settlement in async_log_success_event(). In litellm/router.py, Router holds no routing logic itself and delegates every member to self._core built by make_core() (RustCore over litellm/rust/crates/router-core)."
          ]
        },
        {
          "heading": "3. Cooldown classification and wildcard-safe fallback precedence",
          "paragraphs": [
            "_is_cooldown_required() in cooldown_handlers.py ignores APIConnectionError strings before triggering cooldowns on HTTP 429, 401, 402, 408, and 404; async_get_cooldown_deployments() reads active cooldown IDs. get_fallback_model_group_for_lookup_groups() evaluates all lookup groups before falling back to \"*\", preventing an early catch-all from shadowing a later specific chain."
          ]
        }
      ],
      "evidence": [
        {
          "from": "proxy_entry",
          "to": "auth_budget",
          "kind": "API ingress & auth",
          "summary": "chat_completion() authenticates via Depends(user_api_key_auth) and reads the request JSON body.",
          "sources": [
            {
              "path": "litellm/proxy/proxy_server.py",
              "line": 13521,
              "endLine": 13525
            },
            {
              "path": "litellm/proxy/proxy_server.py",
              "line": 13552
            }
          ]
        },
        {
          "from": "auth_budget",
          "to": "router_facade",
          "kind": "policy & budget gate",
          "summary": "common_checks() runs scoped auth/budget checks, _global_proxy_budget_check() enforces proxy cap, and throttled_limit() keeps >=1 RPM/TPM.",
          "sources": [
            {
              "path": "litellm/proxy/auth/auth_checks.py",
              "line": 943,
              "endLine": 955
            },
            {
              "path": "litellm/proxy/auth/auth_checks.py",
              "line": 1331
            },
            {
              "path": "litellm/proxy/auth/budget_throttle.py",
              "line": 48,
              "endLine": 56
            }
          ]
        },
        {
          "from": "proxy_entry",
          "to": "spend_reserve",
          "kind": "spend reservation",
          "summary": "reserve_budget_for_request() skips unbilled routes and locks counters; _PROXY_VirtualKeyModelMaxBudgetLimiter tracks per-model caps.",
          "sources": [
            {
              "path": "litellm/proxy/spend_tracking/budget_reservation.py",
              "line": 272,
              "endLine": 296
            },
            {
              "path": "litellm/proxy/hooks/model_max_budget_limiter.py",
              "line": 1025
            }
          ]
        },
        {
          "from": "spend_reserve",
          "to": "router_facade",
          "kind": "RustCore delegation",
          "summary": "litellm.Router delegates member access to self._core built by make_core() -> RustCore.build().",
          "sources": [
            {
              "path": "litellm/router.py",
              "line": 446
            },
            {
              "path": "litellm/router_core.py",
              "line": 27,
              "endLine": 55
            }
          ]
        },
        {
          "from": "spend_reserve",
          "to": "cooldowns",
          "kind": "cooldown classifier",
          "summary": "_is_cooldown_required() skips APIConnectionError and cools down 429/401/402/408/404; async_get_cooldown_deployments() lists active cooldowns.",
          "sources": [
            {
              "path": "litellm/router_utils/cooldown_handlers.py",
              "line": 361,
              "endLine": 395
            },
            {
              "path": "litellm/router_utils/cooldown_handlers.py",
              "line": 738,
              "endLine": 761
            }
          ]
        },
        {
          "from": "cooldowns",
          "to": "fallbacks",
          "kind": "fallback precedence",
          "summary": "get_fallback_model_group_for_lookup_groups() prefers specific chains over wildcard \"*\"; async_log_success_event() settles model spend.",
          "sources": [
            {
              "path": "litellm/router_utils/fallback_event_handlers.py",
              "line": 217,
              "endLine": 235
            },
            {
              "path": "litellm/proxy/hooks/model_max_budget_limiter.py",
              "line": 1377
            }
          ]
        }
      ],
      "boundaries": [
        {
          "heading": "litellm.Router is a thin facade over RustCore, not Python routing code",
          "paragraphs": [
            "At commit 0f66960, litellm/router.py (L4-8, L446) documents and implements pure delegation to self._core, created by make_core() in litellm/router_core.py (RustCore over litellm/rust/crates/router-core). Tutorials inspecting Python deployment selection directly inside router.py describe older releases."
          ],
          "sources": [
            {
              "path": "litellm/router.py",
              "line": 446
            },
            {
              "path": "litellm/router_core.py",
              "line": 51,
              "endLine": 55
            }
          ]
        },
        {
          "heading": "APIConnectionError does not trigger deployment cooldowns",
          "paragraphs": [
            "In cooldown_handlers.py (L378-395), _is_cooldown_required() checks for the \"APIConnectionError\" substring and returns False immediately before HTTP status checks mark 429, 401, 402, 408, and 404 for cooldown."
          ],
          "sources": [
            {
              "path": "litellm/router_utils/cooldown_handlers.py",
              "line": 378,
              "endLine": 395
            }
          ]
        }
      ],
      "limits": [
        "This article is independent static source analysis, not an endorsement by BerriAI or LiteLLM maintainers. Conclusions are limited to BerriAI/litellm commit 0f6696029bfac15bc9dfe443f3799a8932c5ae35.",
        "The six evidence rows cover chat_completion auth, common_checks/throttle, budget reservation, Router->RustCore delegation, cooldown classification, and fallback precedence; Rust crate internals under litellm/rust/, Prisma DB schema, Redis distributed counters, and provider SDK adapters are outside this scope.",
        "Static source review does not prove multi-worker spend accuracy, failover p99 latency, or upstream provider error rates.",
        "Actual routing and budget behavior depends on config.yaml fallbacks, cooldown_time/allowed_fails settings, throttle percentages, and Redis/Postgres state."
      ],
      "starterPrompt": "Audit only BerriAI/litellm commit 0f6696029bfac15bc9dfe443f3799a8932c5ae35. Trace litellm/proxy/proxy_server.py (chat_completion, Depends(user_api_key_auth)), auth/auth_checks.py (common_checks, _global_proxy_budget_check), auth/budget_throttle.py (throttled_limit floor of 1), spend_tracking/budget_reservation.py (reserve_budget_for_request), hooks/model_max_budget_limiter.py (_PROXY_VirtualKeyModelMaxBudgetLimiter, async_log_success_event), router.py & router_core.py (RustCore delegation), router_utils/cooldown_handlers.py (APIConnectionError skip, 429/401/402/408/404), and router_utils/fallback_event_handlers.py (specific chain beats wildcard \"*\")."
    },
    "zh": {
      "title": "LiteLLM Proxy 架构图：路由冷却与预算护栏 — Archify",
      "description": "LiteLLM Proxy 架构图：对照固定提交 0f66960 永久链接，拆解 FastAPI 鉴权、预算预留与限流、RustCore 路由委托、部署冷却判定与通配符安全降级链优先级。",
      "question": "LiteLLM Proxy 如何在单次请求中串联预算护栏、RustCore 路由委托、部署冷却与降级回退链？",
      "shortAnswer": [
        "在固定提交 0f66960 中，请求先进入受 Depends(user_api_key_auth) 保护的 chat_completion()，经 common_checks() 执行组织/团队/项目/用户检查及 _global_proxy_budget_check()；开启超额限流时，budget_throttle.py 会将 RPM/TPM 缩放到 max(1, floor(limit * pct)) 而非直接封死。计费路由会通过 reserve_budget_for_request() 预留预算，并由 _PROXY_VirtualKeyModelMaxBudgetLimiter 追踪单模型上限。",
        "最容易误读的架构变化在于：该提交下 litellm.Router 本身已不含路由逻辑，而是通过 make_core() 将全部成员委托给 RustCore。此外，冷却判定会显式跳过包含 APIConnectionError 的异常再对 429/401/402/408/404 冷却；降级解析会先扫描全部 lookup groups 寻找精确降级链，避免通配符 \"*\" 提前遮蔽后续精确配置。本文为独立静态源码分析，不代表上游背书，也不是运行时 trace。"
      ],
      "path": [
        {
          "heading": "1. FastAPI 代理鉴权与多层级预算门",
          "paragraphs": [
            "litellm/proxy/proxy_server.py 的 chat_completion() 通过 Depends(user_api_key_auth) 完成鉴权并读取请求 JSON。auth_checks.py 的 common_checks() 依次校验团队、项目、用户与全局 _global_proxy_budget_check()；开启限流时 throttled_limit() 至少保留 1 RPM/TPM。"
          ]
        },
        {
          "heading": "2. 预算预留、单模型上限与 RustCore 委托",
          "paragraphs": [
            "budget_reservation.py 的 reserve_budget_for_request() 会跳过未计费路由与缺失令牌后预留原生计数器，配合 _PROXY_VirtualKeyModelMaxBudgetLimiter 的 async_log_success_event() 结算。litellm/router.py 不再内含 Python 路由实现，全部委托给 make_core() 构建的 RustCore（litellm/rust/crates/router-core）。"
          ]
        },
        {
          "heading": "3. 冷却分类与通配符安全的降级优先级",
          "paragraphs": [
            "cooldown_handlers.py 的 _is_cooldown_required() 会忽略 APIConnectionError 字符串，并对 HTTP 429/401/402/408/404 触发冷却；async_get_cooldown_deployments() 读取活跃冷却集合。fallback_event_handlers.py 的 get_fallback_model_group_for_lookup_groups() 先匹配精确降级链，未命中时才启用通配符 \"*\"。"
          ]
        }
      ],
      "evidence": [
        {
          "from": "proxy_entry",
          "to": "auth_budget",
          "kind": "API 入口鉴权",
          "summary": "chat_completion() 通过 Depends(user_api_key_auth) 鉴权并读取 JSON 请求体。",
          "sources": [
            {
              "path": "litellm/proxy/proxy_server.py",
              "line": 13521,
              "endLine": 13525
            },
            {
              "path": "litellm/proxy/proxy_server.py",
              "line": 13552
            }
          ]
        },
        {
          "from": "auth_budget",
          "to": "router_facade",
          "kind": "策略与预算门",
          "summary": "common_checks() 执行多级预算校验，_global_proxy_budget_check() 守全局上限，throttled_limit() 保底 1 RPM/TPM。",
          "sources": [
            {
              "path": "litellm/proxy/auth/auth_checks.py",
              "line": 943,
              "endLine": 955
            },
            {
              "path": "litellm/proxy/auth/auth_checks.py",
              "line": 1331
            },
            {
              "path": "litellm/proxy/auth/budget_throttle.py",
              "line": 48,
              "endLine": 56
            }
          ]
        },
        {
          "from": "proxy_entry",
          "to": "spend_reserve",
          "kind": "预算预留锁定",
          "summary": "reserve_budget_for_request() 跳过未计费路由并预留计数器；_PROXY_VirtualKeyModelMaxBudgetLimiter 管单模型上限。",
          "sources": [
            {
              "path": "litellm/proxy/spend_tracking/budget_reservation.py",
              "line": 272,
              "endLine": 296
            },
            {
              "path": "litellm/proxy/hooks/model_max_budget_limiter.py",
              "line": 1025
            }
          ]
        },
        {
          "from": "spend_reserve",
          "to": "router_facade",
          "kind": "RustCore 委托",
          "summary": "litellm.Router 将成员访问委托给 make_core() -> RustCore.build() 创建的 self._core。",
          "sources": [
            {
              "path": "litellm/router.py",
              "line": 446
            },
            {
              "path": "litellm/router_core.py",
              "line": 27,
              "endLine": 55
            }
          ]
        },
        {
          "from": "spend_reserve",
          "to": "cooldowns",
          "kind": "冷却分类器",
          "summary": "_is_cooldown_required() 跳过 APIConnectionError 并冷却 429/401/402/408/404；async_get_cooldown_deployments() 读取活跃冷却。",
          "sources": [
            {
              "path": "litellm/router_utils/cooldown_handlers.py",
              "line": 361,
              "endLine": 395
            },
            {
              "path": "litellm/router_utils/cooldown_handlers.py",
              "line": 738,
              "endLine": 761
            }
          ]
        },
        {
          "from": "cooldowns",
          "to": "fallbacks",
          "kind": "降级链优先级",
          "summary": "get_fallback_model_group_for_lookup_groups() 让精确链优于通配符 \"*\"；async_log_success_event() 结算模型开销。",
          "sources": [
            {
              "path": "litellm/router_utils/fallback_event_handlers.py",
              "line": 217,
              "endLine": 235
            },
            {
              "path": "litellm/proxy/hooks/model_max_budget_limiter.py",
              "line": 1377
            }
          ]
        }
      ],
      "boundaries": [
        {
          "heading": "litellm.Router 已是 RustCore 的薄门面，而非纯 Python 路由",
          "paragraphs": [
            "在固定提交 0f66960 中，litellm/router.py（L4-8、L446）将成员调用全部转发给 make_core() 构建的 RustCore（litellm/rust/crates/router-core）。仍去 router.py 找部署选择算法的教程对应的是旧版本。"
          ],
          "sources": [
            {
              "path": "litellm/router.py",
              "line": 446
            },
            {
              "path": "litellm/router_core.py",
              "line": 51,
              "endLine": 55
            }
          ]
        },
        {
          "heading": "APIConnectionError 不会触发部署冷却",
          "paragraphs": [
            "cooldown_handlers.py（L378-395）在状态码分类前会检查 \"APIConnectionError\" 子串并直接返回 False，仅对 429、401、402、408 与 404 触发冷却。"
          ],
          "sources": [
            {
              "path": "litellm/router_utils/cooldown_handlers.py",
              "line": 378,
              "endLine": 395
            }
          ]
        }
      ],
      "limits": [
        "本文是独立静态源码分析，不代表 BerriAI 或 LiteLLM 维护者背书；结论仅限 BerriAI/litellm 固定提交 0f6696029bfac15bc9dfe443f3799a8932c5ae35。",
        "6 条证据覆盖 chat_completion 鉴权、common_checks/throttle、预算预留、Router->RustCore 委托、冷却分类与降级链优先级；litellm/rust/ 内部实现、Prisma 表结构、Redis 分布式计数与上游 SDK 适配器不在本轮范围内。",
        "静态源码核对不能证明多进程预算精度、故障切换 P99 延迟或上游模型错误率。",
        "实际路由与预算行为取决于 config.yaml 降级链、cooldown_time/allowed_fails、限流比例与 Redis/Postgres 状态。"
      ],
      "starterPrompt": "只审查 BerriAI/litellm 固定提交 0f6696029bfac15bc9dfe443f3799a8932c5ae35。追踪 litellm/proxy/proxy_server.py（chat_completion、Depends(user_api_key_auth)）、auth/auth_checks.py（common_checks、_global_proxy_budget_check）、auth/budget_throttle.py（throttled_limit 保底 1）、spend_tracking/budget_reservation.py（reserve_budget_for_request）、hooks/model_max_budget_limiter.py（_PROXY_VirtualKeyModelMaxBudgetLimiter、async_log_success_event）、router.py 与 router_core.py（RustCore 委托）、router_utils/cooldown_handlers.py（跳过 APIConnectionError，冷却 429/401/402/408/404）以及 router_utils/fallback_event_handlers.py（精确链优于通配符 \"*\"）。"
    }
  },
  {
    "slug": "supabase-realtime-wal-broadcast",
    "page": "cases/supabase-realtime-wal-broadcast",
    "artifact": "cases/supabase-realtime-wal-broadcast.architecture.html",
    "input": "cases/supabase-realtime-wal-broadcast.architecture.json",
    "diagramType": "architecture",
    "repository": {
      "name": "supabase/realtime",
      "url": "https://github.com/supabase/realtime",
      "revision": "78572de56f110471d6e53fd0ab9ed7d97ff5e1c2"
    },
    "en": {
      "title": "Supabase Realtime: WAL/CDC & Broadcast Map — Archify",
      "description": "Supabase Realtime architecture diagram at 78572de: trace tenant rate limits, CDC-RLS trees, ReplicationPoller WAL draining, Broadcast, and Presence.",
      "question": "How does Supabase Realtime isolate multi-tenant pools, drain Postgres WAL slots via CDC-RLS, and fan out Broadcast and Presence messages?",
      "shortAnswer": [
        "At pinned commit 78572de, Realtime.Tenants loads tenant settings from the read replica and builds per-tenant RateCounter configs while TenantRateLimiters.check_tenant() enforces max_concurrent_users and NodeJoinBudget before RealtimeChannel joins proceed. Incoming WebSocket frames route handle_in(\"broadcast\") and handle_in(\"presence\") into dedicated handlers with distinct rate controls.",
        "For Postgres changes, Realtime.PostgresCdc subscribes channels to Syn down_topic because the CDC supervisor never restarts its own tree — channels drive re-subscription. ReplicationPoller cancels its timer when map_size(oids) == 0 and drains slots via :timer.tc(Replications, :list_changes, args), while SubscriptionManager tears down idle trees via :check_no_users. BroadcastHandler gates persistence behind the broadcast_persistence feature flag and PresenceHandler pairs a per-client TokenBucket with tenant RateCounter limits. This is independent static source analysis, not upstream endorsement or a runtime trace."
      ],
      "path": [
        {
          "heading": "1. Multi-tenant admission, rate counters, and channel dispatch",
          "paragraphs": [
            "lib/realtime/tenants.ex loads tenant records from Replica.replica() and constructs RateCounter args. TenantRateLimiters.check_tenant() checks both max_concurrent_users and NodeJoinBudget before RealtimeWeb.RealtimeChannel.join() attaches the socket. handle_in(\"broadcast\") and handle_in(\"presence\") split traffic cleanly into separate handler modules."
          ]
        },
        {
          "heading": "2. Distributed CDC-RLS tree and WAL slot polling",
          "paragraphs": [
            "PostgresCdc.subscribe() registers each channel on Syn down_topic so a postgres_cdc_down signal triggers client-driven re-subscribe (the supervisor never auto-restarts the tree). Extensions.PostgresCdcRls locates or starts the distributed tree, ReplicationPoller drains WAL changes through Replications.list_changes/2 (pausing automatically when map_size(oids) == 0), and SubscriptionManager cleans up idle trees on :check_no_users."
          ]
        },
        {
          "heading": "3. Broadcast PubSub fan-out and Presence CRDT tracking",
          "paragraphs": [
            "BroadcastHandler chooses TenantBroadcaster.pubsub_broadcast/4 vs pubsub_broadcast_from/5 depending on self-echo, skips rate counter increments when write policy is false, and gates DB persistence on the broadcast_persistence feature flag. PresenceHandler enforces a per-client TokenBucket per window alongside Presence.track/untrack CRDT metadata sync."
          ]
        }
      ],
      "evidence": [
        {
          "from": "tenants",
          "to": "channel",
          "kind": "tenant rate guard",
          "summary": "Tenants reads replica config and builds RateCounter args; TenantRateLimiters enforces max_concurrent_users and NodeJoinBudget.",
          "sources": [
            {
              "path": "lib/realtime/tenants.ex",
              "line": 194,
              "endLine": 206
            },
            {
              "path": "lib/realtime/tenants.ex",
              "line": 376,
              "endLine": 387
            },
            {
              "path": "lib/realtime_web/channels/tenant_rate_limiters.ex",
              "line": 11,
              "endLine": 29
            }
          ]
        },
        {
          "from": "channel",
          "to": "presence",
          "kind": "WebSocket dispatch",
          "summary": "RealtimeChannel.join() validates topic/tenant and routes handle_in(\"broadcast\") and handle_in(\"presence\").",
          "sources": [
            {
              "path": "lib/realtime_web/channels/realtime_channel.ex",
              "line": 60
            },
            {
              "path": "lib/realtime_web/channels/realtime_channel.ex",
              "line": 388
            },
            {
              "path": "lib/realtime_web/channels/realtime_channel.ex",
              "line": 414
            }
          ]
        },
        {
          "from": "tenants",
          "to": "cdc_bridge",
          "kind": "CDC-RLS lifecycle",
          "summary": "PostgresCdc.subscribe() attaches down_topic; PostgresCdcRls.handle_connect() locates/starts the tree and subscribes via FastlaneSender.",
          "sources": [
            {
              "path": "lib/realtime/postgres_cdc.ex",
              "line": 35,
              "endLine": 38
            },
            {
              "path": "lib/extensions/postgres_cdc_rls/cdc_rls.ex",
              "line": 18,
              "endLine": 30
            },
            {
              "path": "lib/extensions/postgres_cdc_rls/cdc_rls.ex",
              "line": 154,
              "endLine": 157
            }
          ]
        },
        {
          "from": "cdc_bridge",
          "to": "wal_poller",
          "kind": "WAL slot draining",
          "summary": "ReplicationPoller pauses when map_size(oids) == 0 and drains changes via Replications.list_changes; SubscriptionManager runs :check_no_users.",
          "sources": [
            {
              "path": "lib/extensions/postgres_cdc_rls/replication_poller.ex",
              "line": 154,
              "endLine": 157
            },
            {
              "path": "lib/extensions/postgres_cdc_rls/replication_poller.ex",
              "line": 192
            },
            {
              "path": "lib/extensions/postgres_cdc_rls/subscription_manager.ex",
              "line": 270
            }
          ]
        },
        {
          "from": "cdc_bridge",
          "to": "broadcast",
          "kind": "Broadcast fan-out",
          "summary": "BroadcastHandler toggles pubsub_broadcast vs pubsub_broadcast_from and gates persistence behind the broadcast_persistence feature flag.",
          "sources": [
            {
              "path": "lib/realtime_web/channels/realtime_channel/broadcast_handler.ex",
              "line": 225,
              "endLine": 238
            },
            {
              "path": "lib/realtime_web/channels/realtime_channel/broadcast_handler.ex",
              "line": 349
            }
          ]
        },
        {
          "from": "broadcast",
          "to": "presence",
          "kind": "Presence CRDT sync",
          "summary": "PresenceHandler builds a per-tenant TokenBucket rate limit and syncs metadata via Presence.track/untrack.",
          "sources": [
            {
              "path": "lib/realtime_web/channels/realtime_channel/presence_handler.ex",
              "line": 70,
              "endLine": 82
            },
            {
              "path": "lib/realtime_web/channels/realtime_channel/presence_handler.ex",
              "line": 228
            },
            {
              "path": "lib/realtime_web/channels/realtime_channel/presence_handler.ex",
              "line": 277
            }
          ]
        }
      ],
      "boundaries": [
        {
          "heading": "CDC supervision trees do not self-restart after crashing",
          "paragraphs": [
            "As documented and wired in lib/realtime/postgres_cdc.ex (L30-37), the CDC supervisor never restarts a dead tree on its own. Instead, subscribed channels listen on Syn down_topic and re-subscribe when postgres_cdc_down arrives, which restarts the tree on demand."
          ],
          "sources": [
            {
              "path": "lib/realtime/postgres_cdc.ex",
              "line": 30,
              "endLine": 38
            }
          ]
        },
        {
          "heading": "ReplicationPoller stops polling when no table OIDs are subscribed",
          "paragraphs": [
            "In replication_poller.ex (L154-157), the :poll clause cancels poll_ref immediately whenever map_size(oids) == 0, avoiding empty Postgres slot drain queries when a tenant has no active table subscriptions."
          ],
          "sources": [
            {
              "path": "lib/extensions/postgres_cdc_rls/replication_poller.ex",
              "line": 154,
              "endLine": 157
            }
          ]
        }
      ],
      "limits": [
        "This article is independent static source analysis, not an endorsement by Supabase or Realtime maintainers. Conclusions are limited to supabase/realtime commit 78572de56f110471d6e53fd0ab9ed7d97ff5e1c2.",
        "The six evidence rows cover Tenants/TenantRateLimiters, RealtimeChannel, PostgresCdc/PostgresCdcRls, ReplicationPoller/SubscriptionManager, BroadcastHandler, and PresenceHandler; Postgres SQL RLS functions, Elixir cluster GenRPC topology, JWT verification keys, and Phoenix Serializer wire framing are outside this scope.",
        "Static source review does not prove replication lag, WebSocket fan-out latency, or Postgres slot WAL retention sizes.",
        "Actual throughput depends on tenant max_concurrent_users, pool size, poll_interval_ms, broadcast_persistence flags, and cluster node count."
      ],
      "starterPrompt": "Audit only supabase/realtime commit 78572de56f110471d6e53fd0ab9ed7d97ff5e1c2. Trace lib/realtime/tenants.ex (get_tenant_by_external_id, events_per_second_rate), lib/realtime_web/channels/tenant_rate_limiters.ex (check_tenant), realtime_channel.ex (join, handle_in broadcast/presence), lib/realtime/postgres_cdc.ex (down_topic channel-driven restarts), lib/extensions/postgres_cdc_rls/cdc_rls.ex (handle_connect, FastlaneSender), replication_poller.ex (map_size(oids)==0 pause, Replications.list_changes), subscription_manager.ex (:check_no_users), broadcast_handler.ex (pubsub_broadcast_from, broadcast_persistence flag), and presence_handler.ex (TokenBucket, Presence.track/untrack)."
    },
    "zh": {
      "title": "Supabase Realtime 架构图：WAL/CDC 与广播 — Archify",
      "description": "Supabase Realtime 架构图：对照固定提交 78572de 永久链接，拆解多租户限流、CDC-RLS 监督树按需重启、ReplicationPoller WAL 槽位拉取、广播与 Presence CRDT 链路。",
      "question": "Supabase Realtime 如何隔离多租户连接池、经 CDC-RLS 排空 Postgres WAL 槽位，并扇出 Broadcast 与 Presence？",
      "shortAnswer": [
        "在固定提交 78572de 中，Realtime.Tenants 从只读副本加载租户配置并构建 RateCounter 参数，TenantRateLimiters.check_tenant() 在 RealtimeChannel join 前校验 max_concurrent_users 与 NodeJoinBudget。WebSocket 入站消息随后将 broadcast 与 presence 分流到各自独立的处理与限流模块。",
        "针对 Postgres 变更，PostgresCdc.subscribe() 会让频道同时订阅 Syn down_topic —— 因为 CDC 监督树不会自动重启，而是由频道收到 postgres_cdc_down 后重新订阅来按需拉起。ReplicationPoller 在 map_size(oids) == 0 时立即取消轮询定时器，有订阅时通过 :timer.tc(Replications, :list_changes, args) 拉取变更；SubscriptionManager 通过 :check_no_users 回收空闲树。广播持久化受 broadcast_persistence 开关控制，Presence 则配合单客户端 TokenBucket 与租户 RateCounter。本文为独立静态源码分析，不代表上游背书，也不是运行时 trace。"
      ],
      "path": [
        {
          "heading": "1. 多租户准入、速率计数与频道分流",
          "paragraphs": [
            "lib/realtime/tenants.ex 从 Replica.replica() 读取租户并构建 RateCounter；TenantRateLimiters.check_tenant() 在 join 前检查并发连接与 NodeJoinBudget。RealtimeChannel 随后按 handle_in(\"broadcast\") 与 handle_in(\"presence\") 分派。"
          ]
        },
        {
          "heading": "2. 分布式 CDC-RLS 树与 WAL 槽位拉取",
          "paragraphs": [
            "PostgresCdc.subscribe() 订阅 Syn down_topic，由频道驱动死亡监督树的按需重启。PostgresCdcRls 定位或拉起分布式树，ReplicationPoller 在无订阅 OID 时暂停轮询，否则调用 Replications.list_changes/2 拉取槽位变更，SubscriptionManager 在 :check_no_users 时释放空闲资源。"
          ]
        },
        {
          "heading": "3. Broadcast PubSub 扇出与 Presence CRDT 同步",
          "paragraphs": [
            "BroadcastHandler 根据是否回显选择 pubsub_broadcast 或 pubsub_broadcast_from，策略禁用写时跳过计数，并由 broadcast_persistence feature flag 控制是否落库。PresenceHandler 维护每客户端 TokenBucket 限流并调用 Presence.track/untrack 同步状态。"
          ]
        }
      ],
      "evidence": [
        {
          "from": "tenants",
          "to": "channel",
          "kind": "多租户限流门",
          "summary": "Tenants 读取副本配置并构建 RateCounter，TenantRateLimiters 校验 max_concurrent_users 与 NodeJoinBudget。",
          "sources": [
            {
              "path": "lib/realtime/tenants.ex",
              "line": 194,
              "endLine": 206
            },
            {
              "path": "lib/realtime/tenants.ex",
              "line": 376,
              "endLine": 387
            },
            {
              "path": "lib/realtime_web/channels/tenant_rate_limiters.ex",
              "line": 11,
              "endLine": 29
            }
          ]
        },
        {
          "from": "channel",
          "to": "presence",
          "kind": "WebSocket 分派",
          "summary": "RealtimeChannel.join() 校验主题与租户，并分别分派 handle_in(\"broadcast\") 与 handle_in(\"presence\")。",
          "sources": [
            {
              "path": "lib/realtime_web/channels/realtime_channel.ex",
              "line": 60
            },
            {
              "path": "lib/realtime_web/channels/realtime_channel.ex",
              "line": 388
            },
            {
              "path": "lib/realtime_web/channels/realtime_channel.ex",
              "line": 414
            }
          ]
        },
        {
          "from": "tenants",
          "to": "cdc_bridge",
          "kind": "CDC-RLS 生命周期",
          "summary": "PostgresCdc.subscribe() 订阅 down_topic；PostgresCdcRls.handle_connect() 定位/启动树并用 FastlaneSender 订阅。",
          "sources": [
            {
              "path": "lib/realtime/postgres_cdc.ex",
              "line": 35,
              "endLine": 38
            },
            {
              "path": "lib/extensions/postgres_cdc_rls/cdc_rls.ex",
              "line": 18,
              "endLine": 30
            },
            {
              "path": "lib/extensions/postgres_cdc_rls/cdc_rls.ex",
              "line": 154,
              "endLine": 157
            }
          ]
        },
        {
          "from": "cdc_bridge",
          "to": "wal_poller",
          "kind": "WAL 槽位拉取",
          "summary": "ReplicationPoller 在 map_size(oids)==0 时暂停，有订阅时调用 Replications.list_changes；SubscriptionManager 执行 :check_no_users。",
          "sources": [
            {
              "path": "lib/extensions/postgres_cdc_rls/replication_poller.ex",
              "line": 154,
              "endLine": 157
            },
            {
              "path": "lib/extensions/postgres_cdc_rls/replication_poller.ex",
              "line": 192
            },
            {
              "path": "lib/extensions/postgres_cdc_rls/subscription_manager.ex",
              "line": 270
            }
          ]
        },
        {
          "from": "cdc_bridge",
          "to": "broadcast",
          "kind": "Broadcast 扇出",
          "summary": "BroadcastHandler 区分 pubsub_broadcast 与 pubsub_broadcast_from，并用 broadcast_persistence flag 门控持久化。",
          "sources": [
            {
              "path": "lib/realtime_web/channels/realtime_channel/broadcast_handler.ex",
              "line": 225,
              "endLine": 238
            },
            {
              "path": "lib/realtime_web/channels/realtime_channel/broadcast_handler.ex",
              "line": 349
            }
          ]
        },
        {
          "from": "broadcast",
          "to": "presence",
          "kind": "Presence CRDT 同步",
          "summary": "PresenceHandler 构造单租户 TokenBucket 限流并通过 Presence.track/untrack 同步状态。",
          "sources": [
            {
              "path": "lib/realtime_web/channels/realtime_channel/presence_handler.ex",
              "line": 70,
              "endLine": 82
            },
            {
              "path": "lib/realtime_web/channels/realtime_channel/presence_handler.ex",
              "line": 228
            },
            {
              "path": "lib/realtime_web/channels/realtime_channel/presence_handler.ex",
              "line": 277
            }
          ]
        }
      ],
      "boundaries": [
        {
          "heading": "CDC 监督树崩溃后不会自行重启",
          "paragraphs": [
            "lib/realtime/postgres_cdc.ex（L30-37）明确指出 CDC 监督树永不自重启；所有订阅频道需同时监听 Syn down_topic，在收到 postgres_cdc_down 后主动重新订阅以拉起新树。"
          ],
          "sources": [
            {
              "path": "lib/realtime/postgres_cdc.ex",
              "line": 30,
              "endLine": 38
            }
          ]
        },
        {
          "heading": "无表 OID 订阅时 ReplicationPoller 自动暂停轮询",
          "paragraphs": [
            "在 replication_poller.ex（L154-157）中，一旦 map_size(oids) == 0 便立刻取消 poll_ref，避免在无活跃表订阅时持续空转查询 Postgres 复制槽。"
          ],
          "sources": [
            {
              "path": "lib/extensions/postgres_cdc_rls/replication_poller.ex",
              "line": 154,
              "endLine": 157
            }
          ]
        }
      ],
      "limits": [
        "本文是独立静态源码分析，不代表 Supabase 或 Realtime 维护者背书；结论仅限 supabase/realtime 固定提交 78572de56f110471d6e53fd0ab9ed7d97ff5e1c2。",
        "6 条证据覆盖 Tenants/TenantRateLimiters、RealtimeChannel、PostgresCdc/PostgresCdcRls、ReplicationPoller/SubscriptionManager、BroadcastHandler 与 PresenceHandler；SQL 侧 RLS 函数、集群 GenRPC 拓扑、JWT 验签密钥与 Phoenix Serializer 线协议不在本轮范围内。",
        "静态源码核对不能证明复制延迟、WebSocket 扇出耗时或 Postgres 复制槽 WAL 积压体积。",
        "实际吞吐取决于租户 max_concurrent_users、连接池大小、poll_interval_ms、broadcast_persistence 开关与集群节点数。"
      ],
      "starterPrompt": "只审查 supabase/realtime 固定提交 78572de56f110471d6e53fd0ab9ed7d97ff5e1c2。追踪 lib/realtime/tenants.ex（get_tenant_by_external_id、events_per_second_rate）、lib/realtime_web/channels/tenant_rate_limiters.ex（check_tenant）、realtime_channel.ex（join、handle_in broadcast/presence）、lib/realtime/postgres_cdc.ex（down_topic 频道驱动重启）、lib/extensions/postgres_cdc_rls/cdc_rls.ex（handle_connect、FastlaneSender）、replication_poller.ex（map_size(oids)==0 暂停、Replications.list_changes）、subscription_manager.ex（:check_no_users）、broadcast_handler.ex（pubsub_broadcast_from、broadcast_persistence flag）及 presence_handler.ex（TokenBucket、Presence.track/untrack）。"
    }
  },
];

export const sourceCasePages = sourceCases.map(item => item.page);

export function githubPermalink(repository, source) {
  const range = source.endLine && source.endLine !== source.line ? `L${source.line}-L${source.endLine}` : `L${source.line}`;
  return `${repository.url}/blob/${repository.revision}/${source.path}#${range}`;
}

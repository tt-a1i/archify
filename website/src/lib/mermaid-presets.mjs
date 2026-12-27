// Four real-world starter presets for /mermaid-editor & /zh/mermaid-editor.
// Zero fabricated metrics; benchmark-migration reproduces the exact 12-node,
// 3-lane, 15-edge input published on /mermaid-alternative and docs/cases/mermaid-migration.workflow.json.

export const MERMAID_PRESETS = [
  {
    id: 'checkout-retry',
    diagramType: 'workflow',
    labelEn: '12-Node Checkout Retry',
    labelZh: '12 节点结账重试流',
    descEn: '3 lanes, retry loops & failure recovery',
    descZh: '3 条泳道 · 双回边重试与失败兜底',
    code: `flowchart LR
  subgraph Client[Client & API Edge]
    U([Customer Browser]) --> GW[Checkout API]
    GW --> ORD[Order Validator]
    OK[Order Confirmed]
  end

  subgraph Core[Payment & Inventory]
    ORD -->|valid cart| INV[(Inventory Lock)]
    INV -->|reserved| PAY[Payment Gateway]
    PAY -->|charge ok| LED[(Ledger Commit)]
    LED --> EVT[Emit Receipt]
    EVT --> OK
  end

  subgraph Recovery[Exception & Retry Loop]
    PAY -.->|timeout / 5xx| RT[Retry Scheduler]
    RT -.->|backoff attempt| PAY
    RT -->|max retries| DLQ[Dead Letter Queue]
    PAY -->|declined| REV[Release Stock]
    REV --> INV
    DLQ --> ALR[Alert Ops]
  end`,
  },
  {
    id: 'benchmark-migration',
    diagramType: 'workflow',
    isBenchmark: true,
    labelEn: 'Benchmark Reproduction (15 Edges)',
    labelZh: '已发布基准复现（15 边）',
    descEn: 'Exact 12-node, 3-lane, 15-edge published input',
    descZh: '复现 12 节点 · 3 泳道 · 15 边基准输入',
    benchmarkNoteEn: 'Reproduces the exact original Mermaid input from /mermaid-alternative (automatic browser conversion, standard profile). Compare with the curated showcase redraw in docs/cases/mermaid-migration.workflow.html.',
    benchmarkNoteZh: '精确复现 /mermaid-alternative 的原始 Mermaid 输入（浏览器自动转换 · standard 档位）。手工精修的 showcase 案例见 docs/cases/mermaid-migration.workflow.html。',
    code: `flowchart LR
  subgraph Review
    proof[Collect proof]
    review{Manual review}
    deny[Record denial]
    cancel[Cancel order]
  end
  subgraph Checkout
    submit[Submit order]
    risk{Risk screen}
    pay[Request payment]
    ship[Release order]
  end
  subgraph Payments
    wait[Back off]
    result{Bank response}
    fail[Log failure]
    receipt[Issue receipt]
  end
  submit --> risk
  risk -->|Clear| pay
  pay --> result
  result -->|Paid| receipt
  receipt --> ship
  risk -->|Escalate| review
  review -->|Approve| pay
  review -->|Reject| deny
  deny --> cancel
  review -->|Incomplete| proof
  proof -->|Resubmit| review
  result -->|Retryable| wait
  wait -->|Retry| pay
  result -->|Final| fail
  fail --> cancel`,
  },
  {
    id: 'oauth2-sequence',
    diagramType: 'sequence',
    labelEn: 'OAuth 2.0 Sequence',
    labelZh: 'OAuth 2.0 时序图',
    descEn: 'PKCE auth code flow with token refresh',
    descZh: 'PKCE 授权码与令牌刷新交互',
    code: `sequenceDiagram
  title OAuth 2.0 Authorization Code + PKCE
  actor User as User
  participant SPA as Web App
  participant Auth as Auth Server
  participant API as Resource API
  participant DB as Token Store

  User->>SPA: Click Sign In
  SPA->>Auth: GET /authorize (code_challenge)
  Auth-->>User: Login & Consent Screen
  User->>Auth: Approve Scopes
  Auth-->>SPA: 302 redirect (auth code)
  SPA->>+Auth: POST /token (code + verifier)
  Auth->>DB: Store refresh session
  DB-->>Auth: session ok
  Auth-->>-SPA: access_token + refresh_token
  alt Valid access token
    SPA->>API: GET /v1/projects (Bearer)
    API-->>SPA: 200 JSON payload
  else Token expired
    SPA->>Auth: POST /token (refresh_token)
    Auth-->>SPA: 200 rotated access_token
  end`,
  },
  {
    id: 'order-lifecycle',
    diagramType: 'lifecycle',
    labelEn: 'Order State Machine',
    labelZh: '订单生命周期状态机',
    descEn: 'Happy path, holds, retries & terminal exits',
    descZh: '主路径 · 挂起重试与终止态',
    code: `stateDiagram-v2
  [*] --> Pending : submit
  Pending --> Paid : capture
  Paid --> Packing : allocate
  Packing --> Shipped : dispatch
  Shipped --> Delivered : confirm
  Pending --> OnHold : risk check
  OnHold --> Pending : cleared
  OnHold --> Cancelled : deny
  Pending --> Failed : declined
  Failed --> Pending : retry
  Paid --> Refunded : refund
  Delivered --> [*]
  Cancelled --> [*]
  Refunded --> [*]`,
  },
  {
    id: 'ecommerce-erd',
    diagramType: 'erd',
    labelEn: 'Commerce ER Schema',
    labelZh: '电商数据库 ER 图',
    descEn: 'Entities, PK/FK attributes & crow\'s-foot links',
    descZh: '实体属性 · 主外键与鸦脚基数',
    code: `erDiagram
  title Commerce Schema
  CUSTOMER {
    uuid id PK
    string email UK
    string name
  }
  ORDER {
    uuid id PK
    uuid customer_id FK
    string status
    decimal total_cents
  }
  ORDER_ITEM {
    uuid order_id PK, FK
    uuid product_id PK, FK
    int quantity
  }
  PRODUCT {
    uuid id PK
    string sku UK
    int price_cents
  }
  CUSTOMER ||--o{ ORDER : places
  ORDER ||--|{ ORDER_ITEM : contains
  PRODUCT ||--o{ ORDER_ITEM : referenced_by`,
  },
  {
    id: 'payment-class',
    diagramType: 'class',
    labelEn: 'Payment Class Hierarchy',
    labelZh: '支付模块类图',
    descEn: 'Interface realization, inheritance & composition',
    descZh: '接口实现 · 抽象继承与组合关系',
    code: `classDiagram
  title Payment Processors
  class PaymentGateway {
    <<interface>>
    +charge(amount: number) Receipt
  }
  class BaseGateway {
    <<abstract>>
    #String apiKey
    +verifySignature(payload: string) boolean
  }
  class StripeGateway {
    +charge(amount: number) Receipt
  }
  class Receipt {
    <<record>>
    +String id
    +number amount
  }
  BaseGateway ..|> PaymentGateway : implements
  StripeGateway --|> BaseGateway : extends
  PaymentGateway ..> Receipt : returns`,
  },
  {
    id: 'release-timeline',
    diagramType: 'timeline',
    labelEn: 'Release Milestones',
    labelZh: '版本发布时间线',
    descEn: 'Date-only YYYY-MM-DD milestones across lanes',
    descZh: '纯日期里程碑 · 多泳道排期',
    code: `timeline
  title Platform v2 Release Plan
  section Planning
    2026-01-12 : RFC kickoff
    2026-01-26 : Security review sign-off
  section Engineering
    2026-02-18 : Core API beta launch
    2026-03-04 : Canary rollout alert resolved
  section Launch
    2026-03-20 : General availability release`,
  },
];

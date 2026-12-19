// Three real-world starter presets for /mermaid-editor & /zh/mermaid-editor.
// Zero fabricated metrics; Checkout Retry mirrors a realistic 12-node retry loop.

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
];

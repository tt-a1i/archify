<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/archify-lockup-dark.svg" />
    <img src="docs/assets/archify-lockup-light.svg" alt="Archify" width="440" height="121" />
  </picture>
</p>
<h3 align="center">AI 에이전트를 위한 인터랙티브·편집 가능 다이어그램 — 아이디어, 문서, 코드를 오프라인 <code>Shift+E</code> Direct Edit 지원 검증된 HTML 시각 자료로 바꿉니다.</h3>

<p align="center"><img src="docs/assets/archify-readme-hero.png" alt="Archify — 인터랙티브 및 편집 가능한 다이어그램" width="960" /></p>

<p align="center"><strong>공식 채널</strong> <a href="https://archify.si">archify.si</a> · <a href="https://github.com/tt-a1i/archify">GitHub</a><br/>Archify는 무료 오픈 소스 프로젝트입니다. 외부 온라인 서비스와 유료 요금제는 각 제공업체가 독립적으로 운영합니다. <a href="#official-services">서비스 안내 →</a></p>

<p align="center">Claude Code, Codex, Cursor, Devin에 아이디어를 설명하거나 문서나 저장소를 건네면 Archify가 검증된 독립형 인터랙티브·편집 가능 HTML 다이어그램을 생성합니다. 오프라인 <code>Shift+E</code> Direct Edit으로 세밀하게 다듬을 수 있으며(7종은 드래그 이동 지원, <code>sequence</code>·<code>timeline</code>·<code>waterfall</code>은 <code>labels</code> 모드 유지, 편집한 독립형 HTML은 <code>Ctrl</code>/<code>⌘</code>+<code>S</code>로 저장), 복잡한 주제의 해설, 여행 일정, 학습 지도도 한 페이지로 정리할 수 있습니다.</p>

<p align="center"><strong>10가지 다이어그램 · 오프라인 Shift+E Direct Edit · 프리셋 8종(손그림 스타일 4종 포함) · .excalidraw 및 .pptx 내보내기 · Kotlin을 포함한 8개 언어 코드 진단(Code Analysis) · archify-action으로 CI에서 변경 감지 · Viewer 10개 언어 지원 · 한 페이지 답변</strong></p>

<p align="center">커뮤니티가 만든 예시를 보며 다음에 만들 다이어그램을 구상해 보세요.</p>

<p align="center"><strong>브라우저에서 바로 체험 (설치 불필요):</strong> <a href="https://archify.si/mermaid-editor"><strong>무료 온라인 Mermaid 변환기 열기 →</strong></a> — Mermaid 다이어그램(<code>flowchart</code>, <code>sequenceDiagram</code>, <code>stateDiagram-v2</code>, <code>erDiagram</code>, <code>classDiagram</code>, <code>timeline</code>)을 붙여 넣으면 가입이나 업로드 없이 브라우저에서 깔끔한 편집 가능 HTML, 결정론적 SVG + <code>.excalidraw</code>로 바로 변환할 수 있습니다.</p>

<p align="center"><strong>로컬 stdio MCP 서버:</strong> <code>node &lt;skill-dir&gt;/bin/archify.mjs mcp</code> 실행(8개의 결정론적 도구: <code>archify_get_template</code>, <code>archify_validate</code>, <code>archify_render</code>, <code>archify_finalize</code>, <code>archify_export_excalidraw</code>, <code>archify_code_analysis</code>, <code>archify_story_pptx</code>, <code>archify_compare</code>) — <a href="docs/mcp.md">docs/mcp.md</a> · <a href="https://archify.si/mcp">archify.si/mcp</a>(<code>@tt-a1i/archify-mcp</code>는 계획 중이며 아직 npm에 배포되지 않았습니다).</p>

<p align="center">
  <a href="https://archify.si/gallery"><strong>라이브 데모</strong></a> &nbsp;·&nbsp;
  <a href="#start"><strong>시작하기</strong></a> &nbsp;·&nbsp;
  <a href="https://archify.si/guide"><strong>시나리오 가이드</strong></a> &nbsp;·&nbsp;
  <a href="#community"><strong>커뮤니티</strong></a> &nbsp;·&nbsp;
  <a href="./README.md"><strong>English</strong></a> &nbsp;·&nbsp;
  <a href="./README_ZH.md"><strong>简体中文</strong></a> &nbsp;·&nbsp;
  <a href="./README_JA.md"><strong>日本語</strong></a>
</p>

<p align="center">
  <a href="https://trendshift.io/repositories/31352?utm_source=repository-badge&amp;utm_medium=badge&amp;utm_campaign=badge-repository-31352" target="_blank" rel="noopener noreferrer"><img src="https://trendshift.io/api/badge/repositories/31352" alt="tt-a1i/archify | Trendshift" width="250" height="55" /></a>
</p>

<p align="center">
  <a href="https://github.com/tt-a1i/archify/stargazers"><img src="https://img.shields.io/github/stars/tt-a1i/archify?style=flat-square&amp;color=E5B650&amp;logo=github&amp;label=Stars" alt="GitHub stars" /></a>
  <a href="https://skills.sh/tt-a1i/archify/archify"><img src="https://img.shields.io/badge/installs-200K%2B-0EA5E9?style=flat-square" alt="skills.sh 설치 20만 회 이상" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-22c55e?style=flat-square" alt="Apache License 2.0" /></a>
  <a href="#설치-옵션"><img src="https://img.shields.io/badge/works_with-Claude_Code_%7C_Codex_%7C_Cursor_%7C_OpenCode_%7C_Copilot-7C3AED?style=flat-square" alt="Claude Code, Codex, Cursor, OpenCode, GitHub Copilot 지원" /></a>
  <a href="CHANGELOG.md#350--2026-12-27"><img src="https://img.shields.io/badge/version-3.5.0-0891b2?style=flat-square" alt="안정 버전 3.5.0" /></a>
</p>

<p align="center">
  <a href="https://archify.si/"><img src="https://img.shields.io/badge/Website-0891B2?style=for-the-badge" alt="Archify 웹사이트" /></a>
  <a href="https://discord.gg/6xWMjgCeUq"><img src="https://img.shields.io/badge/Discord-5865F2?style=for-the-badge&amp;logo=discord&amp;logoColor=white" alt="Archify Discord 참여하기" /></a>
  <a href="#community"><img src="https://img.shields.io/badge/WeChat-07C160?style=for-the-badge&amp;logo=wechat&amp;logoColor=white" alt="Archify WeChat 그룹" /></a>
  <a href="#community"><img src="https://img.shields.io/badge/QQ-1688D8?style=for-the-badge&amp;logo=qq&amp;logoColor=white" alt="Archify QQ 그룹" /></a>
  <a href="https://x.com/t20000622yy"><img src="https://img.shields.io/badge/Creator_on_X-181717?style=for-the-badge&amp;logo=x&amp;logoColor=white" alt="X에서 개발자 팔로우하기" /></a>
  <a href="#archify-지원하기"><img src="https://img.shields.io/badge/Support-E2500E?style=for-the-badge" alt="Support Archify" /></a>
</p>

<p align="center"><a href="#sponsors"><strong>❤️ 파트너 및 후원사 · Devin · Modelflare · OpenLux · Yuzuapi</strong></a></p>

## Archify 살펴보기

<!-- archify-launch-video -->

https://github.com/user-attachments/assets/6a0d6637-e3af-43af-a733-4b4b53da0542

**한 문장으로 저장소 전체를 그려 보세요.** 60초 영상에서 저장소 구조를 파악하고, 아키텍처 다이어그램에 진단 결과를 표시하고, 실제 PR의 변경 사항을 설명한 뒤 영상으로 내보내는 과정을 볼 수 있습니다. [인터랙티브 예제 보기 ↗](https://archify.si/gallery) · [데모 PR 살펴보기 ↗](https://github.com/tt-a1i/pr-lens-demo/pull/5)

<a id="sponsors"></a>

## ❤️ 후원사

<table>
<tr>
<td align="center" valign="top">
  <a href="https://devin.ai"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/sponsors/Devin_Primary_Logo_Light.svg" />
    <img src="docs/assets/sponsors/Devin_Primary_Logo.svg" alt="Devin" width="320" />
  </picture></a><br/>
  Archify 개발과 자동 PR 리뷰에 Devin을 많이 활용하고 있습니다. 더 많은 개발자가 Devin을 알 수 있도록 자발적으로 소개합니다.<br/><br/>
  <strong><a href="https://devin.ai">Devin 살펴보기 →</a></strong>
</td>
</tr>
</table>

<table>
<tr>
<td colspan="2" align="center" valign="middle"><a href="https://modelflare.dev/ko/sign-up?utm_source=github&amp;utm_campaign=archify"><img src="docs/assets/sponsors/modelflare-banner-ko.png" alt="Modelflare" width="660" /></a><br/><strong><a href="https://modelflare.dev/ko/sign-up?utm_source=github&amp;utm_campaign=archify">Modelflare: 성능은 그대로, 비용 부담은 가볍게. 세계 최고 수준의 AI 모델을 하나의 API로 이용하세요.</a></strong><br/><br/>Modelflare는 미국 법인 Havenbyte LLC가 운영하는 안정적인 AI 게이트웨이입니다. GPT, Claude, Gemini, Grok뿐 아니라 이미지·영상 생성 모델까지, 80종 이상의 모델을 한곳에서 이용할 수 있습니다. 전 세계 기업의 제휴 및 도입 문의를 환영합니다.<br/><br/><strong>캐시 적중률 보장:</strong> OpenAI의 가격 우선·안정형·프리미엄 일부 그룹에서는 그룹에 따라 일일 캐시 적중률을 65%, 75%, 85% 중 하나로 보장합니다. 보장 대상 요청의 캐시 적중률이 기준에 못 미치면 차액을 보상해 드립니다. 정산이 끝나면 사용량 대시보드에서 확인할 수 있습니다.<br/><br/><strong>특가 혜택:</strong> 한 번에 US$20를 충전하면 요금 배율 0.015배가 적용되는 GPT 특가 그룹을, 한 번에 US$50를 충전하면 요금 배율 0.1배가 적용되는 Claude 특가 그룹을 이용할 수 있습니다. 아래 전용 링크로 가입하면 US$0.25 상당의 크레딧을 받을 수 있습니다.<br/><br/><a href="https://modelflare.dev/ko/sign-up?utm_source=github&amp;utm_campaign=archify">Modelflare 시작하기 →</a></td>
</tr>
<tr>
<td align="center" width="240"><a href="https://www.openlux.ai/register?channel=c_qdvanbpc"><img src="docs/assets/sponsors/openlux-logo.png" alt="OpenLux" width="200" /></a><br/><strong><a href="https://www.openlux.ai/register?channel=c_qdvanbpc">OpenLux</a></strong></td>
<td>Archify를 후원해 주신 OpenLux에 감사드립니다. OpenLux는 여러 회사의 AI 모델을 한곳에서 사용할 수 있는 기업용 플랫폼으로, 기술 지원을 제공합니다. Claude, OpenAI, Gemini 모델의 기본 요금은 각각 공식 요금의 최저 8.82%, 4%, 8%입니다.<br/><br/>Archify 추천 링크로 가입하면 크레딧을 충전할 때 최대 7.5%를 할인받을 수 있습니다.<br/><br/><a href="https://www.openlux.ai/register?channel=c_qdvanbpc">OpenLux 시작하기 →</a></td>
</tr>
<tr>
<td align="center" width="240"><a href="https://yuzuapi.com/auth.html?ref=TB69UI5JJ0CF"><picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/sponsors/yuzuapi-logo-dark.svg" />
  <img src="docs/assets/sponsors/yuzuapi-logo-light.svg" alt="Yuzuapi 柚子API" width="200" />
</picture></a><br/><strong><a href="https://yuzuapi.com/auth.html?ref=TB69UI5JJ0CF">Yuzuapi</a></strong></td>
<td>Yuzu API는 개발자를 위한 API 중계 서비스입니다. 모델별로 24시간 연결 상태를 보여 주고 요청별 추적과 문제 해결 가이드를 제공합니다. Claude는 공식 요금의 0.2배부터, Codex는 0.1배부터 사용량에 따라 과금됩니다. Archify를 통해 가입하면 US$0.5 상당의 체험 크레딧을 받을 수 있습니다.<br/><br/><a href="https://yuzuapi.com/auth.html?ref=TB69UI5JJ0CF">Yuzuapi 시작하기 →</a></td>
</tr>
</table>

> Archify 후원을 원하시나요? [이메일로 문의해 주세요.](mailto:2801884530@qq.com)

<a id="start"></a>

### 설치한 뒤 아이디어 설명하기

Cursor, Claude Code, Codex CLI, OpenCode에서 사용할 수 있습니다. 다른 환경은 [설치 옵션](#설치-옵션)을 확인하세요.

**AI 에이전트에게 맡기기.** 다음 문장을 그대로 붙여 넣으세요.

```text
Install Archify for me by reading https://raw.githubusercontent.com/tt-a1i/archify/main/llms.txt
```

에이전트에게 다음과 같이 요청하세요.

```text
Archify로 웹 요청을 다이어그램으로 그려 줘. 브라우저가 API를 호출하고,
API는 Redis를 확인해. 캐시 미스면 PostgreSQL을 조회하고 캐시를 채워 줘.
```

그다음 “인증 추가해 줘”, “캐시 미스 경로를 강조해 줘”, “라이트 테마로 바꿔 줘”처럼 이어서 다듬을 수 있습니다. 저장소 없이 설명만으로 시작할 수도 있고, 코드 근거가 필요하면 에이전트에게 저장소를 분석하게 할 수도 있습니다.

[에이전트 선택하기](https://archify.si/start?agent=cursor&type=architecture) · [설치 및 업데이트 확인](#빠른-시작) · [에이전트와 다이어그램 만들고 검증하기](https://archify.si/agent-diagrams) · [Mermaid, draw.io, D2, Archify 비교](https://archify.si/compare) · [캐시 미스 시퀀스 예제](https://archify.si/cases/cache-miss-flow)

## 질문하면 한 페이지로 답합니다

모든 답이 다이어그램 한 장은 아닙니다. 에이전트에게 한 페이지로 답해 달라고 하면 Archify가 **explainer**를 만듭니다. 결론을 먼저 보여 주고, 질문마다 패널을 나누어 표, 단계, 차트, 코드, 검증된 다이어그램으로 이유를 설명합니다.

[![explainer 예시: 결론이 먼저 나오고, 단계가 설명하는 시퀀스 다이어그램 옆에 나란히 놓입니다](docs/assets/explainer-tls-en.png)](https://archify.si/cases/explainer/tls-first-visit.html)

- **결론 먼저.** 답과 이유가 앞에 오고, 패널마다 질문 하나에 답합니다.
- **글과 그림이 함께 설명합니다.** 단계는 설명하는 다이어그램 옆에 놓이고, 읽는 단계에 맞춰 해당 부분이 강조됩니다. 노드를 클릭하면 전체 인터랙티브 뷰가 열립니다.
- **확인할 수 있습니다.** 주장에는 번호가 붙은 출처가 있고, 저장소 발췌는 특정 커밋에 고정되어 소스 카드로 열립니다.
- **공유하기 쉽습니다.** HTML 파일 하나에 네 가지 스타일과 라이트·다크 테마가 들어 있습니다. PNG, WebP, JPG 긴 이미지나 PDF로 내보낼 수 있고, 어느 패널이든 후속 질문을 만들어 에이전트가 그 패널만 고치게 할 수 있습니다.

```text
Archify로 한 페이지로 답해 줘: API P99가 80 ms에서 600 ms로 올랐는데
평균은 거의 그대로야. 원인은 무엇이고 어떻게 조사해야 해?
```

기본값인 `offer` 모드에서는 먼저 채팅으로 답합니다. 복잡한 절차, 문제 진단 결과, 선택지 비교, 테스트 보고서 등은 한 페이지로 정리하자고 제안할 수 있으며, 제안은 대화당 한 번만 합니다. “한 페이지로 정리해 줘”라고 요청하면 바로 만들어 줍니다.

모드를 바꾸려면 에이전트에게 말하거나 전역 규칙 파일(`~/.codex/AGENTS.md`, `~/.claude/CLAUDE.md` 등)에 한 줄을 추가하세요. `[archify explainer: on-demand]`는 제안을 끄고 요청할 때만 페이지를 만듭니다. `[archify explainer: proactive]`는 조건에 맞는 복잡한 답변을 자동으로 페이지로 만들고, `[archify explainer: always-on]`은 조건에 맞고 결론이 있는 답변마다 짧은 페이지를 붙입니다. 설정 줄을 지우면 `offer`로 돌아갑니다.

라이브 예시: [처음 HTTPS 접속(영어)](https://archify.si/cases/explainer/tls-first-visit.html) · [P99 지연(중국어)](https://archify.si/cases/explainer/p99-tail-latency.html) · [저장소에서 읽은 Archify finalize(중국어)](https://archify.si/cases/explainer/finalize-delivery.html) · [첫 임대 체크리스트(중국어)](https://archify.si/cases/explainer/first-rental.html)

## 무엇을 보여줄 수 있나요?

| 에이전트 워크플로 설명 | 캐시 미스 추적 | 서비스 관계 탐색 |
|---|---|---|
| [![플래너가 시작하는 모든 작업을 추적한 에이전트 워크플로](docs/assets/archify-demo-reach.png)](https://archify.si/gallery/artifacts/agent-tool-call.workflow.html?theme=dark&present=1#focus=planner&reach=downstream) | [![웹 앱부터 Postgres까지의 캐시 미스 경로](docs/assets/archify-demo-route.png)](https://archify.si/gallery/artifacts/cache-miss.sequence.html?theme=dark&present=1#route=web~db) | [![백엔드와 데이터베이스 역할을 비교한 운영 환경 아키텍처](docs/assets/archify-demo-lens.png)](https://archify.si/gallery/artifacts/production-deployment.architecture.html?theme=dark&present=1#lens=backend~database) |
| 한 단계 이후의 흐름을 모두 따라갑니다. | 웹 앱부터 데이터베이스까지의 경로를 강조합니다. | 작성된 백엔드와 데이터베이스 연결에 집중합니다. |

[Proof Lab](https://archify.si/gallery)에는 시나리오 16개의 JSON 소스와 144개 항목의 검증 결과가 있습니다.

### 실제 저장소 이해하기

<sub>코드에서 다이어그램으로 · 소스 코드에 근거한 시스템 지도</sub>

[![공개 저장소 mco-org/mco에서 생성한 MCO 런타임 아키텍처](docs/assets/mco-runtime-share-card.png)](https://archify.si/cases/mco-runtime.architecture.html?theme=dark&present=1)

Archify가 [`mco-org/mco`](https://github.com/mco-org/mco)의 `9f1a1cf` 커밋에서 코드 흐름을 추적해 이 지도를 만들고 검증했습니다. **[지도 열기 ↗](https://archify.si/cases/mco-runtime.architecture.html?theme=dark&present=1)** · [MCO 사례](https://archify.si/cases/mco-runtime) · [Dify 플러그인 샌드박스 사례](https://archify.si/cases/dify-plugin-sandbox) · [라우터에서 하류로 추적하기 ↗](https://archify.si/cases/mco-runtime.architecture.html?theme=dark#focus=router&reach=downstream) · [원본 JSON](docs/cases/mco-runtime.architecture.json)

### 저장소 진단하기

<sub>CODE ANALYSIS · Skill에 내장</sub>

| 의존성 별 지도 | 같은 분석의 3D 모델 |
|---|---|
| [![Atlas 별 지도: 모듈이 원을 따라 놓이고 파일 의존성이 그 안을 가로지르며, 사이드 패널에 발견 사항과 결합도가 표시됨](docs/assets/code-analysis-views/atlas.png)](archify/modules/code-analysis/docs/USAGE.md) | [![Atlas 3D: 가장 많이 의존되는 모듈이 줄기가 되고, 다른 모듈은 의존 계층 높이에서 가지를 뻗음](docs/assets/code-analysis-views/atlas-3d.png)](archify/modules/code-analysis/docs/USAGE.md) |

**아키텍처 진단**은 저장소를 읽고 코드가 실제로 어떻게 연결되어 있는지 보여줍니다. 순환 의존성, 결합이 지나친 모듈, 복잡도 핫스팟, 레이어 규칙 위반을 근거 소스 링크와 에이전트에게 그대로 넘길 수 있는 수정 작업과 함께 보여줍니다. 아키텍처 다이어그램과 함께 쓰면 각 컴포넌트에 문제 개수가 표시됩니다. JS/TS, Python, Java, Kotlin, Go, Rust, C, C++를 지원하며 오프라인 HTML 보고서를 만들 수 있습니다. Kotlin에서는 의존성, 복잡도, 어휘 분석으로 찾은 호출 후보를 확인할 수 있습니다. 소스 코드 질문, 중복 탐지, 필수 도구는 [언어별 지원 표](archify/modules/code-analysis/docs/LANGUAGE-REFERENCE.md#capability-matrix)를 참고하세요.

```text
Use archify Code Analysis on this repository: show module coupling, dependency cycles and hotspots.
```

[Code Analysis 가이드](archify/modules/code-analysis/docs/USAGE.md)

### 스토리나 PR로 설명하기

<sub>STORY · PR 워크스루</sub>

- **Story 영상과 슬라이드.** 타임라인과 자막을 추가한 뒤 **Export → Story video**로 1080p 영상(WebM 또는 MP4, 기본 60 fps)을 내보낼 수 있습니다. 여러 다이어그램을 한 무대에서 재생할 수도 있습니다. CLI의 `story video`는 정수 프레임 속도(`--fps 1..120`)를 지원하며 `archify story pptx`는 편집 가능한 PowerPoint 파일(`.pptx`)을 만듭니다. [Story 작성 가이드](archify/references/story-authoring.md)
- **PR 워크스루와 CI 변경 감지.** 에이전트가 PR이나 브랜치의 변경 사항을 표시한 다이어그램을 로컬에서 만듭니다. 승인을 받으면 GitHub PR에는 라이트와 다크 테마 SVG를 모두, GitLab MR에는 다이어그램당 한 테마의 SVG를 첨부할 수 있습니다. `archify-pr` Skill은 실질적인 변경이 있을 때 워크스루를 제안합니다. GitHub Actions에서는 [`archify-action`](integrations/github-action/action.yml)의 `fail-on-drift`로 차이가 생기면 검사를 실패 처리하고, 같은 PR 댓글에 최신 결과를 반영할 수 있습니다. [PR 리뷰](archify/references/pr-review.md)

```text
Use archify to add a guided story to this diagram and export it as a video.
```

### 커뮤니티가 다이어그램을 활용하는 방법

<sub>커뮤니티 이야기 · 사용자가 직접 공유한 사례</sub>

**다이어그램을 만든 뒤에도 원하는 기능을 더할 수 있습니다.** Archify는 오픈 소스이고, 결과물은 독립형 HTML입니다. 에이전트에게 필요한 링크나 상호작용을 추가해 달라고 요청해 보세요. 팀 협업과 여행 계획부터 법률 인용 확인, 계약서 검토, 장애 회고까지 다양한 사례가 있습니다.

한 사용자는 손으로 그린 멀티 에이전트 아키텍처를 인터랙티브 다이어그램으로 바꾸고, 대화를 통해 Kimi 실행 풀을 추가했습니다. 다른 사용자는 에이전트에게 프로젝트를 읽게 한 뒤 생성된 아키텍처를 Feishu나 DingTalk로 가져가 팀원들과 논의했습니다.

상하이 CityWalk 가이드를 4일 일정으로 만든 사례도 있습니다. 날짜를 바꾸고 장소를 선택하면 Amap, 샤오훙수, 다중뎬핑으로 이동할 수 있습니다. 도착 확인과 장소별 메모는 작성자가 여행 중에 쓰려고 이 일정표에 직접 추가한 기능입니다.

[![커뮤니티 사용자가 만든 4일간의 상하이 CityWalk 일정표](docs/assets/community/shanghai-citywalk.png)](https://archify.si/cases/community/shanghai-citywalk.html)

**[▶ 상하이 CityWalk 체험하기](https://archify.si/cases/community/shanghai-citywalk.html)** · D1부터 D4까지 날짜를 바꾸고 장소를 눌러 보세요.

### HTML 파일을 내려받아 탐색하기

브라우저에서 파일을 열면 Archify를 설치하지 않아도 노드의 상세 정보와 경로를 살펴볼 수 있습니다. HTML 파일을 다른 사람에게 보내면 상대방도 같은 기능을 쓸 수 있습니다. 외부 웹사이트와 지도 링크를 열 때는 인터넷 연결이 필요합니다.

**[상하이 CityWalk 열기 ↗](https://archify.si/cases/community/shanghai-citywalk.html)** · **[HTML 내려받기 ↓](https://github.com/tt-a1i/archify/raw/refs/heads/main/docs/cases/community/shanghai-citywalk.html)**

<sub>시간과 장소 정보는 작성자가 공유한 원래 일정에 따른 것입니다.</sub>

## 커뮤니티와 언론의 반응

- **GitHub Trending 전체 언어 주간 저장소 순위 1위.** [2026년 9월 1일 개발자가 공개한 순위 화면](https://x.com/t20000622yy/status/2094656813576880285)에서 전체 언어와 “This week” 필터를 확인할 수 있습니다.
- **QbitAI의 프로젝트 소개와 인터뷰.** [프로젝트 소개](https://www.qbitai.com/2026/09/482469.html) · [개발자 이야기](https://www.qbitai.com/2026/09/488519.html)
- **개발자 커뮤니티에 소개된 사례.** [midudev의 게시물](https://x.com/midudev/status/2094425974406320207)

## 미리 보기

<details>
<summary>테마, 내보내기, 공유 카드</summary>

같은 다이어그램을 클릭 한 번으로 다크 테마와 라이트 테마 사이에서 전환할 수 있습니다.

| 다크 | 라이트 |
|---|---|
| ![다크 테마](docs/assets/archify-dark.png) | ![라이트 테마](docs/assets/archify-light.png) |

Export 메뉴에서 PNG를 클립보드에 복사하거나 이미지와 영상을 내려받으세요.

![내보내기 메뉴](docs/assets/archify-menu.png)

경로를 추적한 뒤 **Export → Route Share Card**를 선택하면 전체 다이어그램 위에 해당 경로를 강조한 1200×630 PNG가 저장됩니다.

![전체 아키텍처 위에 Users에서 API Server까지의 경로를 강조한 Route Share Card](docs/assets/archify-route-share-card.png)

`Upstream` 또는 `Downstream`을 추적한 뒤 **Export → Reach Share Card**를 선택하면 다이어그램에 명시된 연결 범위가 그대로 담깁니다. 실제 실행 시의 영향 범위를 추정하지는 않습니다.

![MCO Command Router에서 하류로 이어지는 관계를 보여 주는 Reach Share Card](docs/assets/mco-runtime-reach-share-card.png)

[`examples/web-app.html`](examples/web-app.html)을 로컬에서 열어 Viewer의 모든 기능을 사용해 보세요.

</details>

## 빠른 시작

**현재 안정 버전:** `v3.5.0`. [변경 이력](CHANGELOG.md#350--2026-12-27)을 확인하세요.

### 1. 설치

**AI 에이전트에게 맡기기**

다음 문장을 그대로 붙여 넣으세요.

```text
Install Archify for me by reading https://raw.githubusercontent.com/tt-a1i/archify/main/llms.txt
```

확인 없이 설치할 수도 있습니다. 대상 에이전트마다 `--agent`를 한 번씩 지정하세요. 선택할 수 있는 값은 `cursor`, `codex`, `claude-code`, `opencode`, `github-copilot`, `devin`입니다. `--copy`는 심볼릭 링크 대신 파일을 복사합니다.

Cursor에만 설치하려면 다음 명령을 사용하세요.

```bash
npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent cursor --global --copy --yes
```

나열된 모든 에이전트가 필요할 때만 다음 명령을 사용하세요. 네이티브 Windows에서는 Devin을 `--global` 없이 별도로 설치하세요.

```bash
npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent cursor --agent codex --agent claude-code --agent opencode --agent github-copilot --agent devin --global --copy --yes
```

기본 설치에는 PR 리뷰를 돕는 `archify-pr` Skill이 포함됩니다. 문서나 잠금 파일 수정, 서식 정리처럼 작은 변경은 건너뜁니다. PR을 준비할 때 코드에 실질적인 변경이 있으면 다이어그램을 제안합니다. 에이전트 전역 규칙 파일에 `[archify pr: on-demand]`를 추가하면 제안을 끌 수 있습니다. `/archify`만 남기려면 `npx -y skills@latest remove archify-pr --agent cursor --global --yes`로 `archify-pr`을 제거하세요. 프로젝트에만 설치한 경우에는 `--global`을 생략합니다. 이미 `/archify`만 설치되어 있다면 `npx -y skills@latest add https://archify.si --skill archify-pr --agent cursor --global --copy --yes`로 `archify-pr`을 추가하세요.

<details>
<summary>다른 설치 방법과 업데이트 확인 동작</summary>

설치 없이 한 번 사용해 볼 수도 있습니다.

```bash
npx skills use tt-a1i/archify@archify --agent codex
```

[DSH 커뮤니티 플러그인](integrations/deepseek-harness/README.md)을 사용하려면 `dsh plugin --profile web add @tt-a1i/archify-dsh@1.3.0`을 실행하세요.

[에이전트 선택 페이지](https://archify.si/start?agent=cursor&type=architecture)에서 `cursor`, `codex`, `claude-code`, `opencode`, `github-copilot`, `devin` 중 하나를 선택할 수 있습니다.

Archify는 업데이트 알림을 위해 정해진 주소에서 안정 버전 매니페스트를 GET 요청으로 확인합니다. 검사에 성공하면 약 24시간(±20%) 뒤에 다시 확인합니다. 실패한 경우 계속 사용 중이면 6시간 뒤에, 다시 실패하면 24시간 뒤에 재시도합니다. 서버에는 IP 주소와 요청 시각 같은 일반 HTTP 메타데이터만 전달됩니다. 버전, 에이전트, 프로젝트 데이터, 프롬프트, 계정·기기 ID, ETag는 전송하지 않습니다.

업데이트 여부와 시점은 사용자가 결정합니다. Archify가 자동으로 업데이트를 내려받거나 설치하지 않습니다. `ARCHIFY_UPDATE_CHECK_DISABLED=1`을 설정하면 네트워크 요청과 알림 상태 저장을 모두 끌 수 있습니다. 느린 확인은 백그라운드에서 완료되어 다음 전달 시 알림을 표시할 수 있습니다. 업데이트가 확인되면 공간이 충분한 넓은 다이어그램의 상단 바에 닫을 수 있는 알림을 표시하고, 그 외에는 푸터에 표시합니다. 알림은 오프라인으로 작동하며 네트워크 요청을 보내지 않습니다. Agent용 업데이트 프롬프트를 한 번에 복사하는 버튼과 릴리스 노트 링크가 있습니다. `--no-update-notice`를 전달하거나 `ARCHIFY_UPDATE_NOTICE_DISABLED=1`을 설정하면 페이지가 바뀌지 않습니다.

</details>

### 업데이트 소식 받기

- GitHub 저장소 상단의 **Watch → Custom → Releases**를 선택하면 새 릴리스 알림을 받습니다. Star를 눌러도 릴리스 알림은 구독되지 않습니다.
- [릴리스 노트에서 변경 사항 확인하기](https://github.com/tt-a1i/archify/releases) · [피드 리더로 구독하기](https://github.com/tt-a1i/archify/releases.atom)

업데이트 확인 기능이 있는 버전에서는 다이어그램을 전달할 때도 새 안정 버전 소식을 받을 수 있습니다. 이 기능이 없는 이전 버전은 직접 업데이트해야 합니다. 새 버전은 사용자가 원할 때만 설치합니다.

### 2. 설명으로 시작하기 — 저장소는 필요하지 않습니다

```text
Archify로 그려 줘: Browser -> API -> Redis cache -> PostgreSQL fallback.
```

소스 코드에 근거한 그림이 필요하면 저장소를 열고 이렇게 요청하세요.

```text
이 저장소를 분석한 뒤 Archify로 높은 수준의 런타임 아키텍처 다이어그램을 만들어 줘.
핵심 구성 요소 8~12개, 주요 경로, 외부 의존성, 신뢰 경계를 보여 줘.
연결선을 더 늘리는 대신 보조 세부 정보는 카드에 넣어 줘.
```

[저장소에서 다이어그램을 만들 때](archify/references/repository-authoring.md)는 `draft`가 커밋된 소스 코드에서 근거를 발췌해 `EVIDENCE.md`에 저장합니다. 에이전트는 근거를 확인한 뒤 `build --session <file> --patch patch.json`으로 다이어그램을 생성하고 검증합니다.

Archify에 내장된 **아키텍처 진단**은 저장소의 의존성을 방사형 별 지도와 회전할 수 있는 3D 모델로 보여줍니다. 기존 아키텍처 다이어그램의 구성 요소별로 발견 사항의 개수를 표시하며, 순환 의존성이나 다이어그램에 빠진 의존성을 선택하면 관련 소스 코드를 확인할 수 있습니다. 저장소에서 아키텍처 다이어그램을 만들 때 분석 가능한 소스가 있으면 Archify가 요약 끝에 진단 기능을 소개합니다. 일부 다이어그램에는 설명을 여는 **Code Analysis** 버튼도 표시됩니다. 진단은 사용자가 동의할 때만 시작합니다. 자세한 내용은 [Code Analysis 사용 가이드](archify/modules/code-analysis/docs/USAGE.md)를 참고하세요.

```text
Use archify Code Analysis on this repository: show module coupling, dependency cycles and hotspots.
```

### 3. 대화로 다듬기

`Redis 추가`, `인증을 왼쪽으로 이동`, `롤백 경로 강조`처럼 구체적인 요청을 이어 가세요. Archify는 원하는 부분만 다시 수정할 수 있도록 타입 정보가 담긴 원본 JSON을 유지합니다.

## DeepSeek Harness에서 사용해 보기

<p align="center"><a href="integrations/deepseek-harness/README.md"><img src="docs/assets/archify-dsh-lockup.svg" alt="Archify × DSH" width="440" /></a></p>

Archify는 커뮤니티 플러그인 **`@tt-a1i/archify-dsh`**를 통해 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)(DSH)에서도 동작합니다. 1.3.0은 Archify 3.5.0과 함께 `archify-pr` Skill을 포함하므로, 명령 하나로 dsh 세션에서 다이어그램, PR 변경 시각화, 한 페이지 답변, 코드 분석을 사용할 수 있습니다.

```bash
dsh plugin --profile web add @tt-a1i/archify-dsh@1.3.0
```

그다음 `Use the archify skill to map this repository's runtime architecture.`라고 요청하세요.

<p align="center"><a href="integrations/deepseek-harness/README.md#install"><img src="https://img.shields.io/badge/Archify_%C3%97_DSH_%EC%82%AC%EC%9A%A9%ED%95%B4_%EB%B3%B4%EA%B8%B0-%EC%84%A4%EC%B9%98_%EA%B0%80%EC%9D%B4%EB%93%9C_%E2%86%92-0856F5?style=for-the-badge" alt="Archify × DSH 사용해 보기: 설치 가이드" /></a></p>

<sub>개발자 프리뷰 `@deepseek-ai/dsh@0.4.0-rc.2`용 커뮤니티 통합입니다. 어댑터 Node: `^22.19.0 || >=24.0.0`, DSH 호스트 Node: `^24.22.3 || >=26.13.1`(Node 22 릴리스 게이트 통과). DeepSeek 공식 제품이 아닙니다. 호환 범위, 업그레이드, 제거는 [설치 가이드](integrations/deepseek-harness/README.md)를 참고하세요.</sub>

## 적합한 다이어그램 고르기

<details>
<summary>다이어그램 10가지와 아키텍처 비교, 활용 예시</summary>

| 유형 | 적합한 경우 | 요청에 포함할 내용 |
|---|---|---|
| **Architecture** | 구성 요소, 서비스, 저장소, 경계 | 범위, 핵심 구성 요소, 주요 경로 |
| **Workflow** | CI/CD, 승인, 도구 호출, 운영 절차 | 참여자, 순서, 분기, 예외 |
| **Sequence** | API 호출, 캐시 대체, 인증, 비동기 추적 | 호출자, 수신자, 응답, 시간 |
| **Data Flow** | 파이프라인, 계보, PII, 소비자 | 소스, 변환, 저장소, 경계 |
| **Lifecycle** | 상태, 재시도, 대기, 종료 결과 | 상태, 이벤트, 재시도와 취소 경로 |
| **ERD** | 데이터베이스 스키마: 테이블, 열, 키, 카디널리티 | 테이블, 타입이 포함된 모든 열, 기본/외래/고유 키, 관계 카디널리티 |
| **Class** | 클래스, 인터페이스, 주요 멤버, 타입 관계 | 타입, 주요 멤버, 상속과 인터페이스 구현, 합성과 의존성 |
| **Tree** | 단일 부모 계층 구조: 저장소, 모듈, 기능 분해 | 루트, 계층, 각 분기의 내용 |
| **Timeline** | 사건 검토, 릴리스 기록처럼 일어난 시점과 순서 | 시간대가 포함된 시점, 이벤트, 출처별 레인, 시간이 관측값인지 예시인지 |
| **Waterfall** | 한 번의 요청 또는 에이전트 실행에서 시간이 쓰인 곳 | 스팬, 시작 시각과 소요 시간, 중첩 관계, 소요 시간이 실측값인지 예시인지 |

Architecture에서 `deployment-ownership` 프로필을 직접 선택하면 담당자, 리전 배치, 비공개 데이터베이스 범위, 경계를 넘는 연결의 이름이 모두 명시되어야 검증을 통과합니다. 실행 중인 인프라를 조회하지 않습니다. [배포 검증 예시](https://archify.si/gallery#proof-deployment-ownership)를 확인하세요.

설계나 PR을 리뷰할 때는 Architecture Delta로 검증된 Before / Delta / After 스냅샷을 비교하고 기계가 읽을 수 있는 검증 기록을 받을 수 있습니다. 작성자가 표시한 변경을 선택하거나 Viewer에서 Review를 한 번 재생하세요. 영향 범위, 위험, 병합 안전성은 추정하지 않습니다.

`node archify/bin/archify.mjs compare architecture base.json head.json architecture-delta.html --json`

[![추가, 삭제, 수정, 이동한 항목을 보여 주는 Architecture Delta](docs/assets/architecture-delta-proof.jpg)](examples/checkout-platform-delta.html)

어떤 유형이 맞는지 모르겠다면 [인터랙티브 시나리오 가이드](https://archify.si/guide)를 보거나 CLI에 물어보세요.

```bash
node archify/bin/archify.mjs guide "Show an API request with Redis cache miss"
node archify/bin/archify.mjs guide "Kafka 토픽, 컨슈머 그룹, 재처리, DLQ를 지도처럼 보여 줘" --json
```

Workflow에서는 여러 참여자의 레인을 가로지르는 정상 처리 경로를 따라갈 수 있습니다.

![워크플로 예시](docs/assets/archify-workflow.png)

Sequence는 한 상호작용을 시간 순서대로 보여 줍니다.

![시퀀스 예시](docs/assets/archify-sequence.png)

Data Flow는 데이터 이동 경로와 민감한 데이터가 경계를 넘는 지점을 표시합니다.

![데이터 흐름 예시](docs/assets/archify-dataflow.png)

Lifecycle은 진행, 대기, 재시도, 종료 상태를 구분합니다.

![수명 주기 예시](docs/assets/archify-lifecycle.png)

3.1에서 추가된 ERD는 테이블과 모든 열, 키, 관계의 카디널리티를 함께 보여 줍니다.

![고객, 주문, 결제, 재고, 상품, 주문 항목 테이블을 도메인별로 묶은 주문 관리 ERD](docs/assets/archify-erd.png)

Class는 인터페이스와 주요 멤버, 이를 구현하거나 참조하는 타입을 보여 줍니다.

![OrderService가 참조하는 PaymentGateway 인터페이스를 카드와 지갑 게이트웨이가 구현하는 클래스 예시](docs/assets/archify-class.png)

Tree는 각 항목이 하나의 부모를 갖는 계층 구조에 적합합니다.

![결제 플랫폼을 주문, 결제, 운영 기능으로 나눈 트리 예시](docs/assets/archify-tree.png)

Timeline은 출처별로 레인을 나누고 실제 시간 간격에 비례해 사건을 배치합니다.

![배포, 모니터링, 장애 대응을 같은 시간 축에 표시한 결제 장애 예시](docs/assets/archify-timeline.png)

Waterfall은 서로 겹치거나 중첩된 작업에 각각 얼마나 시간이 걸렸는지 보여 줍니다.

![재고 조회와 할인 계산이 동시에 실행되는 결제 요청의 예시 소요 시간](docs/assets/archify-waterfall.png)

인터랙티브 예시 · [`ERD`](https://archify.si/gallery/artifacts/orders.erd.html) · [`Class`](https://archify.si/gallery/artifacts/payments.class.html) · [`Tree`](https://archify.si/gallery/artifacts/payment-platform.tree.html) · [`Timeline`](https://archify.si/gallery/artifacts/payment-incident.timeline.html) · [`Waterfall`](https://archify.si/gallery/artifacts/checkout-request.waterfall.html)

Timeline과 Waterfall의 시간은 설명을 위한 예시입니다. 로그나 트레이스에서 얻은 시각과 소요 시간만 실측값으로 취급하세요.

아키텍처 예시 · [웹 앱](examples/web-app.html) · [Archify 파이프라인](examples/archify-repo.html) · [그리드 배치](examples/archify-repo-grid.html) · [데스크톱 에이전트](examples/maka-architecture.html)

</details>

## Archify를 선택하는 이유

| 구조 이해하기 | 흐름 따라가기 |
|---|---|
| 코드 또는 설명에서 구성 요소, 워크플로, 관계를 지도화합니다. | 노드를 탐색하고 경로를 따르며 현재 뷰를 링크로 공유합니다. |
| **원하는 방식으로 확장** | **결과 공유** |
| 편집 가능한 소스를 유지하고 오픈 소스 코드 또는 생성 HTML에 기능을 더할 수 있습니다. | 독립형 HTML을 공유하거나 이미지, 동영상, 공유 카드를 내보냅니다. |

<details>
<summary>다이어그램 생성과 검증 원리</summary>

- **배치와 경로 설정.** 에이전트가 계층, 간격, 경로, 강조할 부분을 정합니다. 아키텍처에서 `layout.mode: "auto"`를 선택하면 구성 요소의 관계에 따라 위치를 계산하고 직접 지정한 위치와 경로는 고정합니다. 여러 화살표가 한 지점에 겹치지 않도록 자동 연결점을 분산합니다. 입력이 같으면 연결점도 항상 같은 위치에 놓입니다.
- **타입이 있는 JSON 중간 표현(IR).** 렌더러를 사용하는 각 모드에는 스키마와 결과를 재현할 수 있는 소스가 있습니다.
- **Showcase 검증.** 스키마, 레이아웃, HTML/SVG, 경로와 라벨 여유 공간을 검사합니다.
- **실패 시 수정 안내.** `validate --json`과 `deliver --json`은 규칙 코드, 정확한 대상, 측정 근거, 지원하는 수정 방법을 반환합니다.
- **마지막으로 검증된 미리 보기.** 데스크톱에서 JSON 파일 하나를 감시하다가 새 버전이 모든 검사를 통과하면 갱신합니다. 저장이 덜 됐거나 오류가 있으면 이전 결과를 유지합니다.
- **작성한 관계에 근거한 탐색.** 포커스, 상류·하류 추적, 경로, 역할 비교, 스토리는 명시된 노드와 연결을 사용합니다. 실행 시 영향을 추정하지 않습니다.
- **소스 근거.** 소스와 연결된 노드의 접근성 레이블에는 참조 개수가 표시됩니다. 노드에 포커스를 맞추면 Passport에서 Git으로 검증한 경로와 지정된 커밋의 줄 범위를 확인할 수 있습니다.
- **공유하기 쉬운 결과물.** 기본 출력은 하나의 HTML 파일입니다. 다이어그램 전체를 내보낼 때는 임시 컨트롤과 선택 표시가 빠집니다.

</details>

## 동작 방식

<details>
<summary>생성, 검증, 미리 보기, 전달 과정</summary>

| 단계 | 수행 내용 |
|---|---|
| **Generate** | 에이전트가 설명을 바탕으로 타입이 있는 JSON 중간 표현(IR)을 만듭니다. |
| **Validate** | 내장 검증기와 레이아웃 규칙이 소스를 검사하고, 실패 시 정확한 수정 대상을 기계가 읽을 수 있는 JSON으로 알려 줍니다. |
| **Preview(선택 사항)** | 로컬에서 소스 파일 하나를 감시하고 검증된 수정본만 다시 로드합니다. 검증에 실패하면 마지막으로 통과한 결과를 유지합니다. |
| **Deliver** | `deliver`가 검증된 HTML과 검증 기록을 저장합니다. 네이티브 다이어그램의 `finalize`는 이어서 해당 파일의 출처를 엄격히 검증하고 브라우저 검사를 실행합니다. |
| **Iterate** | 에이전트가 소스를 수정하면서 변경과 무관한 구조는 그대로 둡니다. |

```bash
cd archify
node bin/archify.mjs doctor
node bin/archify.mjs demo /tmp/archify-demo
node bin/archify.mjs guide "CI/CD 검사, 승인, 배포, 롤백을 보여 줘"
node bin/archify.mjs validate workflow examples/agent-tool-call.workflow.json --quality showcase --json
node bin/archify.mjs preview workflow examples/agent-tool-call.workflow.json /tmp/workflow.html --quality showcase
node bin/archify.mjs deliver workflow examples/agent-tool-call.workflow.json /tmp/workflow.html --quality showcase --open --json
```

`preview`는 필요할 때 직접 실행하는 데스크톱 미리 보기 모드입니다. `127.0.0.1`의 임의 포트에서 JSON 파일 하나를 감시합니다. 검증에 실패하면 마지막으로 통과한 결과를 유지하며 Ctrl-C로 종료합니다. 생성된 HTML에 별도 실행 코드를 추가하지 않습니다. 테스트하거나 URL을 직접 열려면 `--no-open`을 사용하세요.

`deliver --open`을 선택하면 파일을 저장한 뒤 한 번만 열기를 시도합니다. 자동으로 열지 못해도 전달은 성공한 상태로 유지됩니다. JSON은 표준 출력(stdout)에, 직접 열 수 있는 절대 경로는 표준 오류(stderr)에 표시됩니다.

검증에 실패해도 `validate --json`과 `deliver --json`은 JSON 객체 하나를 출력합니다. 편집 가능한 초안이라면 해당 항목의 `supportedFixes`를 확인해 수정하세요. 같은 문제가 두 번의 수정 후에도 남으면 측정값이나 명세를 확인한 뒤 한 번 더 시도하고 남은 문제를 보고합니다. [수정 횟수 제한](archify/references/delivery-contract.md#failed-finalize-and-candidate-repair)은 문제별로 적용됩니다. 육안 검토는 별도로 진행합니다.

다음은 한국어로 표시하고 `signal-flow` 프리셋으로 시작하는 설정입니다.

```json
{
  "meta": {
    "locale": "ko",
    "visual_preset": "signal-flow"
  }
}
```

`meta.locale`은 페이지 제목, 범례, 상태와 오류 메시지, 접근성 레이블, HTML/SVG의 `lang`에 적용됩니다. 직접 작성한 내용은 그대로 유지됩니다. Viewer는 `en`, `zh-CN`, `zh-TW`, `es`, `ko`, `ar`, `ru`, `th`, `ja`, `pt-BR` 등 10개 언어를 기본 지원합니다. `meta.translations`에서 메시지 키별로 번역을 지정하면 해당 문구만 바꿀 수 있습니다. 그 밖의 언어는 [번역 예시](archify/examples/locales/)를 참고해 전체 번역을 제공하세요. 번역이 없으면 영어로 표시하고 전환 사실을 알립니다.

`meta.animation`은 생략하세요. Viewer는 독자가 Live 설정을 저장한 경우를 제외하고 Still 모드로 열립니다. 이전 버전의 `trace`와 `none` 값도 허용하지만 시작 모드에는 영향을 주지 않습니다.

</details>

## 결과 탐색과 공유

`meta.visual_preset`으로 초기 스타일을 정하고 `S` 키로 **8가지 시각 프리셋**을 전환합니다. `classic`(기본값), `signal-flow`, `blueprint`, `editorial` 외에 손그림과 일러스트 느낌의 `sketch`, `pastel`, `playbook`, `notebook`이 있습니다. 아키텍처, 워크플로, 시퀀스, 데이터 흐름, 수명 주기 다이어그램에서는 **49개의 표시용 의미 아이콘**(숨김용 `none` 포함 총 50개 값)도 사용할 수 있습니다.

HTML을 단독으로 열고 **Shift+E**를 누르면 [Direct Edit](archify/references/viewer-runtime.md#presets-and-direct-edit)로 텍스트, 스타일, 노드 위치를 조정할 수 있습니다. Sequence, Timeline, Waterfall은 위치가 고정됩니다. **Done**을 클릭하기 전에 **`Ctrl`/`⌘` + `S`(Save)**를 눌러 편집한 독립형 HTML을 저장하세요(`archify preview` 덮어쓰기 저장, 지원 브라우저의 직접 파일 저장 또는 다운로드). **Done**만 누르면 현재 브라우저 세션에만 변경 사항이 유지되고 디스크 파일은 덮어쓰지 않습니다(`localStorage`를 쓸 수 있으면 브라우저 로컬 초안을 복구할 수 있습니다).

**Export → Excalidraw** 또는 CLI의 `export-excalidraw`로 편집 가능한 `.excalidraw` 파일을 오프라인에서 저장할 수 있습니다.

| 작업 | 조작 |
|---|---|
| 다이어그램 가이드 열기 | `?` |
| 노드 찾기와 포커스 | `/` |
| 작성된 상류/하류 관계 추적 | 노드 포커스 → `Upstream` / `Downstream` |
| 방향 경로 탐색 | `R` 또는 `PATH` |
| 역할 하나 또는 둘 비교 | `L` 또는 `LENS` |
| 개요 지도 열기 | `M` 또는 `MAP` |
| 프레젠테이션 모드 | `F` |
| 스토리가 있는 다이어그램에서 스토리 재생, 영상이나 편집 가능한 슬라이드 내보내기 | 모션 컨트롤 → `Story` · Export → `Story video` · CLI `archify story pptx` |
| Direct Edit에서 정렬 안내선 사용 및 편집한 HTML 저장(`Ctrl`/`⌘` + `S`) | Viewer 도구 모음 → `Edit` 또는 <kbd>Shift+E</kbd> |
| 시각 프리셋 전환, 테마 전환, 내보내기(`.excalidraw`, SVG, PNG, WebP, JPEG, WebM/MP4) | `S` / `T` / `E` |
| 확대/축소 및 초기화 | `+` / `-` / `0` |

안정적인 링크로 `#focus=<id>`, `#focus=<id>&reach=upstream|downstream`, `#relation=<id>`, `#route=<source>~<target>`, `#lens=<kind>~<kind>` 상태를 복원할 수 있습니다. Live는 일시 정지할 때까지 연결 흐름을 반복합니다. 개별 관계의 미리 보기는 일정 시간이 지나면 끝납니다. 모션은 `prefers-reduced-motion` 설정을 따르며 기본 내보내기 결과에는 포함되지 않습니다.

생성과 Viewer 동작에 관한 전체 명세는 [`archify/SKILL.md`](archify/SKILL.md)에 있습니다.

## 설치 옵션

직접 업로드하려면 [GitHub Releases](https://github.com/tt-a1i/archify/releases)에서 Archify 최신 안정 버전의 `archify.zip` 파일을 다운로드하세요.

| 환경 | 설치 위치 또는 방법 | 기능 |
|---|---|---|
| **Claude Code** | `~/.claude/skills/` 또는 `.claude/skills/` | 전체 렌더러와 검증 워크플로 |
| **Codex CLI** | `~/.agents/skills/` 또는 `.agents/skills/` | 전체 렌더러와 검증 워크플로 |
| **opencode** | `~/.config/opencode/skills/`, `.opencode/skills/` 또는 `.agents/skills/` | 전체 렌더러와 검증 워크플로 |
| **Claude.ai** | Settings → Capabilities → Skills에서 `archify.zip` 업로드 | 샌드박스의 Node.js 접근 여부에 따라 다름 |
| **Project Knowledge** | 프로젝트에 `archify.zip` 업로드 | 프롬프트만으로 아키텍처를 그리는 대체 모드 |
| **Hermes Agent** | 원하는 경우 `hermes skills install skills-sh/tt-a1i/archify/archify -y`로 설치 | Skill만 제공하는 커뮤니티 통합입니다. Node `>=18`이 필요합니다. Nous 공식 제품이 아니며 사용 통계를 수집하지 않습니다. 에이전트 전환 목록에는 포함되지 않습니다. [자세히 보기](integrations/hermes-agent/README.md) |
| **DeepSeek Harness** | 원하는 경우 `dsh plugin --profile web add @tt-a1i/archify-dsh@1.3.0`로 설치합니다. `Use the archify skill to map this repository's runtime architecture.`라고 요청하세요. 제거하려면 `dsh plugin --profile web remove @tt-a1i/archify-dsh`를 실행하세요. | 개발자 프리뷰 `@deepseek-ai/dsh@0.4.0-rc.2`용 커뮤니티 통합입니다. 어댑터 Node `^22.19.0 \|\| >=24.0.0`, 호스트 Node `^24.22.3 \|\| >=26.13.1`(Node 22 릴리스 게이트 통과). DeepSeek 공식 제품이 아니며 사용 통계를 수집하지 않습니다. 셸에서 생성한 파일은 Web Produced Files에 표시되지 않으므로 정확한 작업 공간 경로를 사용하세요. [자세히 보기](integrations/deepseek-harness/README.md) |

## 참고 자료와 범위

- [스키마 참고](archify/schemas/README.md) · [Skill과 렌더러 계약](archify/SKILL.md) · [예제](archify/examples/) · [Agent 작성 기본 규칙](archify/references/authoring-defaults.md)
- [변경 이력](CHANGELOG.md) · [로드맵](ROADMAP.md) · [생성된 Proof Lab](https://archify.si/gallery)

Skill CLI에 내장된 무손실 자동 Mermaid 파싱, 호스팅 공유, 범용 WYSIWYG 그리기 도구는 현재 범위에 포함되지 않습니다. 6가지 Mermaid 다이어그램(`flowchart`, `sequenceDiagram`, `stateDiagram-v2`, `erDiagram`, `classDiagram`, `timeline`)을 설치 없이 브라우저에서 바로 변환하려면 업로드가 필요 없는 [archify.si/mermaid-editor](https://archify.si/mermaid-editor)를 사용하세요. 생성 후에는 **오프라인 Direct Edit**에서 자동으로 맞춰지는 정렬 안내선, 다중 선택, 스타일 조정, 편집한 독립형 HTML 저장(`Ctrl`/`⌘` + `S`) 기능으로 다듬을 수 있습니다. 아키텍처 다이어그램은 `layout.mode: "auto"`로 자동 배치를 켤 수 있습니다. 다른 다이어그램은 각 렌더러의 배치 규칙을 따릅니다. 예를 들어 트리 다이어그램은 지정한 부모-자식 관계를 바탕으로 노드 위치를 계산합니다.

<a id="community"></a>

## 커뮤니티

다른 사용자 및 개발자와 소통하고, 아이디어와 기능 요청을 공유하고, 버그를 보고하며 Archify를 함께 개선해 보세요.

- <img src="docs/assets/community/discord.svg" alt="" width="18" /> [Discord](https://discord.gg/6xWMjgCeUq)
- <img src="docs/assets/community/wechat.svg" alt="" width="18" /> WeChat은 아래 QR 코드를 스캔해 참여하세요. 그룹 QR 코드는 주기적으로 만료됩니다. 만료된 경우 Discord 또는 QQ에서 최신 코드를 요청하세요.
- <img src="docs/assets/community/qq.svg" alt="" width="18" /> QQ 그룹 번호는 `1121948602`입니다.

<table>
<tr>
  <td align="center"><strong><img src="docs/assets/community/wechat.svg" alt="" width="18" /> WeChat</strong><br/><img src="docs/assets/community/wechat-qr.png" alt="Archify 공식 WeChat 그룹 QR 코드" width="300" height="300" /></td>
  <td align="center"><strong><img src="docs/assets/community/qq.svg" alt="" width="18" /> QQ</strong><br/><img src="docs/assets/community/qq-qr.png" alt="Archify 공식 QQ 그룹 QR 코드" width="300" height="300" /></td>
</tr>
</table>

<a id="official-services"></a>

## 공식 채널과 외부 서비스

- **오픈 소스 프로젝트.** 현재 소스와 이를 바탕으로 만든 패키지에는 [Apache License 2.0](LICENSE)이 적용됩니다. 이전에 배포된 버전은 당시 라이선스를 유지합니다.
- **패키지 이름 혼동 주의.** `@tt-a1i/archify`와 `@tt-a1i/archify-mcp`는 아직 npm에 배포되지 않았으며, Homebrew formula도 아직 공개되지 않았습니다. npm에 있는 무관한 패키지 `archify@0.0.4`는 이 프로젝트가 **아닙니다**.
- **공식 웹사이트.** [archify.si](https://archify.si)에서 프로젝트 정보, 예제, 설치 안내를 확인할 수 있습니다.
- **외부 서비스.** 요금, 데이터 처리, 지원 정책은 각 제공업체가 정합니다. 이름이나 도메인이 비슷하다는 이유만으로 공식 제휴 관계가 성립하지 않습니다.

## 라이선스

[Apache-2.0](LICENSE) — 자유롭게 사용, 수정, 배포할 수 있습니다.

기존 MIT 허가는 계속 유효합니다. [NOTICE](NOTICE)와 [LICENSE-MIT](LICENSE-MIT)를 참조하세요. 타사 구성 요소는 각자의 라이선스를 유지합니다. 소프트웨어 라이선스는 사용자가 작성한 콘텐츠의 소유권을 변경하거나 Archify 상표의 일반적인 사용 권한을 부여하지 않습니다.

## 기여하기

Archify 기반의 독립 패키지를 만들고 있다면 [커뮤니티 카탈로그에 제출](community/README.md#submitting-a-package)해 보세요. 가이드에는 펼쳐 볼 수 있는 예시와 중국어 안내가 있습니다.

Issue, Pull Request, 실제 사용 사례 다이어그램을 환영합니다. [기여 가이드](CONTRIBUTING.md)에서 시작하세요. 실패는 재현 가능한 버그 양식으로 제보하고, 검증된 다이어그램은 [커뮤니티 Showcase 양식](https://github.com/tt-a1i/archify/issues/new?template=showcase.yml)으로 제출할 수 있습니다. 과거 바이너리 이력을 건너뛰고 가볍게 클론하려면 `git clone --filter=blob:none https://github.com/tt-a1i/archify.git`를 권장합니다. · [LINUX DO](https://linux.do)

## Archify 지원하기

Archify가 도움이 되었다면, 지속적인 개발을 지원해 주실 수 있습니다. 프로젝트가 계속 이어지도록 응원해 주셔서 감사합니다 ❤️

<details>
<summary>WeChat Pay로 지원하기</summary>

아래 QR 코드를 WeChat으로 스캔하거나, 이미지를 저장한 뒤 WeChat에서 인식하세요.

<p align="center"><img src="docs/assets/support/wechat-pay.png" alt="Archify 유지 관리자를 지원하는 WeChat Pay QR 코드" width="240" /></p>

</details>

<details>
<summary>Alipay로 지원하기</summary>

아래 QR 코드를 Alipay로 스캔하거나, 이미지를 저장한 뒤 Alipay에서 인식하세요.

<p align="center"><img src="docs/assets/support/alipay.png" alt="Archify 유지 관리자를 지원하는 Alipay QR 코드(이름은 가려져 있습니다)" width="240" /></p>

</details>

Archify를 사용하고, 공유하고, 버그를 제보하고, 개선에 기여하는 것도 프로젝트에 도움이 됩니다.

## 기여자

Archify를 함께 만들어 준 모든 분께 감사합니다. [팔로우해 보세요.](https://github.com/tt-a1i/archify/graphs/contributors) ❤️ · [archify.si에서 기여자 카드 검색하기 ↗](https://archify.si/contributors)

<p align="center"><a href="https://github.com/tt-a1i/archify/graphs/contributors"><img alt="Archify 기여자" src="https://raw.githubusercontent.com/tt-a1i/archify/contributors/contributors.svg" width="1000" /></a></p>

## Star History

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/tt-a1i/archify/star-history/assets/star-history-dark.svg" /><img alt="Star History" src="https://raw.githubusercontent.com/tt-a1i/archify/star-history/assets/star-history-light.svg" /></picture></p>

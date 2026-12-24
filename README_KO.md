<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/archify-lockup-dark.svg" />
    <img src="docs/assets/archify-lockup-light.svg" alt="Archify" width="440" height="121" />
  </picture>
</p>
<h3 align="center">AI 에이전트를 위한 인터랙티브·편집 가능 다이어그램 — 아이디어, 문서, 코드를 오프라인 <code>Shift+E</code> Direct Edit 지원 검증된 HTML 시각 자료로 바꿉니다.</h3>

<p align="center"><img src="docs/assets/archify-readme-hero.png" alt="Archify — 인터랙티브 및 편집 가능한 다이어그램" width="960" /></p>

<p align="center">아이디어, 질문, 계획을 AI 에이전트에게 설명하면 Archify가 오프라인 <code>Shift+E</code> Direct Edit를 지원하는 인터랙티브·편집 가능 HTML을 만듭니다(7가지 유형은 드래그 이동 가능, <code>sequence</code>·<code>timeline</code>·<code>waterfall</code>은 <code>labels</code> 모드, 저장소 사용 가능 시 <code>localStorage</code> 임시 저장 복구 및 <code>.patch.json</code> 내보내기 지원). 여행 일정과 학습 지도부터 복잡한 시스템까지 원하는 형태로 발전시킬 수 있습니다.</p>

<p align="center"><strong>10가지 다이어그램 · 오프라인 Shift+E Direct Edit · .excalidraw 및 CLI 전용 .pptx 내보내기 · 4가지 스타일의 한 페이지 답변 · 아키텍처 진단 · 1080p 영상 Story · PR/MR 변경 설명</strong></p>

<p align="center"><strong>브라우저에서 바로 체험 (설치 불필요):</strong> <a href="https://archify.si/mermaid-editor"><strong>Mermaid 편집기 열기 →</strong></a> — Mermaid 다이어그램(<code>flowchart</code>, <code>sequenceDiagram</code>, <code>stateDiagram-v2</code>)을 붙여 넣으면 설치나 업로드 없이 브라우저에서 깔끔한 결정론적 SVG + <code>.excalidraw</code>로 바로 변환할 수 있습니다.</p>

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
  <a href="https://github.com/tt-a1i/archify/stargazers"><img src="https://img.shields.io/github/stars/tt-a1i/archify?style=flat-square&amp;color=E5B650&amp;logo=github&amp;label=Stars" alt="GitHub stars" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-22c55e?style=flat-square" alt="Apache License 2.0" /></a>
  <a href="archify/SKILL.md"><img src="https://img.shields.io/badge/Agent-Skill-7C3AED?style=flat-square" alt="Agent Skill" /></a>
  <a href="#archify-지원하기"><img src="https://img.shields.io/badge/Support-E2500E?style=flat-square" alt="Support Archify" /></a>
</p>

<p align="center"><a href="#sponsors"><strong>❤️ 파트너 및 후원사: Devin · Modelflare · OpenLux · Yuzuapi</strong></a></p>

## Archify 살펴보기

<!-- archify-launch-video -->

https://github.com/user-attachments/assets/6a0d6637-e3af-43af-a733-4b4b53da0542

**한 문장으로 저장소를 지도처럼 파악하세요.** [인터랙티브 예제 보기 ↗](https://archify.si/gallery)

<a id="sponsors"></a>

## ❤️ 후원사

<table>
<tr>
<td align="center" valign="top">
  <a href="https://devin.ai"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/sponsors/Devin_Primary_Logo_Light.svg" />
    <img src="docs/assets/sponsors/Devin_Primary_Logo.svg" alt="Devin" width="320" />
  </picture></a><br/>
  Archify의 개발과 자동 PR 리뷰 상당 부분이 Devin에서 실행되고 있어, 더 많은 개발자가 Devin을 알게 되길 바라는 마음으로 자발적으로 소개합니다.<br/><br/>
  <strong><a href="https://devin.ai">Devin 방문하기 →</a></strong>
</td>
</tr>
</table>

<table>
<tr>
<td colspan="2" align="center" valign="middle"><a href="https://modelflare.dev/ko/sign-up?utm_source=github&amp;utm_campaign=archify"><img src="docs/assets/sponsors/modelflare-banner-ko.png" alt="Modelflare" width="660" /></a><br/><strong><a href="https://modelflare.dev/ko/sign-up?utm_source=github&amp;utm_campaign=archify">Modelflare: 성능은 그대로, 비용 부담은 가볍게. 세계 최고 수준의 AI 모델을 하나의 API로 이용하세요.</a></strong><br/><br/>Modelflare는 미국 법인 Havenbyte LLC가 운영하는 안정적인 AI 게이트웨이입니다. GPT, Claude, Gemini, Grok뿐 아니라 이미지·영상 생성 모델까지, 80종 이상의 모델을 한곳에서 이용할 수 있습니다. 전 세계 기업의 제휴 및 도입 문의를 환영합니다.<br/><br/><strong>캐시 적중률 보장:</strong> OpenAI의 가격 우선·안정형·프리미엄 일부 그룹에서는 그룹에 따라 일일 캐시 적중률을 65%, 75%, 85% 중 하나로 보장합니다. 보장 대상 요청의 캐시 적중률이 기준에 못 미치면 차액을 보상해 드립니다. 정산이 끝나면 사용량 대시보드에서 확인할 수 있습니다.<br/><br/><strong>특가 혜택:</strong> 한 번에 US$20를 충전하면 요금 배율 0.015배가 적용되는 GPT 특가 그룹을, 한 번에 US$50를 충전하면 요금 배율 0.1배가 적용되는 Claude 특가 그룹을 이용할 수 있습니다. 아래 전용 링크로 가입하면 US$0.25 상당의 크레딧을 받을 수 있습니다.<br/><br/><a href="https://modelflare.dev/ko/sign-up?utm_source=github&amp;utm_campaign=archify">Modelflare 시작하기 →</a></td>
</tr>
<tr>
<td align="center" width="240"><a href="https://www.openlux.ai/register?channel=c_qdvanbpc"><img src="docs/assets/sponsors/openlux-logo.png" alt="OpenLux" width="200" /></a><br/><strong><a href="https://www.openlux.ai/register?channel=c_qdvanbpc">OpenLux</a></strong></td>
<td>이 프로젝트를 후원해 주신 OpenLux에 감사드립니다! OpenLux는 전 세계 주요 제공업체의 AI 모델을 하나로 모은 기업용 올인원 AI 플랫폼입니다. 빠르고 안정적인 서비스와 신속한 기술 지원을 제공하며, Claude, OpenAI, Gemini 모델의 기본 요금은 공식 요금의 각각 8.82%, 4%, 8% 수준부터 이용할 수 있습니다.<br/><br/>Archify 사용자 전용 혜택: 전용 링크로 가입하면 크레딧 충전 시 최대 7.5% 할인 혜택을 받을 수 있습니다!<br/><br/><a href="https://www.openlux.ai/register?channel=c_qdvanbpc">OpenLux 시작하기 →</a></td>
</tr>
<tr>
<td align="center" width="240"><a href="https://yuzuapi.com/auth.html?ref=TB69UI5JJ0CF"><picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/sponsors/yuzuapi-logo-dark.svg" />
  <img src="docs/assets/sponsors/yuzuapi-logo-light.svg" alt="Yuzuapi 柚子API" width="200" />
</picture></a><br/><strong><a href="https://yuzuapi.com/auth.html?ref=TB69UI5JJ0CF">Yuzuapi</a></strong></td>
<td>Yuzu API는 엔터프라이즈급 안정성과 모든 요청을 추적할 수 있는 지원을 갖춘 개발자용 API 중계 서비스입니다. Claude 모델은 공식 가격의 0.2배, Codex 모델은 0.1배부터 시작합니다. 모든 모델의 24시간 연결 상태를 공개하며, 트러블슈팅 가이드로 손쉽게 설정할 수 있습니다. 종량제 과금과 믿을 수 있는 사후 지원을 제공하며, Archify를 통해 가입하면 전용 $0.5 체험 크레딧을 받을 수 있습니다.<br/><br/><a href="https://yuzuapi.com/auth.html?ref=TB69UI5JJ0CF">Yuzuapi 시작하기 →</a></td>
</tr>
</table>

> Archify 후원을 원하시나요? [이메일로 문의해 주세요.](mailto:2801884530@qq.com)

<a id="start"></a>

### 설치한 뒤 아이디어 설명하기

Cursor, Claude Code, Codex CLI, OpenCode에서 사용할 수 있습니다.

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

```text
이 저장소를 분석한 뒤 Archify로 높은 수준의 런타임 아키텍처 다이어그램을 만들어 줘.
핵심 구성 요소 8~12개, 주요 경로, 외부 의존성, 신뢰 경계를 보여 줘.
연결선을 더 늘리는 대신 보조 세부 정보는 카드에 넣어 줘.
```

[에이전트 선택하기](https://archify.si/start?agent=cursor&type=architecture) · [설치와 업데이트 확인 상세](#빠른-시작)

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
| [![Agent workflow tracing everything the planner drives](docs/assets/archify-demo-reach.png)](https://archify.si/gallery/artifacts/agent-tool-call.workflow.html?theme=dark&present=1#focus=planner&reach=downstream) | [![Cache-miss sequence showing the Web App to Postgres route](docs/assets/archify-demo-route.png)](https://archify.si/gallery/artifacts/cache-miss.sequence.html?theme=dark&present=1#route=web~db) | [![Production architecture comparing backend and database roles](docs/assets/archify-demo-lens.png)](https://archify.si/gallery/artifacts/production-deployment.architecture.html?theme=dark&present=1#lens=backend~database) |
| 한 단계 이후의 흐름을 모두 따라갑니다. | 웹 앱부터 데이터베이스까지의 경로를 강조합니다. | 작성된 백엔드와 데이터베이스 연결에 집중합니다. |

[Proof Lab](https://archify.si/gallery)에는 저장소에 포함된 시나리오와 JSON 소스, 검증 결과가 있습니다.

### 저장소 진단하기

<sub>CODE ANALYSIS · Skill에 내장, 추가 설치 없음</sub>

| 의존성 별 지도 | 같은 분석의 3D 모델 |
|---|---|
| [![Atlas 별 지도: 모듈이 원을 따라 놓이고 파일 의존성이 그 안을 가로지르며, 사이드 패널에 발견 사항과 결합도가 표시됨](docs/assets/code-analysis-views/atlas.png)](archify/modules/code-analysis/docs/USAGE.md) | [![Atlas 3D: 가장 많이 의존되는 모듈이 줄기가 되고, 다른 모듈은 의존 계층 높이에서 가지를 뻗음](docs/assets/code-analysis-views/atlas-3d.png)](archify/modules/code-analysis/docs/USAGE.md) |

**아키텍처 진단**은 저장소를 읽고 코드가 실제로 어떻게 연결되어 있는지 보여줍니다. 순환 의존성, 결합이 지나친 모듈, 복잡도 핫스팟, 레이어 규칙 위반을 근거 소스 링크와 에이전트에게 그대로 넘길 수 있는 수정 작업과 함께 보여줍니다. 아키텍처 다이어그램과 함께 쓰면 각 컴포넌트에 문제 개수가 표시됩니다. JS/TS, Python, Java, Go, Rust, C, C++를 지원하며 결과는 오프라인으로 열 수 있는 HTML 파일 하나입니다.

```text
Use archify Code Analysis on this repository: show module coupling, dependency cycles and hotspots.
```

[Code Analysis 가이드](archify/modules/code-analysis/docs/USAGE.md)

### 스토리나 PR로 설명하기

<sub>STORY · PR 워크스루</sub>

- **Story 영상.** 에이전트에게 요청하면 어떤 다이어그램에도 안내 스토리를 추가할 수 있습니다. 페이지에 타임라인과 자막이 있는 Story 모드가 생기고, **Export → Story video**로 1080p, 60 fps 영상(WebM 또는 MP4)을 내보낼 수 있습니다. 여러 다이어그램을 하나의 스테이지 페이지나 영상으로 엮을 수도 있습니다. [Story 작성 가이드](archify/references/story-authoring.md)
- **PR 워크스루.** 에이전트에게 PR이나 브랜치 설명을 요청하면 Archify가 변경 사항을 다이어그램 위에 직접 표시하고, 라이트/다크 다이어그램을 GitHub PR이나 GitLab MR에 첨부할 수 있습니다. 기본 설치에 포함된 `archify-pr` Skill은 PR을 준비할 때 실질적인 변경이 있을 때만 제안합니다. [PR 리뷰](archify/references/pr-review.md)

```text
Use archify to add a guided story to this diagram and export it as a video.
```

## 빠른 시작

**현재 안정 버전:** `v3.4.0`. [변경 이력](CHANGELOG.md#340--2026-12-19)을 확인하세요.

### 1. 설치

**AI 에이전트에게 맡기기**

다음 문장을 그대로 붙여 넣으세요.

```text
Install Archify for me by reading https://raw.githubusercontent.com/tt-a1i/archify/main/llms.txt
```

확인 없이 설치할 수도 있습니다. `--agent`는 하나, 또는 전환 대상마다 반복합니다 (`cursor`, `codex`, `claude-code`, `opencode`, `github-copilot`, `devin`). `--copy`는 심볼릭 링크 대신 파일을 복사합니다.

Cursor에만 설치:

```bash
npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent cursor --global --copy --yes
```

또는 나열된 모든 에이전트가 필요한 경우에만(네이티브 Windows에서는 Devin을 `--global` 없이 별도 설치하세요):

```bash
npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent cursor --agent codex --agent claude-code --agent opencode --agent github-copilot --agent devin --global --copy --yes
```

기본 설치에는 `archify-pr` 컴패니언이 포함됩니다. 문서, 잠금 파일, 포맷팅 같은 작은 변경에는 조용히 있고, PR을 준비할 때 실질적인 diff가 있을 때만 다이어그램을 제안합니다. 에이전트 전역 규칙 파일에 `[archify pr: on-demand]`를 추가하면 제안을 끌 수 있습니다. `/archify`만 남기려면 `npx -y skills@latest remove archify-pr --agent cursor --global --yes`로 컴패니언을 제거하세요(프로젝트 전용 설치에서는 `--global`을 생략합니다). 이미 `/archify`만 설치되어 있다면 `npx -y skills@latest add https://archify.si --skill archify-pr --agent cursor --global --copy --yes`로 컴패니언을 추가하세요.

<details>
<summary>다른 설치 방법과 업데이트 확인 동작</summary>

설치하지 않고 사용해 보기:

```bash
npx skills use tt-a1i/archify@archify --agent codex
```

Archify는 선택적 업데이트 알림을 위해 고정된 stable manifest를 GET할 수 있지만, 업데이트를 다운로드하거나 설치하지는 않습니다. `ARCHIFY_UPDATE_CHECK_DISABLED=1`을 설정하면 네트워크 요청과 알림 상태 저장을 모두 끌 수 있습니다. 느린 확인은 백그라운드에서 완료되어 다음 전달 시 알림을 표시할 수 있습니다. 업데이트가 확인되면 공간이 충분한 넓은 다이어그램의 상단 바에 닫을 수 있는 알림을 표시하고, 그 외에는 푸터에 표시합니다. 알림은 오프라인으로 작동하며 네트워크 요청을 보내지 않습니다. Agent용 업데이트 프롬프트를 한 번에 복사하는 버튼과 릴리스 노트 링크가 있습니다. `--no-update-notice`를 전달하거나 `ARCHIFY_UPDATE_NOTICE_DISABLED=1`을 설정하면 페이지가 바뀌지 않습니다.

</details>

### 2. 설명으로 시작하기 — 저장소는 필요하지 않습니다

```text
Archify로 그려 줘: Browser -> API -> Redis cache -> PostgreSQL fallback.
```

Archify에 내장된 **아키텍처 진단**은 저장소의 의존성을 방사형 별 지도와 회전할 수 있는 3D 모델로 보여줍니다. 기존 아키텍처 다이어그램의 구성 요소별로 발견 사항의 개수를 표시하며, 순환 의존성이나 다이어그램에 빠진 의존성을 선택하면 관련 소스 코드를 확인할 수 있습니다. 저장소를 바탕으로 만든 아키텍처 다이어그램을 전달하면 Archify가 요약 끝에 진단으로 할 수 있는 일을 알려 주고, 다이어그램 오른쪽 위에도 설명을 여는 버튼이 표시됩니다. 진단은 사용자가 동의할 때만 시작합니다. 별도로 설치할 필요가 없습니다. 자세한 내용은 [Code Analysis 사용 가이드](archify/modules/code-analysis/docs/USAGE.md)를 참고하세요.

```text
Use archify Code Analysis on this repository: show module coupling, dependency cycles and hotspots.
```

### 3. 대화로 다듬기

`Redis 추가`, `인증을 왼쪽으로 이동`, `롤백 경로 강조`처럼 구체적인 요청을 이어 가세요. Archify는 선택적 수정을 위해 typed source를 유지합니다.

## DeepSeek Harness에서 사용해 보기

<p align="center"><a href="integrations/deepseek-harness/README.md"><img src="docs/assets/archify-dsh-lockup.svg" alt="Archify × DSH" width="440" /></a></p>

Archify는 커뮤니티 플러그인 **`@tt-a1i/archify-dsh`**를 통해 [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)(DSH)에서도 동작합니다. 1.2.0은 Archify 3.3.0 Skill을 포함하므로, 명령 하나로 dsh 세션에서 다이어그램, 한 페이지 답변, 코드 분석을 사용할 수 있습니다.

```bash
dsh plugin --profile web add @tt-a1i/archify-dsh@1.2.0
```

그다음 `Use the archify skill to map this repository's runtime architecture.`라고 요청하세요.

<p align="center"><a href="integrations/deepseek-harness/README.md#install"><img src="https://img.shields.io/badge/Archify_%C3%97_DSH_%EC%82%AC%EC%9A%A9%ED%95%B4_%EB%B3%B4%EA%B8%B0-%EC%84%A4%EC%B9%98_%EA%B0%80%EC%9D%B4%EB%93%9C_%E2%86%92-0856F5?style=for-the-badge" alt="Archify × DSH 사용해 보기: 설치 가이드" /></a></p>

<sub>개발자 프리뷰 `@deepseek-ai/dsh@0.2.2-rc.5`, Node `^22.19.0 || >=24.0.0`용 커뮤니티 통합입니다. DeepSeek 공식 제품이 아닙니다. 호환 범위, 업그레이드, 제거는 [설치 가이드](integrations/deepseek-harness/README.md)를 참고하세요.</sub>

## 적합한 다이어그램 고르기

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

어떤 유형이 맞는지 모르겠다면 [인터랙티브 시나리오 가이드](https://archify.si/guide)를 보거나 CLI에 물어보세요.

```bash
node archify/bin/archify.mjs guide "Show an API request with Redis cache miss"
node archify/bin/archify.mjs guide "Kafka 토픽, 컨슈머 그룹, 재처리, DLQ를 지도처럼 보여 줘" --json
```

## Archify를 선택하는 이유

| 구조 이해하기 | 흐름 따라가기 |
|---|---|
| 코드 또는 설명에서 구성 요소, 워크플로, 관계를 지도화합니다. | 노드를 탐색하고 경로를 따르며 현재 뷰를 링크로 공유합니다. |
| **원하는 방식으로 확장** | **결과 공유** |
| 편집 가능한 소스를 유지하고 오픈 소스 코드 또는 생성 HTML에 기능을 더할 수 있습니다. | 독립형 HTML을 공유하거나 이미지, 동영상, 공유 카드를 내보냅니다. |

- 렌더러 기반 모드마다 재현 가능한 typed JSON IR이 있습니다.
- 스키마, 레이아웃, HTML/SVG, 경로와 라벨 여유 공간 검증을 모두 통과해야 결과물을 교체합니다.
- `validate --json`과 `deliver --json`은 규칙 코드, 대상, 측정 근거, 지원되는 수정 방법을 반환합니다.
- 결과물은 기본적으로 하나의 HTML 파일입니다.

## 동작 방식

| 단계 | 수행 내용 |
|---|---|
| **Generate** | 에이전트가 설명에서 typed JSON IR을 만듭니다. |
| **Validate** | 내장 검증기와 레이아웃 규칙이 소스를 검사하고, 실패 시 정확한 수정 대상을 기계가 읽을 수 있는 JSON으로 알려 줍니다. |
| **Preview** | 선택적으로 하나의 소스를 감시하고 검증된 수정본만 다시 로드합니다. |
| **Deliver** | 렌더링과 검사를 마친 뒤 통과한 결과물만 대상 파일을 교체합니다. |
| **Iterate** | 에이전트가 source를 갱신하는 동안 관련 없는 구조는 안정적으로 유지합니다. |

```bash
cd archify
node bin/archify.mjs doctor
node bin/archify.mjs demo /tmp/archify-demo
node bin/archify.mjs guide "CI/CD 검사, 승인, 배포, 롤백을 보여 줘"
node bin/archify.mjs validate workflow examples/agent-tool-call.workflow.json --quality showcase --json
```

## 결과 탐색과 공유

| 작업 | 조작 |
|---|---|
| 다이어그램 가이드 열기 | `?` |
| 노드 찾기와 포커스 | `/` |
| 작성된 상류/하류 관계 추적 | 노드 포커스 → `Upstream` / `Downstream` |
| 방향 경로 탐색 | `R` 또는 `PATH` |
| 역할 하나 또는 둘 비교 | `L` 또는 `LENS` |
| 개요 지도 열기 | `M` 또는 `MAP` |
| 프레젠테이션 모드 | `F` |
| 안내 스토리 재생, 영상·편집 가능 슬라이드 내보내기(스토리가 있는 다이어그램) | 모션 컨트롤 → `Story` · Export → `Story video` · CLI 전용 `archify story pptx` |
| 오프라인으로 레이아웃·스타일 편집(7가지 유형 이동 가능, `sequence`·`timeline`·`waterfall`은 `labels` 모드, 저장소 사용 가능 시 `localStorage` 임시 저장 복구 + `.patch.json` 내보내기) | <kbd>Shift</kbd>+<kbd>E</kbd> 또는 뷰어 도구 모음 → `Direct Edit` |
| 시각 스타일, 테마, 내보내기(`.excalidraw`, SVG, PNG, WebP, JPEG, WebM/MP4) | `S` / `T` / `E` |
| 확대/축소 및 초기화 | `+` / `-` / `0` |

안정적인 링크로 `#focus=<id>`, `#focus=<id>&reach=upstream|downstream`, `#relation=<id>`, `#route=<source>~<target>`, `#lens=<kind>~<kind>` 상태를 복원할 수 있습니다.

## 설치 옵션

직접 업로드하려면 [GitHub Releases](https://github.com/tt-a1i/archify/releases)에서 Archify 최신 안정 버전의 `archify.zip` 파일을 다운로드하세요.

| 환경 | 설치 위치 또는 방법 | 기능 |
|---|---|---|
| Claude Code | `~/.claude/skills/` 또는 `.claude/skills/` | 전체 렌더러와 검증 워크플로 |
| Codex CLI | `~/.agents/skills/` 또는 `.agents/skills/` | 전체 렌더러와 검증 워크플로 |
| OpenCode | `~/.config/opencode/skills/`, `.opencode/skills/`, `.agents/skills/` | 전체 렌더러와 검증 워크플로 |
| Claude.ai | Settings → Capabilities → Skills에서 `archify.zip` 업로드 | 샌드박스의 Node.js 접근 여부에 따라 다름 |

## 참고 자료와 범위

- [스키마 참고](archify/schemas/README.md) · [Skill과 렌더러 계약](archify/SKILL.md) · [예제](archify/examples/) · [Agent 작성 가이드](docs/authoring-cookbook.md)
- [변경 이력](CHANGELOG.md) · [로드맵](ROADMAP.md) · [생성된 Proof Lab](https://archify.si/gallery)

Agent Skill 내 자동 Mermaid 파싱, 호스팅 공유, 범용 화이트보드 편집기는 현재 범위에 포함되지 않습니다(설치 없이 브라우저에서 Mermaid `flowchart`, `sequenceDiagram`, `stateDiagram-v2`를 결정론적 SVG + `.excalidraw`로 변환하려면 [`archify.si/mermaid-editor`](https://archify.si/mermaid-editor)를 사용해 보세요). 생성 후 미세 조정에는 뷰어 내장 오프라인 **Direct Edit**(<kbd>Shift</kbd>+<kbd>E</kbd>) 모드를 사용할 수 있습니다(7가지 유형 이동 가능, `sequence`·`timeline`·`waterfall`은 `labels` 모드, 저장소 사용 가능 시 `localStorage` 임시 저장 복구 및 `.patch.json` 내보내기 지원). 아키텍처 다이어그램은 `layout.mode: "auto"`로 자동 배치를 켤 수 있습니다. 다른 다이어그램은 각 렌더러의 배치 규칙을 따릅니다. 예를 들어 트리 다이어그램은 지정한 부모-자식 관계를 바탕으로 노드 위치를 계산합니다.

<a id="community"></a>

## 커뮤니티

다른 사용자 및 개발자와 소통하고, 아이디어와 기능 요청을 공유하고, 버그를 보고하며 Archify를 함께 개선해 보세요.

- [Discord](https://discord.gg/6xWMjgCeUq)
- WeChat: QR 코드는 주기적으로 만료될 수 있으며, 만료 시 Discord 또는 QQ로 최신 코드를 요청할 수 있습니다.
- QQ 그룹: `1121948602`

## 라이선스

[Apache-2.0](LICENSE) — 자유롭게 사용, 수정, 배포할 수 있습니다.

기존 MIT 허가는 계속 유효합니다. [NOTICE](NOTICE)와 [LICENSE-MIT](LICENSE-MIT)를 참조하세요. 타사 구성 요소는 각자의 라이선스를 유지합니다. 소프트웨어 라이선스는 사용자가 작성한 콘텐츠의 소유권을 변경하거나 Archify 상표의 일반적인 사용 권한을 부여하지 않습니다.

## 기여하기

Issue, Pull Request, 실제 사용 사례 다이어그램을 환영합니다. [기여 가이드](CONTRIBUTING.md)에서 시작하세요. 실패는 재현 가능한 버그 양식으로 제보하고, 검증된 다이어그램은 [커뮤니티 Showcase 양식](https://github.com/tt-a1i/archify/issues/new?template=showcase.yml)으로 제출할 수 있습니다. 과거 바이너리 이력을 건너뛰고 가볍게 클론하려면 `git clone --filter=blob:none https://github.com/tt-a1i/archify.git`를 권장합니다.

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

Archify를 함께 만들어 준 모든 분께 감사합니다. [팔로우해 보세요.](https://github.com/tt-a1i/archify/graphs/contributors) ❤️

<p align="center"><a href="https://github.com/tt-a1i/archify/graphs/contributors"><img alt="Archify 기여자" src="https://raw.githubusercontent.com/tt-a1i/archify/contributors/contributors.svg" width="1000" /></a></p>

## Star History

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/tt-a1i/archify/star-history/assets/star-history-dark.svg" /><img alt="Star History" src="https://raw.githubusercontent.com/tt-a1i/archify/star-history/assets/star-history-light.svg" /></picture></p>

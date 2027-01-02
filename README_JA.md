<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/archify-lockup-dark.svg" />
    <img src="docs/assets/archify-lockup-light.svg" alt="Archify" width="440" height="121" />
  </picture>
</p>
<h3 align="center">AI エージェント向け・インタラクティブかつ編集可能な図表ツール — アイデアやドキュメント、コードを、オフライン <code>Shift+E</code> Direct Edit 対応の検証済み HTML ビジュアルに変換します。</h3>

<p align="center"><img src="docs/assets/archify-readme-hero.png" alt="Archify — インタラクティブで編集可能な図" width="960" /></p>

<p align="center"><strong>公式リンク：</strong> <a href="https://archify.si">archify.si</a> · <a href="https://github.com/tt-a1i/archify">GitHub</a><br/>Archify は無料のオープンソースプロジェクトです。第三者のオンラインサービスや有料プランは各運営者が提供するもので、Archify の公式サービスではありません。 <a href="#official-services">詳細 →</a></p>

<p align="center">Claude Code、Codex、Cursor、Devin にアイデアを伝えたり、文書やリポジトリを渡したりすると、Archify が検証済みの独立したインタラクティブかつ編集可能な HTML 図を生成します。オフラインの <code>Shift+E</code> Direct Edit で微調整でき（7 種類はドラッグ移動に対応、<code>sequence</code>・<code>timeline</code>・<code>waterfall</code> は <code>labels</code> モードのまま、編集後の独立 HTML は <code>Ctrl</code>/<code>⌘</code>+<code>S</code> で保存）、複雑なテーマの解説や旅行の日程、学習マップも 1 ページにまとめられます。</p>

<p align="center"><strong>10 種類の図 · オフラインで使える Shift+E Direct Edit · 8 種類のプリセット（手描き風 4 種類） · .excalidraw と .pptx への書き出し · Kotlin を含む 8 言語のコード診断（Code Analysis） · archify-action で CI 実行時に差分を検出 · Viewer は 10 言語に対応 · 1 ページ解説</strong></p>

<p align="center"><strong>ブラウザで試す（インストール不要）：</strong> <a href="https://archify.si/mermaid-editor"><strong>無料オンライン Mermaid 変換ツールを開く →</strong></a> — Mermaid 図（<code>flowchart</code>・<code>sequenceDiagram</code>・<code>stateDiagram-v2</code>・<code>erDiagram</code>・<code>classDiagram</code>・<code>timeline</code>）を貼り付けるだけで、登録不要・アップロードなしでクリーンな編集可能な HTML、決定論的 SVG + <code>.excalidraw</code> にブラウザ内で変換できます。</p>

<p align="center"><strong>ローカル stdio MCP サーバー：</strong> <code>node &lt;skill-dir&gt;/bin/archify.mjs mcp</code> を実行（8 つの決定論的ツール：<code>archify_get_template</code>、<code>archify_validate</code>、<code>archify_render</code>、<code>archify_finalize</code>、<code>archify_export_excalidraw</code>、<code>archify_code_analysis</code>、<code>archify_story_pptx</code>、<code>archify_compare</code>） — <a href="docs/mcp.md">docs/mcp.md</a> · <a href="https://archify.si/mcp">archify.si/mcp</a>（<code>@tt-a1i/archify-mcp</code> は計画中であり、npm ではまだ公開されていません）。</p>

<p align="center">コミュニティが何を作っているかを見て、自分なら次に何を作れるかを考えてみてください。</p>

<p align="center">
  <a href="https://archify.si/gallery"><strong>ライブデモ</strong></a> &nbsp;·&nbsp;
  <a href="#start"><strong>使ってみる</strong></a> &nbsp;·&nbsp;
  <a href="https://archify.si/guide"><strong>シナリオガイド</strong></a> &nbsp;·&nbsp;
  <a href="#コミュニティ"><strong>コミュニティ</strong></a> &nbsp;·&nbsp;
  <a href="./README.md"><strong>English</strong></a> &nbsp;·&nbsp;
  <a href="./README_ZH.md"><strong>简体中文</strong></a> &nbsp;·&nbsp;
  <a href="./README_KO.md"><strong>한국어</strong></a>
</p>

<p align="center">
  <a href="https://trendshift.io/repositories/31352?utm_source=repository-badge&amp;utm_medium=badge&amp;utm_campaign=badge-repository-31352" target="_blank" rel="noopener noreferrer"><img src="https://trendshift.io/api/badge/repositories/31352" alt="tt-a1i/archify | Trendshift" width="250" height="55" /></a>
</p>

<p align="center">
  <a href="https://github.com/tt-a1i/archify/stargazers"><img src="https://img.shields.io/github/stars/tt-a1i/archify?style=flat-square&amp;color=E5B650&amp;logo=github&amp;label=Stars" alt="GitHub stars" /></a>
  <a href="https://skills.sh/tt-a1i/archify/archify"><img src="https://img.shields.io/badge/installs-200K%2B-0EA5E9?style=flat-square" alt="200K+ installs on skills.sh" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-Apache--2.0-22c55e?style=flat-square" alt="Apache License 2.0" /></a>
  <a href="#インストール方法"><img src="https://img.shields.io/badge/works_with-Claude_Code_%7C_Codex_%7C_Cursor_%7C_OpenCode_%7C_Copilot-7C3AED?style=flat-square" alt="Works with Claude Code, Codex, Cursor, OpenCode, and GitHub Copilot" /></a>
  <a href="CHANGELOG.md#350--2026-12-27"><img src="https://img.shields.io/badge/version-3.5.0-0891b2?style=flat-square" alt="Stable version 3.5.0" /></a>
</p>

<p align="center">
  <a href="https://archify.si/"><img src="https://img.shields.io/badge/Website-0891B2?style=for-the-badge" alt="Archify website" /></a>
  <a href="https://discord.gg/6xWMjgCeUq"><img src="https://img.shields.io/badge/Discord-5865F2?style=for-the-badge&amp;logo=discord&amp;logoColor=white" alt="Join Archify on Discord" /></a>
  <a href="#コミュニティ"><img src="https://img.shields.io/badge/WeChat-07C160?style=for-the-badge&amp;logo=wechat&amp;logoColor=white" alt="Archify WeChat group" /></a>
  <a href="#コミュニティ"><img src="https://img.shields.io/badge/QQ-1688D8?style=for-the-badge&amp;logo=qq&amp;logoColor=white" alt="Archify QQ group" /></a>
  <a href="https://x.com/t20000622yy"><img src="https://img.shields.io/badge/Creator_on_X-181717?style=for-the-badge&amp;logo=x&amp;logoColor=white" alt="Follow the creator on X" /></a>
  <a href="#archify-を支援する"><img src="https://img.shields.io/badge/Support-E2500E?style=for-the-badge" alt="Support Archify" /></a>
</p>

<p align="center"><a href="#sponsors"><strong>❤️ パートナーとスポンサー：Devin · Modelflare · OpenLux · Yuzuapi</strong></a></p>

## 実際の Archify

<!-- archify-launch-video -->

https://github.com/user-attachments/assets/6a0d6637-e3af-43af-a733-4b4b53da0542

**ひと言で、リポジトリを可視化。** 約60秒の英語ツアーで、リポジトリ全体の可視化、アーキテクチャ図上の診断結果、実際の PR の解説、動画書き出しをご覧ください。[インタラクティブな作例を試す ↗](https://archify.si/gallery) · [デモ PR の解説を見る ↗](https://github.com/tt-a1i/pr-lens-demo/pull/5)

<a id="sponsors"></a>

## ❤️ スポンサー

<table>
<tr>
<td align="center" valign="top">
  <a href="https://devin.ai"><picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/sponsors/Devin_Primary_Logo_Light.svg" />
    <img src="docs/assets/sponsors/Devin_Primary_Logo.svg" alt="Devin" width="320" />
  </picture></a><br/>
  Archify の開発や自動 PR レビューの多くは Devin で行われているため、より多くの開発者に Devin を知ってもらうべく、自発的にここに掲載しています。<br/><br/>
  <strong><a href="https://devin.ai">Devin を見る →</a></strong>
</td>
</tr>
</table>

<table>
<tr>
<td colspan="2" align="center" valign="middle"><a href="https://modelflare.dev/ja/sign-up?utm_source=github&amp;utm_campaign=archify"><img src="docs/assets/sponsors/modelflare-banner-ja.png" alt="Modelflare" width="660" /></a><br/><strong><a href="https://modelflare.dev/ja/sign-up?utm_source=github&amp;utm_campaign=archify">Modelflare：性能はそのまま、コストは抑えて。世界トップクラスのAIモデルを、ひとつのAPIで。</a></strong><br/><br/>Modelflareは、米国法人 Havenbyte LLC が運営する、安定性を重視したAIゲートウェイです。GPT、Claude、Gemini、Grokに加え、画像・動画生成モデルなど、80種類以上のモデルを利用できます。世界各国の企業との提携や法人利用に関するご相談も受け付けています。<br/><br/><strong>キャッシュヒット率保証：</strong>OpenAIの料金重視・安定・プレミアムの一部グループでは、グループに応じて日ごとのキャッシュヒット率を65%、75%、85%のいずれかで保証します。対象リクエストのキャッシュヒット率が基準に達しなかった場合は、差額を補填します。精算後、利用状況ダッシュボードで確認できます。<br/><br/><strong>特別料金：</strong>1回のチャージで20米ドルを入金すると、料金倍率 0.015倍 のGPT特別料金グループが利用可能になります。同様に、1回のチャージで50米ドルを入金すると、料金倍率 0.1倍 のClaude特別料金グループが利用可能になります。以下の専用リンクから登録すると、0.25米ドル分のクレジットを受け取れます。<br/><br/><a href="https://modelflare.dev/ja/sign-up?utm_source=github&amp;utm_campaign=archify">Modelflare を試す →</a></td>
</tr>
<tr>
<td align="center" width="240"><a href="https://www.openlux.ai/register?channel=c_qdvanbpc"><img src="docs/assets/sponsors/openlux-logo.png" alt="OpenLux" width="200" /></a><br/><strong><a href="https://www.openlux.ai/register?channel=c_qdvanbpc">OpenLux</a></strong></td>
<td>OpenLux による本プロジェクトへのスポンサー支援に感謝します！OpenLux は、世界の主要プロバイダーの AI モデルを集約した企業向けのオールインワン AI プラットフォームです。高速で安定したサービスと迅速な技術サポートを提供し、Claude、OpenAI、Gemini シリーズの基本料金は、それぞれ公式料金の 8.82%、4%、8% から利用できます。<br/><br/>Archify ユーザー限定特典：専用リンクから登録すると、クレジットのチャージが最大 7.5% 割引になります！<br/><br/><a href="https://www.openlux.ai/register?channel=c_qdvanbpc">OpenLux を試す →</a></td>
</tr>
<tr>
<td align="center" width="240"><a href="https://yuzuapi.com/auth.html?ref=TB69UI5JJ0CF"><picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/sponsors/yuzuapi-logo-dark.svg" />
  <img src="docs/assets/sponsors/yuzuapi-logo-light.svg" alt="Yuzuapi 柚子API" width="200" />
</picture></a><br/><strong><a href="https://yuzuapi.com/auth.html?ref=TB69UI5JJ0CF">Yuzuapi</a></strong></td>
<td>Yuzu API は、エンタープライズ級の安定性とリクエスト単位で追跡可能なサポートを備えた、開発者向けの API 中継サービスです。Claude モデルは公式料金の 0.2 倍から、Codex モデルは 0.1 倍から利用できます。すべてのモデルで 24 時間の接続状況を公開しており、トラブルシューティングガイドでスムーズに導入できます。従量課金と信頼できるアフターサポートを提供し、Archify 経由での登録で限定の $0.5 トライアルクレジットを受け取れます。<br/><br/><a href="https://yuzuapi.com/auth.html?ref=TB69UI5JJ0CF">Yuzuapi を始める →</a></td>
</tr>
</table>

> Archify のスポンサーをご検討ですか？ [メールでお問い合わせください。](mailto:2801884530@qq.com)

<a id="start"></a>

### インストールして、アイデアを説明する

Cursor、Claude Code、Codex CLI、OpenCode で利用できます。その他の連携については下記のインストール方法を参照してください。

**AI エージェントに任せる。** 次の文をそのまま貼り付けてください:

```text
Install Archify for me by reading https://raw.githubusercontent.com/tt-a1i/archify/main/llms.txt
```

エージェントにこう送ってください:

```text
Use Archify to diagram a web request: Browser calls the API,
the API checks Redis, and a cache miss queries PostgreSQL and fills the cache.
```

そのまま「認証を追加して」「キャッシュミスの経路を強調して」「ライトテーマに切り替えて」と続けられます。

**リポジトリは不要です:** 説明から始めることも、リポジトリを読ませてソースに基づくアーキテクチャ図を作らせることもできます。

[エージェントを選ぶ](https://archify.si/start?agent=cursor&type=architecture) · [インストールの詳細と更新チェック](#クイックスタート) · [エージェントと図を作成して検証する](https://archify.si/agent-diagrams) · [Mermaid、draw.io、D2、Archify を比較する](https://archify.si/compare) · [キャッシュミスのシーケンス図](https://archify.si/cases/cache-miss-flow)

## 質問すると、1 ページで答えが返る

答えがいつも 1 枚の図とは限りません。エージェントに「1 ページで答えて」と頼むと、Archify は **explainer** を作ります。結論を先に示し、質問ごとのパネルで、表・手順・チャート・コード・検証済みの図を使って理由を説明します。

[![explainer の例：結論が先頭にあり、手順がそれを説明するシーケンス図の横に並ぶ](docs/assets/explainer-tls-en.png)](https://archify.si/cases/explainer/tls-first-visit.html)

- **結論が先。** 答えと理由が先頭に来て、各パネルは 1 つの質問に答えます。
- **図と文章が連動する。** 手順は説明対象の図の横に並び、読んでいる手順に合わせて図の該当部分が光ります。ノードをクリックすると完全なインタラクティブ表示が開きます。
- **確かめられる。** 主張には番号付きの出典が付き、リポジトリの抜粋は特定のコミットに固定され、ソースカードで開けます。
- **共有しやすい。** 1 つの HTML ファイルに 4 つのスタイルとライト／ダークテーマ。PNG・WebP・JPG の縦長画像や PDF 印刷で書き出せます。どのパネルにも追加の質問ができ、エージェントはそのパネルだけを直せます。

```text
Archify で 1 ページにまとめて答えて：API の P99 が 80 ms から 600 ms に上がったが、
平均はほとんど変わらない。考えられる原因と調べ方は？
```

既定の `offer` モードでは、まずチャットで回答します。複雑な手順、トラブルの診断結果、選択肢の比較、テストレポートなどでは、会話につき一度だけ解説ページの作成を提案することがあります。「1ページにまとめて」と頼めば、すぐに作成します。

モードを変えるには、エージェントに伝えるか、グローバルルールファイル（`~/.codex/AGENTS.md` や `~/.claude/CLAUDE.md` など）に設定を1行追加します。`[archify explainer: on-demand]` では提案を表示せず、頼んだときだけ作成します。`[archify explainer: proactive]` では対象となる複雑な回答を自動でページ化し、`[archify explainer: always-on]` では対象となる回答が結論に達するたびに、簡潔なページを添えます。設定行を削除すると `offer` に戻ります。

ライブ例：[初めての HTTPS 接続（英語）](https://archify.si/cases/explainer/tls-first-visit.html) · [P99 レイテンシ（中国語）](https://archify.si/cases/explainer/p99-tail-latency.html) · [Archify の finalize をリポジトリから読む（中国語）](https://archify.si/cases/explainer/finalize-delivery.html) · [初めての賃貸チェックリスト（中国語）](https://archify.si/cases/explainer/first-rental.html)

## 伝えたいことを見せる

| エージェントのワークフローを説明する | キャッシュミスを追う | サービス間の関係を調べる |
|---|---|---|
| [![プランナーから下流をすべてたどるエージェントワークフロー](docs/assets/archify-demo-reach.png)](https://archify.si/gallery/artifacts/agent-tool-call.workflow.html?theme=dark&present=1#focus=planner&reach=downstream) | [![Web アプリから Postgres への経路を示すキャッシュミスのシーケンス](docs/assets/archify-demo-route.png)](https://archify.si/gallery/artifacts/cache-miss.sequence.html?theme=dark&present=1#route=web~db) | [![バックエンドとデータベースのロールを比較する本番アーキテクチャ](docs/assets/archify-demo-lens.png)](https://archify.si/gallery/artifacts/production-deployment.architecture.html?theme=dark&present=1#lens=backend~database) |
| 1 つのステップから下流をすべてたどります。 | Web アプリからデータベースまでの経路を強調します。 | 記述されたバックエンドとデータベースの接続に絞って見ます。 |

[Proof Lab](https://archify.si/gallery) には、16 件のシナリオの JSON ソースと 144 項目の検証結果があります。

### 実際のリポジトリを理解する

<sub>CODE → DIAGRAM · ソースに基づくシステムマップ</sub>

[![公開リポジトリ mco-org/mco から生成した MCO ランタイムアーキテクチャ](docs/assets/mco-runtime-share-card.png)](https://archify.si/cases/mco-runtime.architecture.html?theme=dark&present=1)

Archify は [`mco-org/mco`](https://github.com/mco-org/mco) の `9f1a1cf` を解析し、この検証済みマップを生成しました。**[開く ↗](https://archify.si/cases/mco-runtime.architecture.html?theme=dark&present=1)** · [MCO の事例](https://archify.si/cases/mco-runtime) · [Dify プラグインのサンドボックスの事例](https://archify.si/cases/dify-plugin-sandbox) · [到達範囲をトレース ↗](https://archify.si/cases/mco-runtime.architecture.html?theme=dark#focus=router&reach=downstream) · [型付きソース](docs/cases/mco-runtime.architecture.json)

### リポジトリを診断する

<sub>CODE ANALYSIS · Skill に組み込み済み</sub>

| 依存関係の星図 | 同じ解析の 3D モデル |
|---|---|
| [![Atlas 星図：モジュールを円周に並べ、ファイル間の依存を内側に描き、サイドパネルに検出結果と結合度を表示](docs/assets/code-analysis-views/atlas.png)](archify/modules/code-analysis/docs/USAGE.md) | [![Atlas 3D：最も依存されるモジュールを幹に、他のモジュールが依存の層の高さで枝分かれする](docs/assets/code-analysis-views/atlas-3d.png)](archify/modules/code-analysis/docs/USAGE.md) |

**アーキテクチャ診断**はリポジトリを読み、コードが実際にどうつながっているかを示します。循環依存、結合の強すぎるモジュール、複雑度のホットスポット、レイヤールール違反を、それぞれ根拠のソースへのリンクと、Agent にそのまま渡せる修正タスク付きで一覧にします。アーキテクチャ図と組み合わせると、各コンポーネントに問題の件数が表示されます。JS/TS、Python、Java、Kotlin、Go、Rust、C、C++ に対応し、オフラインで開ける HTML レポートを作成できます。Kotlin では依存関係、複雑度、字句解析に基づく呼び出し候補を確認できます。ソースへの質問、重複検出、必要なツールは[言語別の対応表](archify/modules/code-analysis/docs/LANGUAGE-REFERENCE.md#capability-matrix)をご覧ください。

```text
Use archify Code Analysis on this repository: show module coupling, dependency cycles and hotspots.
```

[Code Analysis ガイド](archify/modules/code-analysis/docs/USAGE.md)

### ストーリーや PR として見せる

<sub>STORY · PR ウォークスルー</sub>

- **Story 動画とスライド。** 図にタイムラインと字幕を付け、**Export → Story video** で 1080p の動画（WebM または MP4、既定は 60 fps）に書き出せます。複数の図を 1 つのステージにまとめることもできます。CLI の `story video` は整数のフレームレート（`--fps 1..120`）に対応し、`archify story pptx` で編集可能な PowerPoint ファイル（`.pptx`）を作成できます。[Story の書き方](archify/references/story-authoring.md)
- **PR の解説と CI での差分検出。** PR やブランチの変更点を示す図をローカルで作成します。許可を得たうえで、GitHub PR にはライトとダークの両方、GitLab MR には図ごとに 1 テーマの SVG を添付できます。`archify-pr` Skill は実質的な変更があるときに図解を提案します。GitHub Actions では [`archify-action`](integrations/github-action/action.yml) を使って、差分があれば `fail-on-drift` でチェックを失敗させたり、同じ PR コメントに最新の結果を反映したりできます。[PR レビュー](archify/references/pr-review.md)

```text
Use archify to add a guided story to this diagram and export it as a video.
```

### 拡張しやすい。自分のものにする方法はいくつもある。

<sub>COMMUNITY STORIES · ユーザーが共有してくれた事例の一部</sub>

**図ができたあとも作り続けられます。** Archify はオープンソースで、出力は単体で動く HTML です。エージェントに頼んで手を加えたり、役立つリンクをつないだり、自分のワークフロー向けのインタラクションを足したりできます。コミュニティの作例はチームのコラボレーション、旅行の計画、法令引用のチェック、契約レビュー、インシデントの振り返りにまで広がっています。ここに挙げたのはその一部です。

あるユーザーは手描きのマルチエージェント構成図から始めてインタラクティブな図に変え、さらに会話を重ねて Kimi の実行プールを追加しました。別のユーザーはエージェントにプロジェクトを読ませ、できあがったアーキテクチャを Feishu や DingTalk に持ち込んでチームで議論しています。

上海 CityWalk のガイドを 4 日間の行程表に変えたユーザーもいます。日ごとに切り替え、立ち寄り先を確認し、Amap・Xiaohongshu・Dianping へ飛べます。作者は到着時のチェックインや立ち寄り先のメモも追加し、旅行中に使える小さなツールに仕立てました。これらの拡張は、この成果物のためにコミュニティの作者自身が加えたものです。

**[▶ インタラクティブな上海 CityWalk を見る](https://archify.si/cases/community/shanghai-citywalk.html)**

[![コミュニティが作成した 4 日間の上海 CityWalk 行程表](docs/assets/community/shanghai-citywalk.png)](https://archify.si/cases/community/shanghai-citywalk.html)

**[▶ インタラクティブ版を試す](https://archify.si/cases/community/shanghai-citywalk.html)** · D1〜D4 を切り替え、場所をクリックして探索できます。

<sub>コミュニティ成果物 · 上海 CityWalk · 4 日分のルートと場所のリンク</sub>

### ダウンロードして、開いて、探索する

出力は単体で完結する HTML ファイルです。ダウンロードしてブラウザで開けば、その成果物に含まれるノードの詳細と経路の探索をそのまま使えます。閲覧に Archify のインストールは必要ありません。HTML を誰かに送れば操作性もそのまま届きます。外部サイトや地図のリンクにはネットワーク接続が必要です。

**[上海 CityWalk を見る ↗](https://archify.si/cases/community/shanghai-citywalk.html)** · **[HTML をダウンロード ↓](https://github.com/tt-a1i/archify/raw/refs/heads/main/docs/cases/community/shanghai-citywalk.html)**

<sub>D1〜D4 の切り替え、場所カードを開く、地図リンクをたどる、といった操作を試してみてください。時刻や場所の情報は作者の元の行程に基づいています。</sub>

## コミュニティと評価

- **GitHub Trending の週間・全言語リポジトリランキングで 1 位。** [作者が 2026 年 9 月 1 日に公開したランキングのスクリーンショット](https://x.com/t20000622yy/status/2094656813576880285)（全言語・「This week」を選択した状態）。
- **QbitAI（量子位）に取り上げられ、インタビューを受けました。** [プロジェクト紹介](https://www.qbitai.com/2026/09/482469.html) · [開発者のストーリー](https://www.qbitai.com/2026/09/488519.html)。
- **開発者コミュニティで共有されました。** [midudev の投稿](https://x.com/midudev/status/2094425974406320207)。

<sub>公開された記事、コミュニティでの共有、これまでの節目から一部を挙げています。日付と出典は各リンクを参照してください。</sub>

## プレビュー

<details>
<summary>テーマ、エクスポート、シェアカード</summary>

同じ図を 2 つのテーマで、ワンクリック切り替え:

| ダーク | ライト |
|---|---|
| ![ダークテーマ](docs/assets/archify-dark.png) | ![ライトテーマ](docs/assets/archify-light.png) |

Export メニューから PNG をクリップボードにコピーしたり、静止画・モーション形式でダウンロードできます:

![Export メニュー](docs/assets/archify-menu.png)

ルートをトレースしたあと、**Export → Route Share Card** を選ぶと、その記述済みパスを 1200×630 の PNG としてダウンロードできます。図全体も文脈として保持されます。

![Users から API Server への正確な経路を、アーキテクチャ全体を文脈として保持したまま示す Route Share Card](docs/assets/archify-route-share-card.png)

記述された `Upstream` / `Downstream` の到達範囲をトレースしたあと、**Export → Reach Share Card** はランタイム上の影響を主張することなく、その読み取り結果をそのまま切り出します。

![Command Router からの記述済み関係を示す MCO の下流 Reach Share Card](docs/assets/mco-runtime-reach-share-card.png)

完全なビューアを試すには、[`examples/web-app.html`](examples/web-app.html) をローカルで開いてください。

</details>

## クイックスタート

**現在の安定版:** `v3.5.0`。[変更履歴](CHANGELOG.md#350--2026-12-27)を参照してください。

### 1. インストール

**AI エージェントに任せる**

次の文をそのまま貼り付けてください:

```text
Install Archify for me by reading https://raw.githubusercontent.com/tt-a1i/archify/main/llms.txt
```

確認なしでインストールすることもできます。`--agent` は 1 つ、または切り替え対象ごとに繰り返します（`cursor`、`codex`、`claude-code`、`opencode`、`github-copilot`、`devin`）。`--copy` はシンボリックリンクではなくファイルをコピーします:

Cursor のみにインストールする場合:

```bash
npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent cursor --global --copy --yes
```

または、一覧のすべてのエージェントが必要な場合のみ（ネイティブ Windows では Devin は `--global` なしで別途インストールしてください）:

```bash
npx -y skills@latest add https://archify.si --skill archify --skill archify-pr --agent cursor --agent codex --agent claude-code --agent opencode --agent github-copilot --agent devin --global --copy --yes
```

既定のインストールには `archify-pr` コンパニオンが含まれます。ドキュメント、ロックファイル、整形などの小さな変更では静かに待機し、PR の準備中で実質的な diff があるときだけ図を提案します。エージェントのグローバルルールファイルに `[archify pr: on-demand]` を書くと提案を止められます。`/archify` だけを残す場合は `npx -y skills@latest remove archify-pr --agent cursor --global --yes` でコンパニオンを削除できます（プロジェクトのみのインストールでは `--global` を省きます）。すでに `/archify` だけを入れている場合は、`npx -y skills@latest add https://archify.si --skill archify-pr --agent cursor --global --copy --yes` でコンパニオンを追加できます。

<details>
<summary>その他のインストール方法と更新チェックの詳細</summary>

インストールせずに試す場合:

```bash
npx skills use tt-a1i/archify@archify --agent codex
```

[DSH コミュニティ版（任意）](integrations/deepseek-harness/README.md): `dsh plugin --profile web add @tt-a1i/archify-dsh@1.3.0`

[エージェント切り替え](https://archify.si/start?agent=cursor&type=architecture)は `cursor`、`codex`、`claude-code`、`opencode`、`github-copilot`、`devin` に対応しています。

Archify は固定の安定版マニフェストを GET して任意の更新リマインダーを表示することがありますが、更新をダウンロードしたりインストールしたりすることはありません。チェックに成功すると次回まで約 24 時間（±20%）待機し、失敗した場合はアクティブに使用していれば 6 時間後、その後は 24 時間後に再試行します。サーバーが受け取るのは通常の HTTP メタデータ（IP と時刻）だけで、バージョン、Agent、プロジェクトデータ、プロンプト、アカウント／デバイス ID、ETag は送信されません。更新するかどうか、いつ更新するかは常にあなたが決めます。`ARCHIFY_UPDATE_CHECK_DISABLED=1` を設定すると、ネットワーク通信とリマインダー状態の書き込みを無効化できます。時間のかかる確認はバックグラウンドで完了し、次回の納品時に通知できます。更新がある場合、幅と空きに余裕のある図では上部バーに、その他のページではフッターに閉じられる通知が表示されます。通知はオフラインで動作し、通信は行いません。Agent 用の更新プロンプトをワンクリックでコピーでき、リリースノートへのリンクもあります。`--no-update-notice` を指定するか `ARCHIFY_UPDATE_NOTICE_DISABLED=1` を設定すると、ページは変更されません。

</details>

### リリース情報を受け取る

- GitHub リポジトリ上部の **Watch → Custom → Releases** を選ぶと、新しいリリースの通知が届きます。Star だけでは通知されません。
- [リリースノートで変更点を確認](https://github.com/tt-a1i/archify/releases) · [フィードリーダーで購読](https://github.com/tt-a1i/archify/releases.atom)

更新チェックを備えたバージョンでは、図の出力時にも新しい安定版をお知らせできます。古いバージョンでこの機能を利用するには、手動で更新してください。更新のタイミングは自分で選べます。自動インストールは行いません。

### 2. 説明から始める — リポジトリは不要

```text
Use Archify to draw: Browser -> API -> Redis cache -> PostgreSQL fallback.
```

ソースを根拠にしたい場合は、リポジトリを開いてこう依頼します:

```text
Analyze this repository, then use archify to create a high-level runtime architecture diagram.
Show 8–12 core components, one primary path, external dependencies, and trust boundaries.
Put supporting detail in cards instead of adding more edges.
```

[リポジトリから図を作る](archify/references/repository-authoring.md)場合は、`draft` がコミット済みのソースを抜粋して `EVIDENCE.md` に保存します。Agent は根拠を確認し、`build --session <file> --patch patch.json` で図を生成して検証します。

Archify の組み込み機能 **アーキテクチャ診断**では、リポジトリ内の依存関係を放射状の星図と回転できる 3D モデルで確認できます。アーキテクチャ図の各コンポーネントに指摘件数を表示し、循環依存や図にない依存関係の根拠となるソースコードを開けます。リポジトリからアーキテクチャ図を作成する際、解析できるソースが見つかると、要約の最後に診断機能の案内が表示されます。図によっては、説明を開くボタンも表示されます。診断は同意を得てから起動します。[Code Analysis の使い方](archify/modules/code-analysis/docs/USAGE.md)を参照してください。

```text
Use archify Code Analysis on this repository: show module coupling, dependency cycles and hotspots.
```

### 3. チャットで調整する

`add Redis`、`move auth to the left`、`highlight the rollback path` のように、焦点を絞った依頼を続けてください。Archify は型付きソースを保持しているため、狙った箇所だけを反復できます。

## DeepSeek Harness で試す

<p align="center"><a href="integrations/deepseek-harness/README.md"><img src="docs/assets/archify-dsh-lockup.svg" alt="Archify × DSH" width="440" /></a></p>

Archify はコミュニティプラグイン **`@tt-a1i/archify-dsh`** を通じて [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness)（DSH）でも動きます。1.3.0 は Archify 3.5.0 と同梱の `archify-pr` Skill を含んでおり、コマンド 1 つで dsh セッションに図、PR 解説、1 ページの解説、コード分析が加わります。

```bash
dsh plugin --profile web add @tt-a1i/archify-dsh@1.3.0
```

あとは `Use the archify skill to map this repository's runtime architecture.` と頼むだけです。

<p align="center"><a href="integrations/deepseek-harness/README.md#install"><img src="https://img.shields.io/badge/Archify_%C3%97_DSH_%E3%82%92%E8%A9%A6%E3%81%99-%E3%82%A4%E3%83%B3%E3%82%B9%E3%83%88%E3%83%BC%E3%83%AB%E3%82%AC%E3%82%A4%E3%83%89_%E2%86%92-0856F5?style=for-the-badge" alt="Archify × DSH を試す：インストールガイド" /></a></p>

<sub>開発者プレビュー版 `@deepseek-ai/dsh@0.4.0-rc.2` 向けのコミュニティ統合です。アダプター Node: `^22.19.0 || >=24.0.0`、DSH ホスト Node: `^24.22.3 || >=26.13.1`（Node 22 でリリースゲート通過）。DeepSeek 公式製品ではありません。互換性、アップグレード、削除は[インストールガイド](integrations/deepseek-harness/README.md)を参照してください。</sub>

## 適切な図を選ぶ

<details>
<summary>10 種類の図、アーキテクチャの比較、サンプル</summary>


| 種類 | 向いている対象 | プロンプトに含めるもの |
|---|---|---|
| **Architecture** | コンポーネント、サービス、ストレージ、境界 | スコープ、主要コンポーネント、主経路 |
| **Workflow** | CI/CD、承認、ツール呼び出し、ランブック | 参加者、順序、分岐、例外 |
| **Sequence** | API 呼び出し、キャッシュフォールバック、認証、非同期トレース | 呼び出し元、呼び出し先、戻り、タイミング |
| **Data Flow** | パイプライン、リネージ、PII、コンシューマ | ソース、変換、ストア、境界 |
| **Lifecycle** | 状態、リトライ、待機、終端結果 | 状態、イベント、リトライとキャンセルの経路 |
| **ERD** | データベーススキーマ: テーブル、カラム、キー、カーディナリティ | テーブル、各カラムと型、主キー・外部キー・ユニークキー、リレーションのカーディナリティ |
| **Class** | クラス、インターフェース、主要メンバー、型同士の関係 | 型、主要メンバー、継承とインターフェース実装、コンポジション、依存 |
| **Tree** | 親が 1 つの階層: リポジトリ、モジュール、機能の分解 | ルート、階層、各ブランチの中身 |
| **Timeline** | いつ何が起きたか: インシデントレビュー、リリース履歴 | タイムゾーン付きのタイムスタンプ、イベント、ソースレーン、時刻が実測か説明用か |
| **Waterfall** | 1 つのリクエストやエージェント実行の時間の内訳 | スパン、開始時刻と所要時間、ネスト、所要時間が実測か説明用か |

Architecture の任意プロファイル `deployment-ownership` は、記述されたオーナー、リージョン配置、データベースのプライベートスコープ、名前付きの境界越えが欠けている場合は fail-closed で停止します。暗黙的に有効化されることはなく、ライブのインフラを検査することもありません。[検証済みのデプロイ実証](https://archify.si/gallery#proof-deployment-ownership)を参照してください。

設計や PR のレビューでは、Architecture Delta が検証済みの Before / Delta / After スナップショットを機械可読なレシート付きで比較します。記述された変更を選ぶか、有限でビューア専用の Review を 1 つ再生してください。影響度・リスク・マージ安全性を推測することはありません。

`node archify/bin/archify.mjs compare architecture base.json head.json architecture-delta.html --json`

[![追加・削除・変更・移動された記述済みの事実を示す Architecture Delta](docs/assets/architecture-delta-proof.jpg)](examples/checkout-platform-delta.html)

どれを選べばよいか分からない場合は、[インタラクティブなシナリオガイド](https://archify.si/guide)を使うか、依存関係ゼロの CLI に尋ねてください:

```bash
node archify/bin/archify.mjs guide "Show an API request with Redis cache miss"
node archify/bin/archify.mjs guide "Map Kafka topics, consumer groups, replay, and DLQ" --json
```

Workflow はレーンをまたいでもハッピーパスを明確に保ちます:

![Workflow の例](docs/assets/archify-workflow.png)

Sequence は 1 つのやり取りを時間軸で説明します:

![Sequence の例](docs/assets/archify-sequence.png)

Data Flow はデータの移動と機密性の境界を明示します:

![Data Flow の例](docs/assets/archify-dataflow.png)

Lifecycle は進行、待機、リトライ、終端結果を切り分けます:

![Lifecycle の例](docs/assets/archify-lifecycle.png)

3.1 で ERD、Class、Tree、Timeline、Waterfall が追加されました。

ERD は、テーブル、すべてのカラムとキー、リレーションのカーディナリティをまとめて示します:

![ERD の例: customer、order、payment、inventory、product、order_item テーブルをドメインごとにまとめた注文管理スキーマ](docs/assets/archify-erd.png)

Class は契約、主要メンバー、どの型がそれに依存し実装しているかを示します:

![Class の例: OrderService が PaymentGateway インターフェースに依存し、カードとウォレットのゲートウェイが実装する](docs/assets/archify-class.png)

Tree は機能の分解のような、親が 1 つの包含関係を示します:

![Tree の例: 注文、決済、運用の機能に分解された決済プラットフォーム](docs/assets/archify-tree.png)

Timeline はイベントを実時間に比例した 1 本の時間軸に置き、ソースごとにレーンを分けます:

![Timeline の例: リリース、監視、対応のイベントを 1 本の時間軸に並べた説明用の決済障害](docs/assets/archify-timeline.png)

Waterfall はネストや重なりのあるスパンのどこで時間がかかったかを示します:

![Waterfall の例: 在庫照会と割引計算が並行して走るチェックアウトリクエストの説明用の所要時間](docs/assets/archify-waterfall.png)

サンプルを開く: [`ERD`](https://archify.si/gallery/artifacts/orders.erd.html) · [`Class`](https://archify.si/gallery/artifacts/payments.class.html) · [`Tree`](https://archify.si/gallery/artifacts/payment-platform.tree.html) · [`Timeline`](https://archify.si/gallery/artifacts/payment-incident.timeline.html) · [`Waterfall`](https://archify.si/gallery/artifacts/checkout-request.waterfall.html)。Timeline と Waterfall の例は説明用のデータを使用しています。ログやトレースに基づく時刻や所要時間だけを実データとして扱ってください。

Architecture の例: [`web-app`](examples/web-app.html) · [`Archify pipeline`](examples/archify-repo.html) · [`grid placement`](examples/archify-repo-grid.html) · [`desktop agent`](examples/maka-architecture.html)

</details>

## Archify を選ぶ理由

| 構造を理解する | ストーリーをたどる |
|---|---|
| コードや説明から、コンポーネント、ワークフロー、関係を整理します。 | ノードを探索し、経路をたどり、任意のビューをリンクで共有します。 |
| **自分のやり方で拡張する** | **結果を共有する** |
| 編集可能なソースを保持したまま、オープンソースのコードや生成された HTML に独自のインタラクションやユースケースを積み上げられます。 | 単体で完結する HTML ファイルを共有するか、画像・動画・シェアカードとして書き出せます。 |

<details>
<summary>この体験を支えているエンジニアリング</summary>


- **レイアウトの判断を基本に、必要なら自動配置** — 階層、余白、経路、強調をエージェントが選択します。アーキテクチャ図では `layout.mode: "auto"` を指定すると、関係からコンポーネントを自動配置し、指定済みの位置と経路はそのまま保ちます。共有される自動接続点は決定論的に分散し、1 点に矢印が集中することはありません。
- **型付き JSON IR** — レンダラーが担うすべてのモードにスキーマと再現可能なソースがあります。
- **Showcase 検証** — スキーマ、レイアウト、HTML/SVG、経路、ラベルと経路の間隔を検査します。
- **失敗には修復レシートが付く** — `validate --json` と `deliver --json` は、Node のスタックトレースや当てずっぽうのリトライではなく、安定したルールコード、対象、計測された根拠、サポートされている修復手段のみを返します。
- **last-good のライブプレビュー** — 任意のデスクトップループが 1 つの JSON ファイルを監視し、最新の候補がすべてのゲートを通過したときだけ更新します。保存が不完全または不正な場合は、直前の検証済み図を表示し続けます。
- **誠実なインタラクション** — フォーカス、上流/下流の到達範囲、正確な経路、ロール比較、ストーリーは、記述済みのノードと関係のみを再利用し、トポロジーを捏造したりランタイム上の影響を主張したりしません。
- **ソースの根拠** — 根拠を持つノードのアクセシブルラベルには参照件数が含まれます。フォーカスすると、Passport で Git 検証済みのパスと（指定がある場合は）コミットに固定された行範囲を確認できます。
- **既定でポータブル** — 出力は 1 つの HTML ファイルです。図全体を書き出すときは、一時的な操作パネルや選択状態が除かれます。

Archify は汎用の作図エディタでも Mermaid のテーマでもありません。技術的な意図をコミュニケーションのための成果物に変えるツールです。

</details>

## 仕組み

<details>
<summary>生成、検証、プレビュー、デリバリーの詳細</summary>

| ステップ | 内容 |
|---|---|
| **Generate** | エージェントが説明から型付き JSON IR を生成します。 |
| **Validate** | 同梱のバリデータとレイアウトルールがソースを検査します。失敗時は、機械可読な JSON で修復すべき箇所を正確に示します。 |
| **Preview（任意）** | ループバック限定のデスクトップセッションが 1 つのソースを監視し、検証済みのリビジョンだけを再読み込みします。失敗時は last-good の成果物を保持します。 |
| **Deliver** | `deliver` が検査済みの HTML とレシートを書き込みます。ネイティブ図の `finalize` は続いてそのファイルの出所を厳密に検証し、ブラウザーで検査します。 |
| **Iterate** | 無関係な構造は安定させたまま、エージェントがソースを更新します。 |

よく使うリポジトリコマンド:

```bash
cd archify
node bin/archify.mjs doctor
node bin/archify.mjs demo /tmp/archify-demo
node bin/archify.mjs guide "Show CI/CD checks, approval, deploy, and rollback"
node bin/archify.mjs validate workflow examples/agent-tool-call.workflow.json --quality showcase --json
node bin/archify.mjs preview workflow examples/agent-tool-call.workflow.json /tmp/workflow.html --quality showcase
node bin/archify.mjs deliver workflow examples/agent-tool-call.workflow.json /tmp/workflow.html --quality showcase --open --json
```

`preview` はループバック限定の明示的なデスクトップモードです。`127.0.0.1` のランダムポートで 1 つの JSON ファイルを監視し、失敗時も直前の検証済み出力を保持し、Ctrl-C で停止し、生成 HTML にランタイムを追加しません。テスト時や URL を自分で開きたい場合は `--no-open` を使ってください。

`deliver --open` は、コミット後に一度だけ実行されるオプトインの受け渡しです。オープナーが失敗しても成功は維持され、JSON は stdout に、手動で開くための絶対パスは stderr に出力されます。

失敗時でも、`validate --json` と `deliver --json` は 1 つの JSON オブジェクトを出力します。編集可能な下書きは `diagnostics[]` の対象に対して `supportedFixes` の範囲で修正します。同じ問題が 2 回の修正で解消しなければ、計測結果や仕様を確認してもう一度だけ試し、残る問題を報告します。[修正回数は問題ごとに数えます](archify/references/delivery-contract.md#failed-finalize-and-candidate-repair)。目視確認は別途行います。

設定:

```json
{
  "meta": {
    "locale": "en",
    "visual_preset": "signal-flow"
  }
}
```

`meta.locale` はページタイトル、凡例、状態やエラーの表示、アクセシビリティ用のラベル、HTML/SVG の `lang` に適用されます。作成した図の文言はそのままです。Viewer には `en`、`zh-CN`、`zh-TW`、`es`、`ko`、`ar`、`ru`、`th`、`ja`、`pt-BR` の 10 言語が組み込まれています。`meta.translations` でメッセージのキーごとに訳文を指定すると、その項目だけを上書きできます。他の言語では [翻訳例](archify/examples/locales/) を参考に翻訳一式を指定してください。翻訳がない場合は英語に切り替わり、その旨が表示されます。

`meta.animation` は省略してください。Viewer は読者が Live を保存している場合を除き、Still で開きます。旧形式の `trace` と `none` も受け付けますが、起動時の動作には影響しません。

</details>

## 出力を探索して共有する

`meta.visual_preset` で初期スタイルを指定し、`S` キーで **8 種類のプリセット**を切り替えられます。`classic`（既定）、`signal-flow`、`blueprint`、`editorial` のほか、手描き・イラスト風の `sketch`、`pastel`、`playbook`、`notebook` があります。アーキテクチャ図、ワークフロー図、シーケンス図、データフロー図、ライフサイクル図では **49 種類のセマンティックアイコン**（および非表示用の `none`）も使えます。

単独で開いた HTML で **Shift+E** を押すと、[Direct Edit](archify/references/viewer-runtime.md#presets-and-direct-edit) でテキスト、スタイル、ノードの位置を微調整できます。Sequence、Timeline、Waterfall は位置が固定されています。**Done** をクリックする前に **`Ctrl`/`⌘` + `S`（Save）** を押すと編集済みの独立 HTML を保存できます（`archify preview` での上書き保存、対応ブラウザでの直接ファイル保存、またはダウンロード）。**Done** のみでは現在のブラウザセッション内に変更が保持され、ディスク上のファイルは上書きされません（`localStorage` が利用可能な場合はローカル下書きを復元できます）。

**Export → Excalidraw** または CLI の `export-excalidraw` で、編集可能な `.excalidraw` ファイルをオフラインで保存できます。

| 操作 | ショートカット |
|---|---|
| 事実ベースの Diagram Guide を開く | <kbd>?</kbd> |
| セマンティックノードを検索してフォーカス | <kbd>/</kbd> |
| 記述された上流/下流の到達範囲をトレース | ノードをフォーカス → `Upstream` / `Downstream` |
| 有向ルートを調べて経路を確認 | <kbd>R</kbd> または `PATH` |
| 1〜2 個のセマンティックロールを比較 | <kbd>L</kbd> または `LENS` |
| ライブの全体レーダーを開く | <kbd>M</kbd> または `MAP` |
| プレゼンテーションステージに入る | <kbd>F</kbd> |
| ストーリーを再生し、動画や編集可能なスライドに書き出す（ストーリー付きの図） | モーション操作 → `Story` · Export → `Story video` · CLI `archify story pptx` |
| Direct Edit で位置を揃え、編集済み HTML を保存する（`Ctrl`/`⌘` + `S`） | Viewer ツールバー → `Edit` または <kbd>Shift+E</kbd> |
| プリセットを切り替える / テーマを変える / Export を開く（`.excalidraw`、SVG、PNG、WebP、JPEG、WebM/MP4） | <kbd>S</kbd> / <kbd>T</kbd> / <kbd>E</kbd> |
| ズーム / リセット | <kbd>+</kbd> / <kbd>-</kbd> / <kbd>0</kbd> |

安定したリンクで `#focus=<id>`、`#focus=<id>&reach=upstream|downstream`、`#relation=<id>`、`#route=<source>~<target>`、`#lens=<kind>~<kind>` を復元できます。Live は一時停止するまで接続の流れを繰り返し、意味的なプレビューは有限のままです。モーションは `prefers-reduced-motion` を尊重し、正規のエクスポートには含まれません。

生成とビューアの完全な仕様は [`archify/SKILL.md`](archify/SKILL.md) にあります。

## インストール方法

手動でアップロードする場合は、[GitHub Releases](https://github.com/tt-a1i/archify/releases) の Archify 最新安定版から `archify.zip` をダウンロードしてください。

| 環境 | インストール先または方法 | 機能 |
|---|---|---|
| **Claude Code** | `~/.claude/skills/` または `.claude/skills/` | レンダラー + 検証ワークフローのフル機能 |
| **Codex CLI** | `~/.agents/skills/` または `.agents/skills/` | レンダラー + 検証ワークフローのフル機能 |
| **opencode** | `~/.config/opencode/skills/`、`.opencode/skills/`、または `.agents/skills/` | レンダラー + 検証ワークフローのフル機能 |
| **Claude.ai** | Settings → Capabilities → Skills から `archify.zip` をアップロード | サンドボックスでの Node.js 利用可否に依存 |
| **Project Knowledge** | プロジェクトに `archify.zip` をアップロード | プロンプト駆動のアーキテクチャフォールバック |
| **Hermes Agent** | 明示的に有効化: `hermes skills install skills-sh/tt-a1i/archify/archify -y` | コミュニティ版の Skill のみの統合。Node `>=18`。Nous 公式製品ではありません。テレメトリはありません。切り替え対象には含まれません。[詳細](integrations/hermes-agent/README.md)。 |
| **DeepSeek Harness** | 明示的に有効化: `dsh plugin --profile web add @tt-a1i/archify-dsh@1.3.0`。呼び出し: `Use the archify skill to map this repository's runtime architecture.` 削除: `dsh plugin --profile web remove @tt-a1i/archify-dsh` | 開発者プレビュー版 `@deepseek-ai/dsh@0.4.0-rc.2` 向けのコミュニティ統合。アダプター Node `^22.19.0 \|\| >=24.0.0`、ホスト Node `^24.22.3 \|\| >=26.13.1`（Node 22 でリリースゲート通過）。DeepSeek 公式製品ではなく、テレメトリもありません。シェルファイルには Web Produced Files ではなく、正確なワークスペースパスが必要です。[詳細](integrations/deepseek-harness/README.md)。 |

## リファレンスとスコープ

- [スキーマリファレンス](archify/schemas/README.md) · [Skill](archify/SKILL.md) · [サンプル](archify/examples/) · [エージェント向けの作図ルール](archify/references/authoring-defaults.md)
- [変更履歴](CHANGELOG.md)
- [ロードマップ](ROADMAP.md)
- [生成された Proof Lab](https://archify.si/gallery)

Skill CLI に組み込まれた自動ロスレス Mermaid パース、ホスティング型の共有、本格的な WYSIWYG 作図スイートは現在の対象外です。6 種類の Mermaid 図（`flowchart`・`sequenceDiagram`・`stateDiagram-v2`・`erDiagram`・`classDiagram`・`timeline`）をブラウザ内で即座に変換するには、アップロード不要の [archify.si/mermaid-editor](https://archify.si/mermaid-editor) を利用してください。生成後はオフラインの **Direct Edit** で、ガイドに沿った位置合わせ、複数選択、スタイルの調整、そして編集した独立 HTML の保存（`Ctrl`/`⌘` + `S`）ができます。アーキテクチャ図では `layout.mode: "auto"` で自動配置を有効にできます。他の図はそれぞれのレンダラーのレイアウト規則に従います。たとえばツリー図では、指定した親子関係からノードの位置を計算します。

## コミュニティ

👋 **Archify コミュニティへようこそ！**

他のユーザーや開発者とつながり、アイデアを共有し、機能を提案し、バグを報告し、開発について議論して、一緒に Archify をより良くしていきましょう。

- <img src="docs/assets/community/discord.svg" alt="" width="18" /> [Discord](https://discord.gg/6xWMjgCeUq)
- <img src="docs/assets/community/wechat.svg" alt="" width="18" /> WeChat: 下の QR コードをスキャンしてください。WeChat のグループコードは定期的に失効します。失効していた場合は、Discord か QQ で最新のコードを尋ねてください。
- <img src="docs/assets/community/qq.svg" alt="" width="18" /> QQ グループ: `1121948602`

<table>
<tr>
  <td align="center"><strong><img src="docs/assets/community/wechat.svg" alt="" width="18" /> WeChat</strong><br/><img src="docs/assets/community/wechat-qr.png" alt="Archify Official WeChat group QR code" width="300" height="300" /></td>
  <td align="center"><strong><img src="docs/assets/community/qq.svg" alt="" width="18" /> QQ</strong><br/><img src="docs/assets/community/qq-qr.png" alt="Archify Official QQ group QR code" width="300" height="300" /></td>
</tr>
</table>

<a id="official-services"></a>

## 公式リンクと第三者サービス

- **オープンソースプロジェクト：** 現在のソースコードとそれから構築したパッケージには [Apache-2.0 ライセンス](LICENSE)が適用され、過去のリリースは元の許諾を維持します。
- **パッケージ名の混同注意：** `@tt-a1i/archify` と `@tt-a1i/archify-mcp` はまだ npm に公開されておらず、Homebrew の Formula もまだ公開されていません。npm 上の無関係なパッケージ `archify@0.0.4` は本プロジェクトとは**別物**です。
- **公式サイト：** [archify.si](https://archify.si) は現在、プロジェクトの紹介、サンプル、インストール手順を提供しています。
- **第三者サービス：** 料金、データの取り扱い、サポートは各運営者が決定します。名称やドメインが似ていても、公式の提携を意味するものではありません。

## ライセンス

[Apache-2.0](LICENSE) — 自由に利用・改変・配布できます。

過去の MIT 許諾は引き続き有効です。[NOTICE](NOTICE) と [LICENSE-MIT](LICENSE-MIT) を参照してください。第三者コンポーネントには各自のライセンスが適用されます。ソフトウェアの許諾はユーザー作成コンテンツの権利を変更せず、Archify の商標を一般的に使用する権利も付与しません。

## コントリビュート

Archify をベースに独立したパッケージを作成した方は、[コミュニティカタログに登録](community/README.md#submitting-a-package)できます。ガイドには折りたたみ式の例と中国語の手順もあります。

Issue、プルリクエスト、実際の図の投稿を歓迎します。まずは[コントリビューションガイド](CONTRIBUTING.md)をご覧ください。不具合は再現可能なバグ報告フォームから、検証済みの図は[コミュニティショーケースフォーム](https://github.com/tt-a1i/archify/issues/new?template=showcase.yml)から投稿できます。過去のバイナリ履歴を避けて軽量にクローンする場合は `git clone --filter=blob:none https://github.com/tt-a1i/archify.git` を推奨します。&nbsp;·&nbsp;[LINUX&nbsp;DO](https://linux.do)

## Archify を支援する

Archify が役に立ったら、継続的な開発をご支援いただけるとうれしいです。プロジェクトへの応援、ありがとうございます ❤️

<details>
<summary>WeChat Pay で支援する</summary>

WeChat で下の QR コードをスキャンするか、画像を保存して WeChat で読み取ってください。

<p align="center"><img src="docs/assets/support/wechat-pay.png" alt="Archify の開発者を支援する WeChat Pay の QR コード" width="240" /></p>

</details>

<details>
<summary>Alipay で支援する</summary>

Alipay で下の QR コードをスキャンするか、画像を保存して Alipay で読み取ってください。

<p align="center"><img src="docs/assets/support/alipay.png" alt="Archify の開発者を支援する Alipay の QR コード（氏名は非表示）" width="240" /></p>

</details>

利用、共有、不具合の報告、改善への貢献も、プロジェクトの支えになります。

## コントリビューター

Archify の開発を支えてくれたすべての人に感謝します。[フォローしてみてください。](https://github.com/tt-a1i/archify/graphs/contributors) ❤️ · [archify.si でコントリビューターを探す ↗](https://archify.si/contributors)

<p align="center"><a href="https://github.com/tt-a1i/archify/graphs/contributors"><img alt="Archify のコントリビューター" src="https://raw.githubusercontent.com/tt-a1i/archify/contributors/contributors.svg" width="1000" /></a></p>

## Star History

<p align="center"><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/tt-a1i/archify/star-history/assets/star-history-dark.svg" /><img alt="Star History" src="https://raw.githubusercontent.com/tt-a1i/archify/star-history/assets/star-history-light.svg" /></picture></p>

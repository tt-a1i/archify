# Archify PR #1560 人間レビュー対応報告書 — Phase 3

**判定は COMPLETE。** 人間が確定した21項目のうち、11件を実装し、8件で現行契約を確認した。診断コンテキストの設計1件を将来課題、検証証跡の配布1件を後続フェーズに引き継ぐ。実装用 worktree で対象テスト283件が成功し、失敗・スキップはともに0件だった。Windows 上の Chrome でもエラーから正常なプレビューに復帰した。

対象は [PR #1560](https://github.com/tt-a1i/archify/pull/1560)。[Issue #1450 の承認コメント](https://github.com/tt-a1i/archify/issues/1450#issuecomment-7281570101) と人間レビューの決定に従い、CLI と Browser が同じ Workflow コアを呼ぶ Spike の範囲で実装した。

## 1. 全21件の対応台帳

「関連コミット」は実装・テスト・書式に変更を加えたリビジョン。現行維持項目は、その契約を確かめたテストまたは最終コードも記載した。

| ID | 確定方針 | 今回の対応結果 | 関連コミット | 検証結果 | 残作業 |
|---|---|---|---|---|---|
| HR-01 | 新設した長い1行関数を展開 | IMPLEMENTED | `6a98c9ef`、`47ec4a4e` | 6ゲート、ブランド登録、CLI、凡例、変更マーク、診断の互換テスト成功 | — |
| HR-02 | 翻訳ファクトリ内の既存インデントを維持 | VERIFIED_KEEP | `b068cb7c`、`47ec4a4e` | 旧コード本体の字下げを維持。新設した戻り値だけを複数行化 | Phase 5 で理由を説明 |
| HR-03 | 条件・分割代入・呼び出しを読みやすくする | IMPLEMENTED | `6a98c9ef`、`47ec4a4e` | 診断索引、Git notice、ブランド判定、i18n の公開一覧、修正候補の順序を確認 | — |
| HR-04 | 追加した静的 import を冒頭に集約 | IMPLEMENTED | `47ec4a4e` | CLI・診断・Browser の静的依存に循環0。遅延 import と相互のロード順も合格 | — |
| HR-05 | 05-guard と既存の読取側ガード2つ | IMPLEMENTED | `7a2b1012`、`78cb83c9`、`47ec4a4e` | 通常時の早期 return、遅延ロード、案Dの完全結果70/70一致 | — |
| HR-06 | 隔離開始時に抑制深度を初期化し、終了時に復元 | VERIFIED_KEEP | `7a2b1012` | 外側が抑制中でも詳細診断を保持。初期化を外した対照だけが失敗 | — |
| HR-07 | 呼び出し単位の診断コンテキストを将来検討 | DEFERRED | `47ec4a4e` で現行確認 | 同期隔離、異なるポリシーの交互実行、例外復元が成功 | Phase 5 で将来設計として明記 |
| HR-08 | 既存キーを上流の NUL 表記へ戻す | IMPLEMENTED | `6f3c10a9` | 上流と同じ2バイト。実行時の重複排除に合格、新設キーは従来のエスケープ表記 | 表記統一は独立 PR の候補 |
| HR-09 | 上流の HTML エスケープ実装を維持 | IMPLEMENTED | `b068cb7c` | 原典220バイト、7入力、関数の同一性、SVG・HTML golden が一致 | 一般的な統合は独立 PR の候補 |
| HR-10 | 文書単位の翻訳方式Aを維持 | VERIFIED_KEEP | `b068cb7c`、`47ec4a4e` | 登録済み Node 翻訳の優先、Browser の隔離、検証後の初期化と再利用が合格 | — |
| HR-11 | Node の品質プロファイル決定を6ラッパーで共有 | IMPLEMENTED | `6a98c9ef` | 上流比較450/450一致。凍結 options での再実行も一致 | — |
| HR-12 | 品質コアの恒等関数・未使用引数を削除 | IMPLEMENTED | `6a98c9ef` | 6ゲートの既定値、geometry、Workflow SVG 品質テストが合格 | — |
| HR-13 | SVG 属性生成の環境変数フォールバックを維持 | VERIFIED_KEEP | `6a98c9ef`、`47ec4a4e` | 引数・文書・ENV・呼び出し時変更について SVG 属性と診断が一致 | — |
| HR-14 | 2つの互換モジュールから内部4関数の再公開を除去 | IMPLEMENTED | `7a2b1012`、`78cb83c9`、`e66dea8d` | 上流の13モジュールと比較。公開名の欠落・型・arity の変更は0 | — |
| HR-15 | Browser 独自の失敗 receipt を維持 | VERIFIED_KEEP | `e66dea8d`、`47ec4a4e` | ブランド拒否時の `receipt.ok === false` と診断が一致 | — |
| HR-16 | Git notice・ブランド判定を schema より先に実行 | VERIFIED_KEEP | `e66dea8d`、`47ec4a4e` | 不正 locale とブランドを併記してもブランド診断と Git notice を返す | — |
| HR-17 | プリセット・外部ブランドをともに拒否 | VERIFIED_KEEP | `e66dea8d`、`47ec4a4e` | 診断の両ポリシーで拒否し、Browser の依存にブランドカタログなし | Phase 5 で Spike 独自の制約と説明 |
| HR-18 | locale 生成と正式な鮮度検査を維持 | VERIFIED_KEEP | `173a78af` | `test:generated` で Browser locale を含む生成物・golden が合格 | — |
| HR-19 | 検証アプリを独立 pnpm 環境に移行 | IMPLEMENTED | `3d1590e4` | frozen install、本番ビルド、Chrome、ローカルリンクの実体確認に成功 | — |
| HR-20 | 契約に合わせてテストを追加・整理 | IMPLEMENTED | `7a2b1012`、`6f3c10a9`、`e66dea8d`、`173a78af` | 早期 return・API 漏出を Red で再現。AST・実行時重複排除・正式な鮮度検査を維持 | — |
| HR-21 | 最終検証の詳細証跡を ZIP にまとめる | NEXT_PHASE | `47ec4a4e` 時点の成果物を確認 | 既存の詳細報告・JSON・画像・配布 ZIP の blob を維持 | Phase 4 の結果を加えて Phase 5 で添付 |

## 2. 実装内容と不採用案の照合

### 診断の記録と隔離（HR-05〜08、14、20）

- `archify/renderers/shared/diagnostics-core.mjs` の `recordDiagnostic()` は、索引無効時または抑制中に診断を正規化する前に戻る。`throwDiagnosticProblems()` は明示された詳細を先に消費し、残りを索引から取るのはポリシー有効時だけとした。`diagnostics.mjs` の `rendererFailure()` も従来どおり JSON モードでだけ記録を参照する。05-gate、05-bare は採用していない。
- validator が先にロードされたプロセスでは、後から通常モードを選んでも過去の記録は存在し得る。読取側ガードを片方ずつ取り除いた対照で、今回の遅延 import テストはそれぞれ失敗した。通常モードの期待値は `layout/constraint`。
- `withIsolatedDiagnosticRecording()` は抑制深度を退避し、隔離開始時に0にし、`finally` で深度・索引・記録を復元する。外側を抑制した状態で公開コンパイラを呼ぶと、詳細モードでは `composition/label-canvas-containment` を保持した。初期化を取り除いた対照では `layout/constraint` に退行した。06-inherit、06-public、および呼び出し単位への全面移行は取り込んでいない。
- 上流の `shared/diagnostics.mjs` と現在のコアから既存の重複排除キー行をバイト単位で照合した。コード・メッセージ・subject の区切り2か所を復元し、新しい Workflow の採用結果キーは PR HEAD と一致する。`test/diagnostics-portable-state.test.mjs` では表記固定テストを外し、同一・別コード・別メッセージ・別 subject の挙動を残した。

### 翻訳・エスケープ・可読性（HR-01〜04、09、10）

- `shared/i18n-core.mjs` に上流の `ESCAPE_MAP` と `escapeHtml()` を戻し、`utils-core.mjs` は同じ関数を `esc` として提供する。Node の i18n・utils の公開経路でも同一関数。上流実装の検証入力、全9件の pre-spike fixture、他図種を含む golden、Chrome の著者入力で出力を確認した。
- 方式Aの `createI18n()`、`createDocumentI18n()`、`useRegisteredLocale` を維持した。Node は登録済み翻訳を優先し、Browser は文書ごとに解決する。Workflow コアは schema 通過後に `i18n.initialize()` を呼び、再試行も同一の文書コンテキストを使う。共有翻訳状態へ戻す B・B改・C は取り込んでいない。
- `geometry.mjs` の6ラッパー、`brand-marks-core.mjs` の登録関数、`legend.mjs`・`change-marks.mjs`・`cli.mjs` の互換ラッパーと診断の新設関数を展開した。Browser の Git・ブランド条件、i18n の export / return、Node adapter、修正候補の処理順を複数行で追える形にした。検証アプリの診断表示と待機・エラー出力も対象とした。
- `cli.mjs` の diagram-core import、`diagnostics.mjs` の診断コア import を冒頭へ集約した。Browser 入口22、Node の diagnostics 入口2、cli 入口21の到達モジュールについて静的 import / 再 export の循環は0。`createI18n()` 内に移動した既存の宣言と本体は元のインデントを意図的に維持した。ファイル全体へのフォーマッター適用は行っていない。

### 品質ゲートと SVG（HR-11〜13）

- `shared/geometry.mjs` の非公開 `nodeGateOptions()` を crossing、ambiguous corridor、border run、route rhythm、label route clearance、label canvas containment の各ラッパーから呼ぶ。options をコピーし、`profileIsAuthoritative` が真なら引数、それ以外は呼び出し時の ENV、次に引数を使う。最初の2ゲートに元からあった `standard` 既定値も維持した。
- `geometry-core.mjs` の恒等関数 `qualityProfileForGate()`、6か所の未使用フラグ、`workflow-compiler-core.mjs` の対応する6引数を除去した。Node 入口のフラグは有効。SVG 用の `svgRootAttrs` は `cli.mjs` と `workflow-compiler.mjs` それぞれで従来の引数・ENV フォールバックを保持し、品質ゲートの解決関数へ統合していない。

### 公開範囲と Browser の失敗契約（HR-14〜17）

- `shared/brand-marks.mjs` は `registerBrandMark`、`shared/diagnostics.mjs` は `normalizedDiagnostic`、`recordedDiagnostics`、`setDiagnosticMessageLookup` の再公開を取り除いた。コアからの内部利用を維持した。問題のなかった互換モジュールの再 export は変更していない。既存13モジュールの上流との差は意図した `shared/i18n.createDocumentI18n` の追加だけだった。Browser の実験用ファクトリ・既定入口も実行確認した。
- コアの `compilerFailure()` は非公開のままで、Browser のブランド拒否はアダプターが `{ contract, ok: false, diagnostics }` を組み立てる。Browser 固有の Git notice とブランド検査はコア呼び出しの前にある。schema 優先、二重検証、post-validation callback、プリセット対応、カタログ同梱は導入していない。
- 新たな混在入力テストは、数値 locale、`github`、ノードの sources を一緒に渡し、ブランド診断、そのパス、receipt、Git notice を照合する。普通の JSON だけで既存の診断優先順を観測できるため、この契約をテストとして残した。HR-16 の不採用案に依存する getter や notice の新仕様は追加していない。

### 生成・パッケージ・証跡（HR-18〜21）

- 既存 locales と manifest を原典とし、`generate-browser-locales.mjs`、`generated-browser-locales.mjs`、既存の生成・検査スクリプトと CI を維持。Browser テスト内の二重の鮮度検査と `visited.size > 10` を除き、到達依存を検査する AST テストを維持した。
- `experiments/workflow-browser` に専用の `pnpm-workspace.yaml` と `pnpm-lock.yaml` を置いた。`package.json` に `pnpm@12.21.0` を固定し、Archify は `link:../../archify`、ビルド許可は esbuild。Vite 6.4.1、playwright-core 1.58.2 を維持し、npm の lockfile を除いた。README の実行手順を更新した。root の workspace・lockfile・package.json、CI、.gitattributes はレビュー対象 HEAD と同一。過去の npm 検証記録は当時のまま保持している。
- 今回のログ・比較結果は実装用 worktree の `out/hr/`、新しい Chrome の JSON・画像は `out/workflow-browser/` にある。既存成果物を削除せず、後続の最終検証から区別して保持した。

## 3. テストと比較

Windows x64（10.0.26300）、Node 24.22.1、pnpm 12.21.0、Google Chrome 158.0.8127.90。`I` は実装用 worktree のルート。最終コード `47ec4a4e` を実行した。下表の件数を伴うテストは成功／失敗／スキップの順。

| 実行場所・コマンド | 検証対象 | 結果 |
|---|---|---|
| I で `node --test` ＋下記14ファイル | 診断、過去 fixture の SVG・receipt・diagnostics、他図種、翻訳、品質、公開範囲 | 274 / 0 / 0 |
| I で `node --test archify/modules/code-analysis/test/extract-self.test.mjs` | 自己解析を2回実施。決定性、validator の import、未解決の相対 import、ファイル役割 | 1 / 0 / 0 |
| I で `node --test test/i18n-browser.test.mjs`、`ARCHIFY_CHROME` を実 Chrome に指定 | 韓国語・日本語の成果物、多言語 Viewer・操作・アクセシビリティ | 8 / 0 / 0 |
| I で `pnpm run test:generated` | viewer、ブランド、validator、Browser locale、release identity、golden | 6工程成功。golden 内の ok 表示58件 |
| I で `node out/hr/matrix.mjs` を通常と JSON の別プロセスで実行 | 35入力×2ポリシー。Node と同設定 Browser の結果全体、既定 Browser、入力不変 | 70 / 0 / 0。各モードで正常20・異常15、verified repair 3。70件の結果ハッシュもレビュー時 HEAD と一致 |
| I で `node ../hr1560-investigation/investigation/gates.mjs` | ENV 5通り× authoritative 3通り× profile 5通り×6ゲート。detached 上流と比較 | 450 / 0 / 0。うち19条件で実際に診断。凍結 options と入出力比較付きでも450件一致 |
| I で `node ../hr1560-investigation/investigation/exports.mjs ../workflow-browser-support/out/full-comparison/base .` | 既存13モジュールの export 名、型、関数 arity | 13モジュール照合。欠落0、変更0、意図した追加1 |
| I で `node out/hr/escape.mjs`、`node out/hr/contracts.mjs` | エスケープ、原典のキー、ローカルリンク、依存循環、公開範囲と比較結果の再照合 | 7入力一致、関数同一。構造・結果のアサーションすべて成功 |
| I とアプリでそれぞれ `pnpm install --frozen-lockfile`、アプリで `pnpm run build`、`pnpm test` | 独立 lockfile、ローカルの archify 実体、本番バンドル、実 Chrome での復旧 | 全て終了コード0。オフラインで正常→JSON構文エラー→意味エラー→正常。ページ例外・外部要求・CSP違反は各0 |
| I で `git diff --check 8a8513a0 HEAD` | パッチの空白エラー | 0 |

14ファイルの再実行コマンド（リポジトリルートで1行として実行）：

```sh
node --test test/diagnostics-portable-state.test.mjs test/legacy-renderer-diagnostics.test.mjs test/workflow-browser-compiler.test.mjs test/workflow-browser-diagnostic-options.test.mjs test/workflow-i18n-compatibility.test.mjs test/workflow-svg-quality-compatibility.test.mjs test/geometry.test.mjs test/renderer-compatibility-exports.test.mjs test/i18n.test.mjs test/legend-contract.test.mjs test/change-marks.test.mjs test/semantic-legend-gateway.test.mjs test/erd-i18n.test.mjs test/brand-marks.test.mjs
```

比較用の `out/hr/matrix.mjs` は、調査資料の `investigation/matrix.mjs` のコンパイラ import を実装用 worktree へ向けたもの。入力は保持済みの探索・対照 fixture と crossing / placement の修正候補。欠損入力は0。`ARCHIFY_QUALITY_PROFILE` を空にし、`ARCHIFY_DIAGNOSTIC_FORMAT` を空または `json` にした。結果全体を先に deepEqual し、後から保存済みのレビュー時ハッシュとも照合した。

**Red → Green。** `7a2b1012` では診断オプション・公開範囲の2ファイルで9成功・3失敗・0スキップ。通常モードが getter を読んだこと、および2つの互換モジュールから内部関数が見えたことを再現した。修正と混在入力の追加後、同じ2ファイルで13成功・0失敗・0スキップ。既存動作を保持する項目は開始時から Green。さらに最終コードの一時コピーで、索引利用ガード、rendererFailure のガード、抑制の深度初期化を1つずつ外し、各対象テストが意図した診断コードの違いで失敗することを確認した。対照は `out/hr` 内に限った。

Chrome の本番 JS は1,493,561 bytes（Vite 表示 gzip 218.38 kB）。大きなチャンクの警告が1件出た。オフライン切替後の異常入力では古い画像が消え、修正後は有効な画像と空の診断に戻った。不正 locale 4種類、著者文字列のエスケープ、3・20・100ノードの各5サンプルも検証した。[Chrome の実測 JSON](out/workflow-browser/verification.json) と [再表示時の画像](out/workflow-browser/recovered.png)。

対象テストで既存失敗・新規失敗ともに観測されなかった。全 OS・Node バージョンでの適合、WebView2 実機および配布物は今回の結果の適用範囲外。Linux CI の Tab-focus は未解決で、原因の帰属は保留している。

## 4. 暫定差分

左が追加、右が削除。`Git` は通常の `git diff --numstat`、`text` は NUL のあるソースもテキストとして数えた値。`移動除外後` は同じ旧行・新行を2度使わず、追跡した旧モジュール→コア、続いて同一ファイル内の同一行ブロックを対応付けた残り。`コメント・空行` はその残りの JS/CSS の独立コメント行・空行の内数。本表は実装コード `47ec4a4e` までとし、報告書を加えた最終値も下に示す。

| 基準 | 区分 | Git | text | 移動除外後 | コメント・空行 |
|---|---|---:|---:|---:|---:|
| レビュー対象 HEAD | 製品 | +176 -67 | +195 -74 | **+192 -71** | +18 -3 |
| 同上 | テスト・fixture | +63 -14 | +63 -14 | +63 -14 | +5 -1 |
| 同上 | 検証アプリ | +40 -10 | +40 -10 | +40 -10 | +0 -0 |
| 同上 | 文書 | +8 -8 | +8 -8 | +8 -8 | 対象外 |
| 同上 | 生成データ・lock・検証証跡 | +844 -1191 | +844 -1191 | +844 -1191 | +0 -0 |
| 同上 | 計（26ファイル） | +1131 -1290 | +1150 -1297 | +1147 -1294 | +23 -4 |
| 上流 | 製品 | +9892 -9625 | +10030 -9724 | **+407 -101** | +46 -11 |
| 同上 | テスト・fixture | +911 -1 | +911 -1 | +911 -1 | +44 -0 |
| 同上 | 検証アプリ | +296 -0 | +296 -0 | +296 -0 | +13 -0 |
| 同上 | 文書 | +147 -0 | +147 -0 | +147 -0 | 対象外 |
| 同上 | 生成データ・lock・検証証跡 | +4723 -0 | +4723 -0 | +4723 -0 | +1 -0 |
| 同上 | 計（62ファイル） | +15969 -9626 | +16107 -9725 | +6484 -102 | +104 -11 |

本報告書（文書 `+161 -0`）を含む最終値は、レビュー対象 HEAD 比で27ファイル、通常 `+1292 -1290`、text `+1311 -1297`、移動除外後 `+1308 -1294`。上流比で63ファイル、通常 `+16130 -9626`、text `+16268 -9725`、移動除外後 `+6645 -102`。いずれも製品・テスト等の内訳は上表と同じで、文書の追加だけが増える。

- Phase 1 の `measure.py` の行対応アルゴリズムを新リビジョンに実行した。レビュー対象比は3行、上流比は9,623行の移動を除外した。README は文書、履歴報告2本・測定 JSON・lockfile・必要な生成物は「生成データ・lock・検証証跡」。画像・配布 ZIP はファイル数に含み、行数から除いた。[機械集計](out/hr/metrics.json)
- 書式・可読性の専用コミット `47ec4a4e` は text で計 `+163 -45`（製品 `+130 -36`、アプリ `+33 -9`）。移動除外後の製品は `+127 -33`、そのうち独立コメント・空行は `+7 -1`。局所変数への分割、同じ優先順の分岐への展開を含む。コミット間で同じ行に触れるため、これを累積値から単純に引いて純ロジック行数とはしない。Phase 1 の上流比製品 `+280 -95`（レビュー HEAD）と `+342 -116`（不採用案を含む試作）は参考値。
- HR-08 の影響で通常 Git はレビュー対象比で `diagnostics-core.mjs` を binary と判定する。`git diff --text -U0` の行は同ファイル `+19 -7`。上流比では同コア `+126 -0`、旧 `diagnostics.mjs` の同一パス `+12 -99`。この2ファイルを text 列に含めてから旧→新を対応付けた。新規キーへの NUL 置換や .gitattributes の変更はない。
- 行単位の測定は改名・分割後に文面まで変わった行や単独の括弧を必ずしも移動と認識しない。コメント内包行もコード行として扱う。差分の意味は行数、専用コミットおよび検証結果を合わせて判断する。

## 5. 後続フェーズへの申し送り

| フェーズ | 作業と判断材料 |
|---|---|
| Phase 4 | 実装レビュー後の最終リビジョンで全回帰、サポート対象 Node バージョン別の比較、MaCaEditor / WebView2 実機を実施。CLI・Browser の生 SVG・診断・receipt を再照合し、配布 ZIP の再生成・内容と動作の検証、最終差分集計を行う。 |
| Phase 5 | PR 本文には、HR-02 は上流との行比較のためのインデント維持、HR-07 は正式ライブラリ化時の呼び出し単位診断コンテキスト、HR-17 は Spike が選んだブランド一律拒否と明記する。プリセット対応は将来候補。Linux CI の Tab-focus は原因未確定として記述する。 |
| Phase 5・HR-21 | Git に残す対象は製品、テスト・fixture、検証アプリ、README・再現手順、必要な生成データ、lockfile、ライセンス。詳細・中間報告、計測 JSON、ソース比較、実機画像などの証跡は最終検証後に ZIP にまとめて PR に添付する。証跡 ZIP は原則 Git 管理外とし、上流が希望した項目はその時点で追加する。 |
| Phase 6 | 人間が実装と証跡を最終レビューし、反映可否を決定。別途の依頼のもとで対象 PR に反映し、公開状態・レビュー依頼先を確認して正式レビューを依頼する。 |
| 独立 PR 候補 | HR-08 は既存 NUL の表記だけをランタイム同値のまま変更。HR-09 は共通 HTML エスケープ整理の対象・公開契約を別途決めて出力を比較する。どちらの作成・マージも #1560 の前提には置かない。 |

CodeRabbit の Contribution Scope 指摘への回答案（Phase 5 の草案）：

> This spike exposes the existing Workflow compiler to a browser through a shared core. The Node adapters retain CLI diagnostics, locale registration, and SVG quality behavior. The standalone demo has its own pnpm workspace. We kept the browser-specific brand restriction in the adapter and measured source movement separately from changes. The final validation archive will carry the detailed evidence. The Linux Tab-focus failure is still unresolved.

今回の21項目で追加の設計裁定を要するものはない。Phase 4 着手とその後の PR 反映可否は、人間が今回の実装を確認した後に判断する。

## 6. Git 作業記録

- 実装用 worktree は `F:/project/archify/.worktrees/hr1560-implementation`、ブランチは `codex/hr1560-implementation`。開始時の PR HEAD `8a8513a02950bc3a4401c83188f9b8df3b5951cc` から直接分岐。上流比較元は `506ec6d1e903bccf455660c903944f4275e369c1`。
- 調査用 `codex/hr1560-investigation` は `f4593a84ff93bc0c3396525053ec92732ccd98ad` のまま clean。試作 `77f79219fb555472c660c4e28e5f28bc6dad592c` は参照用に保持。調査試作の merge・cherry-pick・一括コピーは行っていない。最初に両モジュールの API テストをまとめて Red にし、ブランド側の修正は D で行った。E の install 後、書式整理 F を含むリビジョンで本番ビルドと Chrome 検証を行い、その実行を G の証跡にも使った。
- 既存13 worktree をすべて保持。内訳は main、調査用、backward-compatibility-audit とその配下の option-d-product / option-d-tested、diagnostic-options、final-compatibility、final-diagnostics、final-i18n、support とその配下の zip-clean / full-comparison/base / full-comparison/head。main の既存 `?? .worktrees/` は開始時と同じ。
- GitHub の開始時・終了時の照会では `codex/workflow-browser-support` → `dev`、同じ HEAD、OPEN / Draft、reviewRequests は空、本文長14,316。作業は実装用ブランチのローカルコミットに限定した。push、PR 本文・チェックボックス・Draft・レビュー依頼の更新、コメント投稿は行っていない。

| コミット（古い順） | 内容 |
|---|---|
| `7a2b1012` | HR-05・06・14・20。診断と公開範囲の回帰テスト |
| `78cb83c9` | HR-05・14。05-guard と診断 API の公開範囲 |
| `6f3c10a9` | HR-08・20。上流キーのバイト復元と表記テスト整理 |
| `b068cb7c` | HR-09・10。上流 HTML エスケープと同一関数への委譲 |
| `6a98c9ef` | HR-11・12。品質ゲートの Node・コアの責務 |
| `e66dea8d` | HR-14〜17。ブランド登録の公開範囲と混在入力の既存契約 |
| `3d1590e4` | HR-19。独立 pnpm アプリと再現手順 |
| `173a78af` | HR-18・20。正式な生成物検査に一本化 |
| `47ec4a4e` | HR-01〜04。新設アダプター・条件・import の可読性 |
| 本報告書のコミット | HR-01〜21。対象検証、差分、後続フェーズへの引き継ぎ |

最終実装コードの完全な SHA は `47ec4a4e40bb62bbbe2dfd7fc58a5ea526a503f9`。報告書自身を含む最終コミットの完全な SHA とコミット後の `git status --porcelain` は、コミット後に採取した[最終 Git 記録](out/hr/phase3-final.json)に収録した。履歴からは `git log -1 --format=%H -- HUMAN_REVIEW_IMPLEMENTATION.md` で同じ SHA を取得できる。実装用 worktree は clean の状態で保持し、除外済みの検証ログを同じ場所に残した。

# MAJEL P1/P2 候補 OSS 調査 (survey only, 2026-12-12)

前提: Pi 5 8GB CPU / k3s、app = Node.js 26 (type stripping, erasable TS のみ)、voice = Python 3.14、ローカル LLM = llama-server (OpenAI 互換, LFM3-1.7B)。要件: 既定で完全ローカル (会話・記憶・tool 結果を外部 LLM へ送らない、telemetry なし)、credentials は executor のみ、日本語。

調査方法: `gh api` / `git ls-remote` で tag と SHA を固定、shallow/sparse clone でソースを読む (scratchpad 内のみ、install なし)、`npm view` / PyPI JSON でメタデータ。FTS5 のみ Node 26.14.0 の `node:sqlite` で実測。Stars は見ていない。

## 一覧

| 候補 | tag / SHA | License | 最終 release | 提案 |
|---|---|---|---|---|
| chrono-node | v2.10.3 / d4fe7e3 | MIT | 2026-10-12 | REFERENCE |
| scikit-learn | 1.10.0 / 6bc0bbc | BSD-3-Clause | 2026-12-10 | ADOPT (dev-time のみ) |
| Pi (earendil-works/pi) | v1.9.1 / 85d8aa1 | MIT | 2026-12-10 | REFERENCE |
| Vercel AI SDK | ai@7.1.4 / 5d87b5f | Apache-2.0 | 2026-12 (npm latest) | REFERENCE |
| Pydantic AI | v2.80.0 / 6a0ed55 | MIT | 2026-12-09 | REFERENCE (app には不採用) |
| XState v5 | xstate@5.33.5 / 54e82ec | MIT | 2026-12-06 | DEFER |
| fast-check | v4.11.0 / 60d68ef | MIT | 2026-11-21 | ADOPT (devDependency) |
| OpenClaw | v2026.12.8 / d62c572 | MIT | 2026-12-10 | REFERENCE (依存は REJECT) |
| OpenCode | v2.5.1 / d98c6c1 | MIT | 2026-12-09 | REFERENCE (薄い) |
| Letta | letta 0.16.8 / 1131535 (旧), letta-code v0.34.98 / 17026e2 | Apache-2.0 | 2026-12-08 (letta-code) | REJECT (概念のみ REFERENCE) |
| Mem0 | v2.2.1 = ts-v3.3.1 / 94c3fe9 | Apache-2.0 | 2026-09-25 | REFERENCE (依存は REJECT) |
| SQLite FTS5 (node:sqlite) | Node 26.14.0 同梱 SQLite 3.54.1 | Public domain | – | ADOPT |
| Wyoming | v1.12.0 / a0494c8 | MIT | 2026-11-30 | DEFER |
| Speech-to-Phrase | v1.4.3 / 7835472 | Apache-2.0 | 2026-04-03 | REJECT |
| llama.cpp | v1.1.1 / 1579b02 (最新 build tag b13171 / 88405c1) | MIT | 2026-12-04 / 2026-12-11 | ADOPT (継続、メモのみ) |
| Citron (kazuho/citron) | tag なし、HEAD 8531299 | MIT | なし | REJECT (無関係) |

---

## 1. chrono-node (wanasit/chrono)

- 固定: v2.10.3 → `d4fe7e39015c818b271d74789fb96f74777421d0`、MIT、npm 2.10.3、`dependencies: {}`、unpacked 3.16MB (全 locale 込み)。
- 位置づけ: **datetime parser であり duration parser ではない**。日本語の相対量表現 (「N分後」) を扱う parser は ja locale に存在しない。
- ja locale の構成: parser は `JPStandardParser / JPWeekdayParser / JPWeekdayWithParenthesesParser / JPSlashDateFormatParser / JPTimeExpressionParser` + casual 用 `JPCasualDateParser` のみ。
  https://github.com/wanasit/chrono/blob/d4fe7e39015c818b271d74789fb96f74777421d0/src/locales/ja/index.ts#L50-L59
- 個別判定 (ソース読解による。npm install 禁止のため実行はしていない):
  - **明日夕方**: 「明日」は casual parser が拾う (日付のみ)。「夕方」は辞書にない (今夜/今夕/今晩/今朝のみ) → 時刻部分は無視され、明日の日付だけ返る。部分的。
    https://github.com/wanasit/chrono/blob/d4fe7e39015c818b271d74789fb96f74777421d0/src/locales/ja/parsers/JPCasualDateParser.ts#L5
  - **来週金曜**: prefix は `前の|次の|今週` のみで、`来週` は TODO コメントで未対応と明記。「金曜」単体として解釈され、来週の意味は落ちる。誤り。
    https://github.com/wanasit/chrono/blob/d4fe7e39015c818b271d74789fb96f74777421d0/src/locales/ja/parsers/JPWeekdayParser.ts#L7
    https://github.com/wanasit/chrono/blob/d4fe7e39015c818b271d74789fb96f74777421d0/src/locales/ja/parsers/JPWeekdayParser.ts#L31
  - **1時間半後**: 時刻 pattern は `時(?!間)` で「時間」を明示除外、テストでも `1時間` は「結果なし」が期待値。相対時間 parser もない → 不可。
    https://github.com/wanasit/chrono/blob/d4fe7e39015c818b271d74789fb96f74777421d0/src/locales/ja/parsers/JPTimeExpressionParser.ts#L14
    https://github.com/wanasit/chrono/blob/d4fe7e39015c818b271d74789fb96f74777421d0/test/ja/ja_time_exp.test.ts#L308
  - **5分後**: 時刻 pattern は「N時」が必須で、分単独は一致しない → 不可。
- Node 26: 依存ゼロ、ESM/CJS 配布済み。問題なし。telemetry/外部通信なし。
- **提案: REFERENCE** — 日本語の主要 4 表現のうち完全に通るものがない。ja 用の小さな規則ベース parser を自作し、chrono の ja テスト構成と parser/refiner 分割を参考にするのがよい。

## 2. scikit-learn (dev-time のみ)

- 固定: 1.10.0 → `6bc0bbcca5e0d30fec68ec4be8363e5a1a787516`、BSD-3-Clause、PyPI 2026-12-09、`requires_python >=3.12`。
- runtime 依存: numpy, scipy, joblib, narwhals, threadpoolctl (いずれも大きいが dev 機のみ)。
- ARM64 / py3.14: PyPI に `scikit_learn-1.10.0-cp314-cp314-manylinux_2_27_aarch64.manylinux_2_28_aarch64.whl` (および cp314t) があり、Pi 上でも wheel で入る。
- telemetry: なし (データセット取得の `fetch_*` 関数を呼ばない限り通信しない)。
- 想定用途: char n-gram (`TfidfVectorizer(analyzer="char_wb")` 等) + 線形分類器を開発機で学習し、重み/語彙を JSON に出力して Node 側で推論 (内積のみ) を実装。runtime には持ち込まない。
- **提案: ADOPT (dev-time 限定)** — 学習・評価は標準ツールが最短。推論は TS で数十行なので本番依存はゼロにできる。

## 3. Pi agent toolkit

- リポジトリ確認: `https://github.com/earendil-works/pi` は**存在する**。`gh api repos/badlogic/pi-mono` は `earendil-works/pi` を返す (改名・移管済みのリダイレクト)。つまり Mario Zechner の pi-mono と同一。
- 固定: v1.9.1 → `85d8aa1104042064da11f68c1f77cbd931dbb769`、MIT、2026-12-10、engines `node >=22.19.0`。
- パッケージ: `@earendil-works/pi-agent-core` (274KB, 依存は pi-ai と pi-schema のみ) と `@earendil-works/pi-ai` (4.9MB)。**pi-ai は `@anthropic-ai/sdk`、`@aws-sdk/client-bedrock-runtime`、`@google/genai`、`openai` などクラウド SDK をハード依存に持つ** (lazy load だが install 時に入る)。
  https://github.com/earendil-works/pi/blob/85d8aa1104042064da11f68c1f77cbd931dbb769/packages/ai/package.json
- Model adapter: `openai-completions` API (baseUrl 指定で llama-server に向けられる) に加え、llama-server 専用の `llama-cpp-classify` (logprob で選択肢分類, `/tokenize` `/apply-template` `/completion` 使用) がある。MAJEL の router/gate 用途に直結する発想。
  https://github.com/earendil-works/pi/blob/85d8aa1104042064da11f68c1f77cbd931dbb769/packages/ai/src/api/llama-cpp-classify.ts#L17-L27
- Agent loop / tool 実行: モデルが tool call を出すと loop が**自動で `execute()` を呼ぶ**。ただし引数検証後に `beforeToolCall` hook が走り、`{ block: true, reason }` で実行を止めて error tool result に差し替えられる。認可を loop の外 (executor) に置く設計は hook 経由で可能。既定の `toolExecution` は `"parallel"`。
  https://github.com/earendil-works/pi/blob/85d8aa1104042064da11f68c1f77cbd931dbb769/packages/agent/src/types.ts#L61-L75
  https://github.com/earendil-works/pi/blob/85d8aa1104042064da11f68c1f77cbd931dbb769/packages/agent/src/types.ts#L318-L326
  https://github.com/earendil-works/pi/blob/85d8aa1104042064da11f68c1f77cbd931dbb769/packages/agent/src/agent-loop.ts#L737-L746
- Abort: すべての hook と stream に `AbortSignal` が渡り、abort 時は `stopReason: "aborted"` で終了。
- Context 管理: `transformContext` (圧縮・剪定) → `convertToLlm` の 2 段。steering / follow-up message の差し込み口あり。
  https://github.com/earendil-works/pi/blob/85d8aa1104042064da11f68c1f77cbd931dbb769/packages/agent/src/types.ts#L222-L244
- 暗黙の cloud fallback: agent-core には**ない**。既定 stream 関数は未設定なら throw する。
  https://github.com/earendil-works/pi/blob/85d8aa1104042064da11f68c1f77cbd931dbb769/packages/agent/src/stream-fn.ts#L15-L19
- Telemetry: `pi-telemetry` はプロセス内 API で既定は noop。ネットワーク送信コードはない。User-Agent は既定で `pi/<ver> (<platform>; node/<ver>; <arch>)` を provider に送る (送り先がローカル llama-server なら無害)。
  https://github.com/earendil-works/pi/blob/85d8aa1104042064da11f68c1f77cbd931dbb769/packages/ai/src/utils/identity.ts#L4-L11
- **提案: REFERENCE** — `beforeToolCall` の block、abort、`transformContext`、llama.cpp logprob 分類は設計として優秀。ただしクラウド SDK 群を引き込むので依存としては入れず、自前 loop に同じ形を写すのがよい。

## 4. Vercel AI SDK (vercel/ai)

- 固定: npm latest `ai@7.1.4` → `5d87b5fc94f9fb35bb86dd8889ae6727b85759d8` (GitHub の "latest release" 表示は v6 系の `@ai-sdk/vue@3.0.346` で紛らわしい)。`@ai-sdk/openai-compatible@3.0.104` → `73405df`。Apache-2.0、engines `node >=22`。
- サイズ: `ai` 8.8MB unpacked、依存 `@ai-sdk/gateway`, `@ai-sdk/provider`, `@ai-sdk/provider-utils`。`@ai-sdk/openai-compatible` 0.48MB。
- **既定の外部送信リスク**: model を文字列 ID で渡すと `globalThis.AI_SDK_DEFAULT_PROVIDER ?? gateway` で解決され、**Vercel AI Gateway (クラウド) に行く**。provider object を必ず渡す lint/ラッパーが必要。`@ai-sdk/gateway` はハード依存。
  https://github.com/vercel/ai/blob/5d87b5fc94f9fb35bb86dd8889ae6727b85759d8/packages/ai/src/model/resolve-model.ts#L39-L45
- Tool calling / stopWhen: `generateText` の既定 `stopWhen = isStepCount(1)` (旧 `maxSteps` 相当)。多段にするには明示指定。
  https://github.com/vercel/ai/blob/5d87b5fc94f9fb35bb86dd8889ae6727b85759d8/packages/ai/src/generate-text/generate-text.ts#L302
- `execute` の自動実行: tool に `execute` があれば SDK が自動実行する。`execute` を持たない tool 定義 (型上 `execute?: never`) にすれば tool call だけが返り、実行と認可を executor 側に置ける。tool 単位の `needsApproval` は deprecated で、`generateText` 側の `toolApproval` 設定に移った。
  https://github.com/vercel/ai/blob/5d87b5fc94f9fb35bb86dd8889ae6727b85759d8/packages/provider-utils/src/types/tool.ts#L39-L49
- Telemetry: integration を登録した時だけ有効 (既定で送信先なし)。`isEnabled: false` で完全 noop。
  https://github.com/vercel/ai/blob/5d87b5fc94f9fb35bb86dd8889ae6727b85759d8/packages/ai/src/telemetry/telemetry-options.ts#L28-L32
  https://github.com/vercel/ai/blob/5d87b5fc94f9fb35bb86dd8889ae6727b85759d8/packages/ai/src/telemetry/create-telemetry-dispatcher.ts#L131
- **提案: REFERENCE** — `execute` なしの tool で認可を外に置く形は使えるが、文字列 model ID が既定でクラウド Gateway に向かうのは「既定で完全ローカル」要件に反する設計。依存規模も大きい。

## 5. Pydantic AI

- 固定: v2.80.0 → `6a0ed55dd99a67d90fdf36a7ccf0f464e251974b`、MIT、2026-12-09、`requires-python >=3.11`、classifier に 3.14 あり。`pydantic-ai-slim` の必須依存は anyio, httpx2, pydantic, pydantic-graph, opentelemetry-api, genai-prices 等。
- Typed result (`output_type`) と deps 注入 (`deps_type`) は型で表現される。承認は `requires_approval=True` → `DeferredToolRequests` として返る (human-in-the-loop)。
- Telemetry: `Agent._instrument_default = False` (既定で無効)。logfire は optional extra。genai-prices は同梱 snapshot を使い、価格の自動更新 (`update_in_background`) は opt-in。
  https://github.com/pydantic/pydantic-ai/blob/6a0ed55dd99a67d90fdf36a7ccf0f464e251974b/pydantic_ai_slim/pydantic_ai/agent/__init__.py#L954
  https://github.com/pydantic/pydantic-ai/blob/6a0ed55dd99a67d90fdf36a7ccf0f464e251974b/pydantic_ai_slim/pyproject.toml#L79
  https://github.com/pydantic/pydantic-ai/blob/6a0ed55dd99a67d90fdf36a7ccf0f464e251974b/pydantic_ai_slim/pydantic_ai/prices.py#L10
- **提案: REFERENCE** — 既定値は健全だが、MAJEL の LLM 層は Node 側 (voice は STT/TTS のみ) なので言語が合わない。typed output / deferred approval の API 形だけを参考にする。

## 6. XState v5

- 固定: xstate@5.33.5 → `54e82ec4a5ce8a593482af3706b6e954e6e9320a`、MIT、2026-12-06。`packages/core/package.json` に `dependencies` なし (依存ゼロ)。npm unpacked 2.3MB (複数ビルド同梱)。軽量版 `@xstate/store` 4.3.0 は 158KB。
  https://github.com/statelyai/xstate/blob/54e82ec4a5ce8a593482af3706b6e954e6e9320a/packages/core/package.json
- 適合性: confirm / cancel / correction は「pending action を持つ待機状態 + 3〜4 イベント」で済む規模。erasable TS の判別共用体 + 純関数 reducer で同等に書け、型網羅チェックも効く。XState は並行状態・タイマー・actor 間通信が増えたときに効く。
- **提案: DEFER** — 現規模では自前 reducer で足りる。対話状態が階層化・並行化した時点で再評価。

## 7. fast-check

- 固定: v4.11.0 → `60d68efc639aba994f489bd0dedeceba2be4cf51`、MIT、2026-11-21。依存は `pure-rand` のみ、unpacked 1.5MB、engines `node >=12.17`。telemetry なし。
- 適合: 日本語時刻 parser (往復性・単調性)、confirm/cancel 状態遷移 (任意のイベント列で不変条件)、FTS 検索 (挿入した語が 3 文字以上なら必ず見つかる) など、性質で書ける対象が多い。`node:test` からそのまま呼べる。
- **提案: ADOPT (devDependency)** — 依存が小さく、parser と状態機械の検証に直接効く。

## 8. OpenClaw (openclaw/openclaw)

- 固定: v2026.12.8 → `d62c5728597f6dd708ac856b25befb3f62b1fca1`、MIT。npm `openclaw` unpacked **339MB**、engines `>=24.16.0 <25 || >=26.1.0` (Node 26 可)。
- Memory 設計 (docs 読解):
  - Markdown ファイル層: `USER.md` (プロファイル、別予算)、`MEMORY.md` (長期・curated)、`memory/YYYY-MM-DD.md` (日次、検索対象だが毎ターン注入はしない)。"hidden state なし" を明言。
    https://github.com/openclaw/openclaw/blob/d62c5728597f6dd708ac856b25befb3f62b1fca1/docs/concepts/memory.md#L9-L11
  - 更新: preference 変更時は `USER.md` を in-place 置換、矛盾を残さない。`MEMORY.md` が予算超過したら注入コピーだけ truncate。
  - Provenance: 書き込み時に出自を記録し、untrusted な `MEMORY.md` は自動 context から除外 (quarantine)。`memory forget` で session 由来の項目を削除、admission policy で今後の取り込みを除外。
    https://github.com/openclaw/openclaw/blob/d62c5728597f6dd708ac856b25befb3f62b1fca1/docs/concepts/memory-provenance.md
  - 検索: SQLite FTS5 (BM25) + vector の hybrid、**CJK は trigram tokenizer**。
    https://github.com/openclaw/openclaw/blob/d62c5728597f6dd708ac856b25befb3f62b1fca1/docs/concepts/memory-builtin.md#L18-L24
- 既定の外部接続: **embedding の既定は OpenAI**。`local` (llama.cpp GGUF) は明示設定が必要。**更新チェックが既定で毎日送信** (version, OS, Node, arch を含む)。機能統計は opt-in。
  https://github.com/openclaw/openclaw/blob/d62c5728597f6dd708ac856b25befb3f62b1fca1/docs/concepts/memory-search.md#L64
  https://github.com/openclaw/openclaw/blob/d62c5728597f6dd708ac856b25befb3f62b1fca1/docs/gateway/telemetry.md#L11-L16
- 完全オフライン: 設定すれば可能だが、既定はそうではない。
- **提案: REFERENCE (依存は REJECT)** — tier 分け・provenance・forget・FTS5 trigram の設計は MAJEL の記憶設計にほぼそのまま使える。本体は巨大で既定通信もあるので取り込まない。

## 9. OpenCode

- リポジトリ確認: `anomalyco/opencode` が**存在する**。`sst/opencode` は `anomalyco/opencode` にリダイレクト。npm `opencode-ai` は 1.19.6 で GitHub の v2.5.1 と系列が異なる (要注意)。
- 固定: v2.5.1 → `d98c6c183c72d0f9aa66108721b2a27c04936df2`、MIT、2026-12-09。
- Memory: `home_memory` flag で有効化される plugin。agent が個人 workspace の `memory/` (project 別 `memory/projects/<name>/`) に Markdown を書き、定期 maintenance session が過去会話 (user/assistant テキストのみ、長文は切り詰め、合計 200k 文字上限) を読んで更新する。構造化 store や provenance はない。
  https://github.com/anomalyco/opencode/blob/d98c6c183c72d0f9aa66108721b2a27c04936df2/packages/core/src/plugin/home-memory.ts#L15-L20
  https://github.com/anomalyco/opencode/blob/d98c6c183c72d0f9aa66108721b2a27c04936df2/packages/core/src/plugin/home-memory.ts#L74
- 既定の外部接続: model catalog を既定で `https://models.opencode.ai` から fetch (`fetch ?? true`)。OTel は `OTEL_EXPORTER_OTLP_ENDPOINT` 設定時のみ。
  https://github.com/anomalyco/opencode/blob/d98c6c183c72d0f9aa66108721b2a27c04936df2/packages/core/src/models-dev.ts#L842
  https://github.com/anomalyco/opencode/blob/d98c6c183c72d0f9aa66108721b2a27c04936df2/packages/core/src/models-dev.ts#L1000
- **提案: REFERENCE (薄い)** — 記憶は「Markdown + 定期要約」の最小形で、OpenClaw のほうが参考価値が高い。coding agent なので依存対象ではない。

## 10. Letta

- リポジトリ確認: `letta-ai/letta` は存在するが、README で「現行ソースは `letta-ai/letta-code`、旧 V1 API server は `archive` branch」と明記。最終 tag 0.16.8 (`1131535`, 2026-05-14)、main HEAD `8816d3a` (2026-10-18)。PyPI の `letta` 0.34.12 は letta-code 系の版番号。
  https://github.com/letta-ai/letta/blob/8816d3a8516893bfdc0fa14bfb1235226012e295/README.md
- 現行 letta-code: v0.34.98 → `17026e2fb2f4b04127477230577a0d5ad11e155d`、Apache-2.0、npm `@letta-ai/letta-code`。
  - 既定 server は `https://api.letta.com` (Letta Cloud)。`LETTA_BASE_URL` で self-host に向ける。
    https://github.com/letta-ai/letta-code/blob/17026e2fb2f4b04127477230577a0d5ad11e155d/src/settings-manager.ts#L172
  - **Telemetry は既定で有効**。`LETTA_CODE_TELEM=0` か `DO_NOT_TRACK=1` で無効。
    https://github.com/letta-ai/letta-code/blob/17026e2fb2f4b04127477230577a0d5ad11e155d/src/telemetry/index.ts#L378-L389
- Memory 設計 (旧 MemGPT 系): core memory block (常時 context に載る編集可能ブロック) + archival (検索) + recall (会話履歴)。agent 自身が memory 編集 tool を呼ぶ。
- **提案: REJECT (概念のみ REFERENCE)** — 本体の移行中で、既定がクラウド接続 + telemetry ON。「常時載せる小ブロック + 検索層」という分割だけ参考にする。

## 11. Mem0

- 固定: Python v2.2.1 / TS ts-v3.3.1 → どちらも `94c3fe9f238f3dbf29c9ce98643bd71eb13077cd`、Apache-2.0、2026-09-25。PyPI `mem0ai` 2.2.1 (`>=3.10,<4.0`) の必須依存に **posthog**, openai, qdrant-client, sqlalchemy。npm `mem0ai` 3.3.1 は axios, openai, zod, uuid。
- **Telemetry 既定 ON**: `MEM0_TELEMETRY` 既定 `"True"`、PostHog の project key と `https://us.i.posthog.com` がハードコード。
  https://github.com/mem0ai/mem0/blob/94c3fe9f238f3dbf29c9ce98643bd71eb13077cd/mem0/memory/telemetry.py#L14-L16
- 既定の LLM / embedder は `openai`、vector store は `qdrant` (local path 既定 `/tmp/qdrant`, `on_disk=False`)。
  https://github.com/mem0ai/mem0/blob/94c3fe9f238f3dbf29c9ce98643bd71eb13077cd/mem0/llms/configs.py#L7
  https://github.com/mem0ai/mem0/blob/94c3fe9f238f3dbf29c9ce98643bd71eb13077cd/mem0/embeddings/configs.py#L7-L9
  https://github.com/mem0ai/mem0/blob/94c3fe9f238f3dbf29c9ce98643bd71eb13077cd/mem0/vector_stores/configs.py#L7-L9
- Memory 設計: v3 の抽出は **ADD-only (additive) + memory linking** に移行。UPDATE / DELETE は明示 API (`update`, `delete`, `delete_all`) と history table (`old_memory`, `new_memory`, `event`) で記録。scoping は `user_id` / `agent_id` / `run_id`。
  https://github.com/mem0ai/mem0/blob/94c3fe9f238f3dbf29c9ce98643bd71eb13077cd/mem0/configs/prompts.py#L464
- 完全オフライン: ollama 等 + local qdrant + `MEM0_TELEMETRY=false` で可能だが、既定はクラウド + telemetry。
- **提案: REFERENCE (依存は REJECT)** — history table と entity scoping は参考になる。telemetry 既定 ON とハードコード key は要件に反する。

## 12. SQLite FTS5 (Node 26 `node:sqlite`)

- 実測 (Node v26.14.0): 同梱 SQLite **3.54.1**、compile options に `ENABLE_FTS5` あり。`create virtual table t using fts5(body, tokenize='trigram')` は成功。
- 日本語での結果 (行: 「明日の夕方に牛乳を買う」「来週金曜日は歯医者の予約」「エアコンを消して」「東京タワーに行った」):

| query | 文字数 | trigram MATCH | trigram LIKE '%q%' | unicode61 MATCH |
|---|---|---|---|---|
| 牛乳 | 2 | 0 件 | 1 件 | 0 件 |
| 夕方 | 2 | 0 件 | 1 件 | 0 件 |
| 歯医者 / 金曜日 | 3 | 1 件 | 1 件 | 0 件 |
| エアコン | 4 | 1 件 | 1 件 | 0 件 |
| 東京タワー | 5 | 1 件 | 1 件 | 0 件 |

- 結論: **trigram は 3 文字未満の MATCH で何も返さない**。日本語の 2 文字語 (牛乳、夕方、天気、電気…) が多いので対策が必要。案: (a) 2 文字 query は `LIKE` に fallback (trigram table 上の LIKE は 3 文字未満だと index が効かず全走査。家庭規模なら許容範囲)、(b) bigram を別列/別 table に持つ。既定の `unicode61` は日本語の連続文字列を 1 token として扱うので実用にならない。
- 再現スクリプト: `scripts/oss-eval/fts-probe.mjs`（`node scripts/oss-eval/fts-probe.mjs`）
- **提案: ADOPT** — 追加依存ゼロ、Pi でもそのまま動く。2 文字語の fallback 設計を前提にする。

## 13. Wyoming (OHF-Voice/wyoming)

- 固定: v1.12.0 → `a0494c81de682fc4449743265e412f0461f501e3`、MIT、2026-11-30、`requires-python >=3.10`。**runtime 依存ゼロ** (`[project.optional-dependencies]` に zeroconf / http のみ)。純 Python なので py3.14 / ARM64 の問題なし。
  https://github.com/OHF-Voice/wyoming/blob/a0494c81de682fc4449743265e412f0461f501e3/pyproject.toml#L50
- 内容: JSONL header + binary payload の event protocol (asr, tts, wake, vad, intent, satellite 等)。optional の HTTP server は認証なしと README に明記。
  https://github.com/OHF-Voice/wyoming/blob/a0494c81de682fc4449743265e412f0461f501e3/README.md#L19
- **提案: DEFER** — Home Assistant 連携や他の Wyoming 実装と差し替えたくなった時に有用。現状の wake/STT/TTS は自前構成で閉じているので今は不要。

## 14. Speech-to-Phrase (OHF-Voice/speech-to-phrase)

- 固定: v1.4.3 → `78354721f5c8cc55ec8e80dc7ff372d49b044eaa`、Apache-2.0、2026-04-03 (8 か月 release なし。push は継続)。
- **日本語非対応**: README の対応言語一覧と `Language` enum に `ja` がない。
  https://github.com/OHF-Voice/speech-to-phrase/blob/78354721f5c8cc55ec8e80dc7ff372d49b044eaa/README.md#L13-L35
  https://github.com/OHF-Voice/speech-to-phrase/blob/78354721f5c8cc55ec8e80dc7ff372d49b044eaa/speech_to_phrase/const.py#L30-L54
- モデルは Hugging Face から自動取得 (外部通信)。wyoming==1.5.4 に固定。
  https://github.com/OHF-Voice/speech-to-phrase/blob/78354721f5c8cc55ec8e80dc7ff372d49b044eaa/speech_to_phrase/models.py#L19
- **提案: REJECT** — 日本語がない。「文テンプレートから FST を作り閉じた語彙で認識する」発想だけは参考になり得る。

## 15. llama.cpp (メモのみ)

- 固定: GitHub "latest release" は v1.1.1 → `1579b02545274244eb159d204218d8dfab37baf0` (2026-12-04)。build tag は継続中で最新 b13171 → `88405c1afe4557e6e90e078650d94d61a3a568aa` (2026-12-11)。MIT。以下は v1.1.1 の docs。
- Tool calling: `--jinja` が既定で有効。native format の一覧に LFM 系はなく、template を認識できなければ **Generic handler** に落ちる (log に `Chat format: Generic`)。Generic は token が多く効率が落ちる。起動 log で LFM3 の判定を確認すべき。
  https://github.com/ggml-org/llama.cpp/blob/1579b02545274244eb159d204218d8dfab37baf0/docs/function-calling.md#L21-L25
- parallel tool calls は既定 OFF (`"parallel_tool_calls": true` で有効)。
- Grammar: `json_schema` / `response_format` は出力を制約するだけで prompt には注入されない (tool calling は例外で schema が prompt に入る)。schema の意味はプロンプトに書く必要がある。
  https://github.com/ggml-org/llama.cpp/blob/1579b02545274244eb159d204218d8dfab37baf0/grammars/README.md#L153
  https://github.com/ggml-org/llama.cpp/blob/1579b02545274244eb159d204218d8dfab37baf0/tools/server/README.md#L590
- 外部通信: `-hf` を使うと HF から自動 download。`--offline` (env `LLAMA_ARG_OFFLINE`) で cache のみ・ネットワーク禁止にできる。本番では `--offline` + ローカル GGUF パスを推奨。
  https://github.com/ggml-org/llama.cpp/blob/1579b02545274244eb159d204218d8dfab37baf0/tools/server/README.md#L112
- **提案: ADOPT (継続)** — 既に採用済み。LFM3 の chat format 判定と `--offline` の明示だけ確認する。

## 16. Citron (kazuho/citron)

- リポジトリは**存在する**が、説明は "Qwen4 inference engine for Radeon RX 7900 XTX"。作成 2026-12-10 (調査 2 日前)、tag/release なし、HEAD `8531299e7acb4dc10810fd325d3f0e6264e0fd0e`、MIT。
- AMD GPU 専用の推論エンジンで、Pi 5 の CPU 推論とは関係がない。
- **提案: REJECT** — 対象ハードウェアが違い、release もない。想定していたものと同名の別物の可能性が高いので、意図した "Citron" があれば URL の再確認が必要。

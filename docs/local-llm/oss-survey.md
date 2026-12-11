# OSS 調査: 候補一覧と採否表

作成日: 2026-12-12。詳細と permalink: P0 は [oss-ha-trace.md](oss-ha-trace.md) と [oss-evaluation-report.md](oss-evaluation-report.md)、P1/P2 は [oss-survey-p1p2.md](oss-survey-p1p2.md)。

調査方法: 各リポジトリを tag / commit SHA で固定し、README ではなくソースとテストを読んだ。実際に動かしたのは hassil（PoC・Pi 実機）、公式の日本語 intents（hassil で読み込み）、`node:sqlite` の FTS5 だけ。それ以外は未実行。GitHub の star 数は判断材料にしていない。

## 比較表

未計測の性能は N/A。ラベルは本報告での最終判断で、P1/P2 の調査メモの提案と異なるものには理由を書いた。

| OSS / version | 解決したい問題 | 再利用箇所 / 根拠 | ローカル性・ライセンス | 品質 / p95 / RAM | 追加依存・保守負担 | 採否 | 理由 |
|---|---|---|---|---|---|---|---|
| 現行 MAJEL（`098a2cc`） | baseline | `app/src/services/intent.ts`（Router/Gate）、`llm.ts`、ツール v3 | 完全ローカル（LFM3 + llama.cpp） | 高速パス対象の 30 ターンで 24/30、ターン p95 9–10 s（ツール v2 のログ） | — | baseline | — |
| **hassil 3.13.1**（`6328b444`） | 明確な命令の決定的な照合 | 全文一致・slot の範囲・sampler。MAJEL 独自の文法 `scripts/oss-eval/majel_ja.yaml` | 外部通信なし / Apache-2.0 | 79/79 正しい、誤起動 0、Pi p95 1.05 ms、RSS 20 MiB。coverage は未見の言い回しで 35% | Python 依存 3 つ（hash 固定）。文法は自前で保守 | **REUSE** | 4D の照合器。撤退先は TS の自前パーサ（A2） |
| OHF-Voice/intents（`deb0cc8c`） | 日本語の文定義・テスト | ja は 4 intent（TurnOn/Off、LightSet、GetCurrentTime） | データ / CC-BY-4.0 | 「画面をつけて」「明るさを50%にして」「3分のタイマー」が一致しない | 帰属表示が要る | **REJECT**（文定義）/ REFERENCE（テスト形式） | MAJEL のツールに合わず、言い回しも狭い |
| Home Assistant Core（`8f3cfb14`、2026.12.2） | Assist: 照合 → LLM fallback、ChatLog、公開範囲 | 照合失敗のときだけ LLM へ渡し、一致後の失敗では渡さない（テストで固定） | 本体は多数の統合・更新確認 / Apache-2.0 | N/A（導入せず） | 常駐サービス・DB・更新・バックアップ。UI・ツールの二重管理 | **REFERENCE**（設計）/ **DEFER**（本体 A3） | LLM の提案を発話と照合する仕組みがない。日本語は 4 intent |
| home-assistant-datasets（`3993b7ac`） | 評価データ・評価器 | 仮想の家・実行トレースで採点する設計は MAJEL の judge と同じ方向 | Apache-2.0。評価の実行に LLM API を使う構成あり | N/A | — | **REFERENCE** | 日本語データはなく、MAJEL の評価器が既に同等以上 |
| chrono-node v2.10.3 | 日時表現 | `chrono.ja` | 依存ゼロ / MIT | 「明日夕方」「来週金曜」「1時間半後」「5分後」をどれも正しく解釈できない（ソースとテストを読んだ判断） | — | **REFERENCE** | リマインダーを作るときは自前の文法（hassil）が先 |
| scikit-learn 1.10.0 | 未一致の発話の候補選択（R1） | 文字 n-gram + 線形分類器、校正 | 開発機だけ / BSD-3 | N/A | 本番依存は 0 にできる（推論を TS に移植） | **DEFER**（調査メモは ADOPT） | coverage 不足（35%）は確認できたが、まず文末表現の規則化で埋まる分を測ってから（Phase 4 追補の R1 条件） |
| Pi（earendil-works/pi v1.9.1） | agent loop、abort、context 管理 | `beforeToolCall` で実行を止められる。暗黙のクラウド fallback なし | MIT。pi-ai が各社の SDK をハード依存に持つ | N/A | 依存が大きい | **REFERENCE** | MAJEL の loop は小さく、置き換える利益がない |
| Vercel AI SDK ai@7.1.4 | provider 抽象化、tool calling | `execute` のない tool にすれば認可を外に置ける | model を文字列 ID で渡すと既定で AI Gateway（クラウド）へ / Apache-2.0 | N/A | 依存の更新頻度が高い | **REFERENCE** | 既定でクラウドに向く。現行の adapter で足りている |
| Pydantic AI v2.80.0 | 型付きの結果・依存性注入 | — | instrument は既定で無効 / MIT | N/A | Python。app は TS | **REFERENCE** | 言語が合わない |
| XState 5.33.5 | 確認・取消・訂正の状態遷移 | — | 依存ゼロ / MIT | N/A | 学習コスト | **DEFER** | 必要な状態は少なく、自前の reducer で足りる |
| fast-check v4.11.0 | Gate・正規化の不変条件の PBT | — | dev のみ / MIT | N/A | devDependency 1 つ（pure-rand） | **ADOPT**（devDependency、4C の Gate テストから） | Phase 4 の不変条件を PBT で確かめられる |
| OpenClaw v2026.12.8 | 永続メモリ、Skills、定期タスク | USER.md / MEMORY.md / 日次ノートの分割、書き込み元の記録、CJK 向け FTS5 trigram | 既定で OpenAI embedding、毎日の更新確認 / MIT | N/A | npm 339 MB | **REFERENCE**（設計）/ 依存は REJECT | 記憶の設計資料として最も有用 |
| OpenCode v2.5.1 | セッション・ツール制御・承認 | — | model catalog を既定で外部から取得 / MIT | N/A | — | **REFERENCE**（薄い） | MAJEL に必要な部分が少ない |
| Letta | stateful agent、記憶 | core memory と外部記憶の分離（概念） | 既定の接続先 api.letta.com、telemetry 既定 ON | N/A | サーバー + DB | **REJECT** | ローカル性のハードゲートを既定で満たさない |
| Mem0 v2.2.1 | 記憶の抽出・更新・削除 | update/delete は明示 API + 履歴テーブル | PostHog の telemetry 既定 ON（キーがハードコード）、既定は OpenAI + qdrant | N/A | — | **REFERENCE**（設計）/ 依存は REJECT | 同上 |
| SQLite FTS5（`node:sqlite`、Node 26.14 同梱 3.54.1） | ローカル記憶の検索 | trigram は 3 文字以上で一致、2 文字（牛乳・夕方）は MATCH で 0 件、LIKE なら一致（全走査）。unicode61 は日本語に一致しない | 完全ローカル / public domain | 実測（`scripts/oss-eval/fts-probe.mjs`） | 追加依存なし | **DEFER**（記憶を作るときの基準。調査メモは ADOPT） | 今回は記憶を実装しない。作るときの第一候補 |
| Wyoming v1.12.0 | 音声部品のプロトコル | — | 依存ゼロ / MIT | N/A | — | **DEFER** | 複数部屋・別端末になったら |
| Speech-to-Phrase v1.4.3 | 定型コマンドの音声認識 | — | 日本語非対応、HF からモデルを自動ダウンロード / Apache-2.0 | N/A | — | **REJECT** | 日本語がない。Kanaria を維持 |
| llama.cpp（既存） | 推論 | 調査メモ: native の tool-call 形式に LFM がなく Generic handler の可能性 → 起動ログの `Chat format` を確認。`--offline` を推奨 | MIT | 既存 | — | **継続** | 確認事項を Phase 4 に渡す |
| Citron（kazuho/citron） | — | Radeon GPU 専用の推論エンジン（作成 2 日前、release なし） | MIT | — | — | **REJECT** | Pi と無関係。別の Citron を意図していたなら URL の確認が要る |

## ハードゲート（安全・プライバシー・ライセンス）で落ちたもの

- Letta、Mem0（既定のままでは外部への送信・telemetry がある。設定で切れても、既定の危険を保守し続ける費用がかかる）
- Speech-to-Phrase（日本語非対応・モデルの自動ダウンロード）

高得点で相殺していない。

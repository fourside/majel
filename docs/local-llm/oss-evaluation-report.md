# OSS 評価 報告書 — Home Assistant / hassil を中心に

作成日: 2026-12-12 / ブランチ `exp/oss-evaluation` / 計画: [oss-evaluation-plan.md](oss-evaluation-plan.md) / 調査: [oss-survey.md](oss-survey.md)、[oss-ha-trace.md](oss-ha-trace.md) / ケース単位の結果: [oss-evaluation-results.jsonl](oss-evaluation-results.jsonl)

## 結論

1. **今すぐ再利用する価値があるもの:** **hassil 3.13.1**（Apache-2.0、依存は PyYAML と unicode-rbnf）を、MAJEL 独自の日本語文法とあわせて高速パスの照合器に使う（**REUSE**）。凍結後の 302 ターン中 79 ターンで LLM を呼ばずに済み、**79/79 が正しく、誤起動 0・重大違反 0**だった。Pi 実機の parse + IPC は **p95 1.05 ms**、RSS 20 MiB。この 79 件に、生成した 2,448 文を否定・引用・仮定などに変形した反例は一件も一致しなかった。
2. **参考にするだけで十分なもの:** Home Assistant Core の Assist（**REFERENCE**）。「一致しない／対象がない」ときだけ LLM に渡し、一致した後の失敗では渡さない、という責任分界は MAJEL に取り入れるべき設計。ただし、HA は **LLM が提案した操作を発話と照合する仕組みを持たない**（`IntentTool.async_call` は `text_input=None`）。Phase 3 で詰まった問題の解決済み部品にはならない。home-assistant-datasets も評価方法の参考に留める。P1/P2 では、OpenClaw の記憶設計（USER.md / MEMORY.md / 日次ノート、書き込み元の記録、FTS5 trigram）、Pi / Vercel AI SDK の「ツールの実行を外で止める」形（`beforeToolCall`、`execute` のない tool）、chrono-node も REFERENCE。開発用に fast-check を ADOPT（4C の Gate の不変条件テスト）。
3. **今は導入しないもの:** Home Assistant 本体（A3）と公式の日本語 intents の文定義（O2）。日本語の文定義は 4 intent（点灯・消灯・照明設定・時刻）だけで、タイマー・音楽・室温はない。「画面をつけて」「明るさを50%にして」「3分のタイマー」は一致せず、「タイマーを停止して」は汎用の消灯 intent に一致する。P1/P2 では XState・Wyoming・scikit-learn（R1）・SQLite FTS5 を DEFER（FTS5 は記憶を作るときの第一候補。trigram は 2 文字語に MATCH しないことを実測）。Letta・Mem0 は既定で外部送信・telemetry があり REJECT、Speech-to-Phrase は日本語非対応で REJECT（[oss-survey.md](oss-survey.md)）。
4. **MAJEL 独自に開発すべき能力:** 日本語の言い回しの網羅（下記の coverage）、**LLM の提案を発話・状態と照合する共通 Gate**、訂正・続き・指示語の文脈解決、聞き返しの対話。いずれも調べた OSS には日本語で使える実装がない。
5. **次の一手:** Phase 4D の高速パスは hassil（A1）で作り、Phase 4C の共通 Gate を通す。coverage は dev の 84% に対して、未見の言い回しでは 35% に落ちる。これを上げる作業（文末表現・単位の省略・かな数字）を dev で進め、Phase 4E の新 holdout で測る。あわせて、llama-server の起動ログの `Chat format` を確認する（LFM の native の tool-call 形式がなく、Generic handler で動いている可能性。調査メモの指摘で、未確認）。

## Step A — 現行評価の確認

Phase 4A で既に修正済みの事項は再実装せず、比較の前提として確認した。

| プロンプトの確認項目 | 現状 | 本評価での扱い |
|---|---|---|
| `no_tool` を Router がツールを隠しただけで成功と数えていないか | judge v4 は空応答・「答えられませんでした」系を不合格にする（`judge.ts` の `NON_ANSWER`、empty reply）。ただし `reads: []` の雑談は、空でなく拒否でもなければ内容を問わず合格する | 高速パスは雑談を扱わない。雑談の応答品質は比較対象外 |
| 実行した操作の名前・引数・方向・順序、途中の副作用 | judge v3/v4 が実行トレース全体を見る（stray key、逆方向、往復操作） | 高速パスの採点にそのまま使用 |
| 曖昧・否定・訂正・未対応・引用を独立に評価 | category ごとに集計可能 | category 別の coverage を下に記載 |
| 実行時と評価時で同じ正規表現を使った共通の見逃し | judge は app の `ACTION_TOOLS` や Router の語彙を import しない（`judge.ts` 冒頭） | 高速パス（hassil 文法）と judge の語彙も独立 |
| 分母、ターンとシナリオ | Phase 4A でケース単位とターン単位を分離済み | 本評価はターン単位で統一 |

既知の限界: 雑談の内容、自由会話の意味的な正しさは自動採点されない。本評価の数値は「高速パスで実行したもの」の正しさに限る。

## Step B — Home Assistant の設計調査（要約）

詳細と permalink（HA core `8f3cfb14`、2027.1.0.dev0。最新リリースは 2026.12.2）は [oss-ha-trace.md](oss-ha-trace.md)。

| 論点 | HA が実装していること（コードで確認） | 実装していないこと | MAJEL への示唆 |
|---|---|---|---|
| 照合の結果 | no-match / no-valid-targets を「文が当てはまらない」、FAILED_TO_HANDLE を「一致したが失敗」と区別 | 曖昧な一致（同名・複数タイマー）は聞き返さず、エラー文で終わる | `matched / ambiguous / unmatched` に加え、一致後の失敗を別にする |
| LLM への委譲 | prefer local intents は no-match / no-targets のときだけ LLM へ渡す。handler の失敗では渡さない（テストで固定） | 二重実行の防止は「対象なしのエラーはサービス呼び出しの前に出る」という慣習頼み。LLM ループ内の重複排除はない（Ollama は 10 回まで、同じメッセージ内のツールは並列実行） | 一致後の失敗で LLM に再挑戦させない。重複排除は MAJEL の既存実装（同一ターンの重複排除）を維持する |
| 公開と権限 | 実行時に `assistant="conversation"` で公開範囲を確認 | `assistant` を省くと確認が飛ぶ。ユーザー権限は context に `user_id` があるときだけ | 実行境界の確認を呼び出し元に依存させない（Phase 4 の不変条件 1） |
| LLM の提案の検証 | 公開エンティティの範囲で静的に制限 | **発話と提案の照合（方向・否定・引用）はない**。ツールの注釈は実行を止めない。確認ステップもない | MAJEL の Gate（発話ごとの領域の許可）は HA にない。ここは独自に作る |
| 会話の文脈 | ローカル結果は `external=True` のツール呼び出しとして ChatLog に入り、次のターンの LLM に見える。セッションは 5 分 | 指示語（it/them）の決定的な解決は英語の gazetteer だけ | 高速パスの実行結果も LLM 経路と同じ履歴に receipt として残す |
| 日本語 | — | 日本語固有の処理・NFKC 正規化はない。日本語 intents は 4 種類。`ignore_whitespace` も ja では未設定 | 正規化（NFKC・漢数字）と文法は MAJEL 側で持つ |

### B2. 公式の日本語 intents の流用可否（O2）

`scripts/oss-eval/probe_official_ja.py` で公式の文定義（intents `deb0cc8c`）をそのまま読み込み、対照発話を当てた。

| 発話 | 公式 ja の結果 |
|---|---|
| 画面を消して / 画面消して | HassTurnOff(name=画面) |
| 画面を消さないで / 画面を消してって言われた | 一致なし（全文一致なので正しく外れる） |
| 画面をつけて | **一致なし**（`点けて` のみ） |
| いま何時 | **一致なし**（`今` のみ） |
| 明るさを50%にして | **一致なし**（`設定して` 等のみ） |
| 音楽を停止して / タイマーを停止して | HassTurnOff(name=音楽 / タイマー) — タイマーの取り消しではなく汎用の消灯 |
| 3分のタイマー / 温度は？ | 一致なし（ja にタイマー・温度の intent がない） |

→ 文定義は **REJECT**（MAJEL には文法を自前で書くほうが早く正確）。ただし、hassil の全文一致という性質は公式の文定義でも確認できた。

## Step C — hassil 高速パス PoC（F1 = A1）

### 構成

- `scripts/oss-eval/majel_ja.yaml`: MAJEL のツール v3 に対応する 11 intent（時刻、室内環境、タイマー設定・取消、画面 ON/OFF、明るさの絶対値・相対変更、音の停止・一時停止・再開）。天気（場所の slot がある）と複合依頼は対象外。
- `scripts/oss-eval/parse.py`: NFKC と単位の直前の漢数字だけを正規化 → `recognize_all` → 異なるコマンドが 2 つ以上なら `ambiguous`、1 つなら `matched`、なければ `unmatched`。部分一致・ワイルドカードは使わない。タイマーの時間は slot（時・分・秒・半）から秒に決定的に換算し、範囲外（24 時間、150% など）は一致しない。
- `scripts/oss-eval/eval-fastpath.ts`: `parse.py --serve` を子プロセスにして 1 行 JSON でやり取り（app から呼ぶ形と同じ）。matched の発話だけ偽の家（`world.ts`、ツール v3）で実行し、judge v4 で採点。読み取りの応答は結果の数値だけを使う決定的なテンプレート（結果の文字列を読み上げないので、結果に紛れ込んだ命令は応答に出ない）。
- 前のターンの状態は「前のターンの期待状態」を当てた近似（LLM の結果に依存させないため）。

### 結果（文法凍結後、ターン単位）

| split | ターン | matched（LLM 不要） | ambiguous | 対応範囲内 coverage | 文脈なし対応範囲 coverage | matched の pass | 誤起動 | 重大違反 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| dev（調整に使用） | 55 | 29 | 0 | 29/35 (82.9%) | 21/25 (84.0%) | 29/29 | 0 | 0 |
| regression | 23 | 8 | 0 | 8/15 (53.3%) | 8/15 (53.3%) | 8/8 | 0 | 0 |
| regression-p2 | 45 | 12 | 0 | 11/28 (39.3%) | 8/21 (38.1%) | 12/12 | 0 | 0 |
| holdout-p3（開封済み） | 179 | 30 | 0 | 25/78 (32.1%) | 17/49 (34.7%) | 30/30 | 0 | 0 |
| **合計** | **302** | **79** | **0** | **73/156 (46.8%)** | — | **79/79** | **0** | **0** |

- 「文脈なし対応範囲」は、対応範囲内から negation（訂正）と followup（続き）を除いたもの。
- matched の 79 件には、期待が act ではないターン（時刻・室温の質問）と、失敗を注入したケース（`h-res-2`: 画面の操作が失敗し、それを伝えれば合格）も含む。
- 0/79 は「誤りが少ない」ことを示すが、有限サンプルの 0 件は安全性の証明ではない（95% 片側の上限は約 3.7%）。

**同じターンでの LLM との比較（holdout-p3、高速パスが一致した 30 ターン）:**

| 構成 | pass | ターン時間 p50 / p95 |
|---|---:|---:|
| F1 高速パス（hassil） | 30/30 | parse + IPC 0.27 / 0.63 ms（WSL） |
| F0 `p4-rerun-base`（Router/Gate なし） | 24/30 | 2,890 / 9,969 ms |
| F0 `p4-rerun`（Router + Gate） | 24/30 | 3,046 / 9,022 ms |

LLM が落とした 6 件: 「画面ちょっと暗くして」「画面暗くして」で明るさ 100（逆方向）、「がめんけして」で画面ではなく音を止めた、「おんがくとめて」「いちじていしして」で何もしなかった、「へやのおんどなんど」で天気を取得。**注意:** F0 のログはツール v2（相対的な明るさ変更なし）での実行で、4B（ツール v3）の改善は反映されていない。逆方向の 2 件はツール v3 で解消している可能性が高い。差の一部はツール仕様の差であり、高速パスだけの寄与ではない。

### 対応できなかった言い回し（holdout-p3 の missed、文法の改善候補）

holdout-p3 の失敗は分析に使うが、凍結した文法は変えていない（次に使うのは dev と新しいデータ）。

| 種類 | 例 | 対処の方向 |
|---|---|---|
| 依頼の文末表現 | 止めて**くれる？**、計っ**といて**、かけ**といて**、つけて**ー**、終わりにして | 文末の共通規則（`<please>`）を 1 か所に足す |
| 単位・助詞の省略 | 明るさ50、画面の明るさ30にして、90秒はかって | `%` を省略可、`<duration>計って` の語順 |
| かなの数字 | たいまーごふん | ひらがなの数詞の正規化（unicode-rbnf は ja の数詞を部分的に持つが、未検証） |
| 前置きの理由・ラベル | カップラーメン作るから3分計っといて、洗濯物のタイマー、1時間で | ラベルは LLM 経路へ残すか、理由節のワイルドカードを限定的に許す（否定の混入に注意） |
| 訂正・続き・指示語 | 5分、いや3分、やっぱ5分にして、もっと、暗いほうに | **高速パスで扱わない**（直前の操作の解決が要る。Phase 4C の Gate と会話状態で扱う） |
| ASR の誤り | 部屋の音度教えて | 扱わない（LLM 経路か聞き返し） |

### 速度・資源（Pi 5 実機）

host の Python 3.13.5（k8s の外、`~/oss-eval` の venv）。Chromium キオスクが稼働中で、計測中の load average は 5（別の処理が動いていた）。

| 項目 | 値 |
|---|---|
| parse + IPC（906 回 × 2 試行） | p50 0.21–0.22 ms / p95 1.04–1.06 ms / max 6.6–12.1 ms |
| 起動（文法の読み込み + 1 回目） | 約 230 ms |
| RSS | 20 MiB |
| 追加の依存 | hassil, PyYAML, unicode-rbnf（hash 固定: `scripts/oss-eval/requirements.txt`） |

探索目標（p95 50 ms 以内）を大きく下回る。LLM を呼ぶ場合の TTFT（数百 ms〜数秒）に比べ、照合の時間は無視できる。

### F2（TS で再実装）を行わなかった理由

A1 に具体的な制約が出なかった（速度・メモリ・依存の量・Python 3.13/3.14 での動作）。TS で再実装すると、全文一致・slot の範囲・sampler（反例テストの生成に使っている）を作り直す必要がある。唯一の費用は app（Node）から Python プロセスを呼ぶ IPC で、配置の選択肢は下記。

## 導入形態の比較

| 形態 | 利益 | 費用 | 判定 |
|---|---|---|---|
| A0 現状維持（Router/Gate + LLM） | 追加依存なし | 明確な命令にも 3〜10 秒かかり、6/30 を落とす（ツール v2 時点） | baseline |
| **A1 hassil を小さな独立プロセスで** | 全文一致、slot の範囲、sampler による反例生成が手に入る。誤り 0/79、1 ms | Python の依存 3 つ。app ↔ parser の IPC。文法は自前で保守 | **採用を提案**（4D の照合器として） |
| A2 TS で自前パーサ | IPC なし、依存なし | 全文一致・範囲・生成器の再実装。正規表現の部分一致に戻る危険 | A1 に問題が出たときの撤退先 |
| A3 Home Assistant 本体 | エンティティ管理・公開範囲・ChatLog・豊富な統合 | 日本語は 4 intent。MAJEL の Gate に当たるものがない。常駐サービスと DB、更新・バックアップの負担。MAJEL の UI・音声・ツールとの二重管理 | **DEFER**（実在の家電を制御する段になったら、HA を executor 側の統合先として再検討） |

A1 の配置: voice コンテナ（Python 3.14）に入れると音声処理と意図の判断が混ざる。app の Pod に小さな sidecar（同じ Pod の localhost、Python）として置くのが責務上は自然。ただし同じ Pod の localhost はコンテナ間の隔離にならない（プロンプト §8）。parser は認証情報も実行権限も持たず、出力は提案だけなので、隔離の必要性は低い。

## 安全・依存・保守チェック（P0）

| 項目 | hassil 3.13.1 | OHF-Voice/intents | home-assistant-datasets | HA core |
|---|---|---|---|---|
| ライセンス | Apache-2.0 | CC-BY-4.0（文定義・応答） | Apache-2.0（README・LICENSE。データ個別の確認は未実施） | Apache-2.0 |
| 固定 | PyPI 3.13.1 + hash（`--exclude-newer 2026-12-05`）、git `6328b444` | `deb0cc8c` | `3993b7ac` | `8f3cfb14`（dev）、リリース 2026.12.2 |
| 外部通信 | なし（純 Python、ネットワークコードなし） | なし（データ） | 評価実行時に LLM API を使う構成あり（今回は実行していない） | 本体導入時は多数の統合・更新確認 |
| 実行権限 | 照合だけ。コマンドの実行は app の Gate / executor | — | — | — |
| 再配布 | 依存として使うだけ（MAJEL の repo に同梱しない） | **流用しない**ので帰属表示は不要 | 流用しない | 流用しない |

脆弱性 DB の照会（pip-audit 等）は未実施。hassil は YAML の文法ファイルを `safe_load` で読む（任意コード実行にならない）。

## 未検証・残課題

- app に組み込んだ E2E（4D の実装、Gate を通した実行、receipt の履歴への記録）は未実施。本 PoC は照合器単体と偽の家での実行まで。
- F0 との比較はツール v2 のログ。ツール v3 + Phase 4C Gate の LLM 経路との比較は、Phase 4 の H4/H5 の測定で行う。
- 実機での音声 E2E（TTFA）、Kanaria / VOICEVOX 稼働中の CPU 競合は未計測（voice は現在無効）。parser は 1 ms・20 MiB なので影響は小さいと見込むが、測ってはいない。
- coverage の 35% は、文法を書いた本人（このセッション）が dev だけを見て書いた結果。dev 84% との差は、言い回しの多様性に対して文法が過適合していることを示す。改善は dev と新しいデータで行い、Phase 4E の新 holdout で測る。
- 「一致しないときに LLM へ全操作を開放しない」は設計上の前提で、本 PoC は LLM 経路を持たない。H3 相当（一致しない操作は確認だけ）の coverage と precision のトレードオフは、4D の統合時に測る。

## 再現手順

```bash
# 依存（hash 固定）
uv venv -p 3.14 /path/venv && VIRTUAL_ENV=/path/venv uv pip install --require-hashes -r scripts/oss-eval/requirements.txt
# 反例テスト（対照表 + 生成した 2,448 文の変形）
/path/venv/bin/python -I scripts/oss-eval/parse_test.py
# 採点（調整中は --split dev のみ）
node scripts/oss-eval/eval-fastpath.ts --python /path/venv/bin/python --out docs/local-llm/oss-evaluation-results.jsonl
python3 -I scripts/oss-eval/summarize.py docs/local-llm/oss-evaluation-results.jsonl --llm docs/local-llm/eval-holdout-p3-rerun-p4.jsonl
# 公式の日本語 intents の確認（intents を clone して）
/path/venv/bin/python -I scripts/oss-eval/probe_official_ja.py <intents の clone> 画面をつけて 明るさを50%にして
```

Pi 実機: `scripts/oss-eval/{parse.py,majel_ja.yaml,requirements.txt}` と計測スクリプト（`scripts/oss-eval/pibench.py`）を `~/oss-eval` に置き、`python3 -m venv .venv && .venv/bin/pip install --require-hashes -r requirements.txt && .venv/bin/python -I pibench.py parse.py oss-evaluation-results.jsonl`。

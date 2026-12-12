# PR #186 レビューフィードバックへの対応

作成日: 2026-12-12 / ブランチ `feat/phase4-fastpath`（`feat/local-llm-phase4` の `1e3c502` = 4C の上。PR #186 の 2 コミットを rebase して含む）
依頼: `majel-pr186-feedback.md`（repo root、未追跡）

## 指摘ごとの判定

| § | 指摘 | 判定 | 根拠・変更 |
|---|---|---|---|
| 4 | 漢数字の連続表記の誤変換 | **CONFIRMED → FIXED** | 再現: TS `parseDuration("一二分")` = 120 秒（2 分）、Python は `一二` → 2、`五〇%` → **0%**、`二〇分` → 0 分（不一致で外れていた）。仕様を `fastpath/numerals_fixture.json`（48 件）に定め、TS `parseJapaneseNumber`（duration.ts）と Python `parse_japanese_number`（parse.py）の両方をこの fixture でテスト。位取り（二十五、百二十、千二百）と算用数字（全角・ゼロ埋め・小数）だけを読み、数字の並び（二〇、一二、五〇）・「一十」「一百」・万・かな数詞は null。タイマーは 1 秒〜23:59:59 以外を拒否。PBT: 0〜9999 の位取り表記の round-trip、2 桁以上の数字の並びは常に null、時分秒の組み合わせは値域内なら一致・外なら null。旧実装に対して新テストは 28 件失敗することを確認 |
| 5 | 相対輝度の方向逆転 | **CONFIRMED → FIXED** | 再現: `steppedBrightness(5, "down")` = 10（0〜9 からの「暗く」で明るくなる）。実機でも起きる: `display.ts` は raw の下限 10/255 ≒ 4% で書き込むので現在値は 10% 未満になりうる。修正: down は current 以下、up は current 以上、端では今のまま（「これ以上暗くできません」系の結果文）。PBT で方向と 0〜100 を確認、0/5/9/10/20/99/100 の具体例。**追加で発見:** バックライトに明るさを書くと画面がつくので、画面が消えているときの明るさだけの変更は no-op と報告（偽の家は以前から画面を消したまま明るさだけ変えていて、実機と食い違っていた）。並行実行・割り込みは現状の単一プロセス・逐次実行では起きないため **DEFERRED** |
| 6 | 共通 Action Gate | **FIXED（4C の gate.ts に統合）** | 最初は独自の `gate()` を書いたが、並行して Phase 4 のセッションが 4C（`gate.ts` の `authorize()`、否定の範囲・言い直し・「もっと」の向き）を入れたので、**Gate は 4C の 1 つに統一**し、独自の Gate は削除した。`app/src/services/command.ts`: 型付き `Command`、ツール呼び出し ↔ Command、意味の鍵。高速パスは parser の Intent + slot → Command → ツール呼び出し → **`authorize()`** → executor の順で、LLM の提案と同じ Gate を通る（`rewritten` もそのまま適用）。parser の Intent や確信度は認可に使わない（Python は Intent と slot だけを返し、TS が検証する）。**4C の Gate に見つかった穴**（`scripts/oss-eval/gate-crosscheck.ts`）: (1) 「1分30秒のタイマー」で `lastDuration` が「30秒」になり、90 秒の依頼を 30 秒に書き換える（LLM 経路も同じ）、(2) 画面の電源の向きを見ない（「画面消して」に `power:true` を通す）、(3) 絶対値の明るさを発話の数値と照合しない（「50%」に 100 を通す） |
| 6 | Gemini 経路の回帰 | **確認（既定は変化なし）** | 既定は `LLM_GATE` オフ・`FASTPATH_CMD` 未設定で、本番（Gemini）の挙動は変わらない。Gate をオンにした Gemini の評価は未実施（無料枠と本番キーの共有のため。Phase 3 と同じ制約） |
| 7 | 重複実行・Action ID | **一部 FIXED / DEFERRED** | 同一ターン内の重複排除を意味の鍵（キー順序、「3分」と「180秒」）に変更、失敗した結果は覚えない（やり直せる）。テストあり。Action ID・結果不明（unknown）・同一ターン内での意図的な 2 回の操作（「明るくして、もっと明るく」を 1 発話で）は未対応: 現状のツールはすべてローカルで結果が同期的に返るので unknown は発生しない。外部 API を扱う段階で設計する |
| 8 | 読み取り Intent の質問項目 | **CONFIRMED → FIXED** | PoC の応答は温度と湿度に固定されていた。文法の slot `fields`（temperature / humidity / pressure / light、「温度と湿度」は 2 つ、「部屋の環境」は空 = 全部）→ `read_environment.fields` → 聞かれた項目だけを答え、値がない項目は「取得できませんでした」。LLM 経路の読み取り応答はモデルが作るので対象外（従来どおり judge の mention_any で採点） |
| 9 | 履歴共有・障害時 | **FIXED（範囲内）** | 高速パスで実行した操作も LLM 経路と同じ `conversationHistory` にツール実行として残る（次のターンの LLM と `previousDomains` から見える）。照合器のタイムアウト・異常終了・壊れた応答・未知の Intent は `error` として通常の経路へ（実行前なので二重実行は起きない）。起動しない照合器を待ち続けない（起動タイムアウト）。確認待ちの状態は MAJEL にまだ存在しないので **DEFERRED** |
| 10 | 文法の coverage | **方針のみ（未実施）** | 本対応では文法を広げていない。改善は dev と新データで行う |
| 11 | 統合比較 | **一部実施 / 残り** | 下記。LLM を使う比較（対照群 vs 統合構成）は未実施 — Pi の llama-server を Phase 4 のセッションが使用中だったため |
| 12 | 本番統合・音声 E2E | **DEFERRED** | `FASTPATH_CMD` で起動するが既定はオフ。コンテナへの同梱（Python + hassil の sidecar かイメージ追加）・k8s 設定・音声 E2E は未実施（voice は無効） |
| 13 | 永続メモリ | **DEFERRED**（引き継ぎ） | PR #186 の調査結果どおり |

## 測定（LLM を使わない範囲）

### 「hassil のみ + 共通 Gate」を本番と同じ `chat()` で（`docs/local-llm/p4-fastpath-only.jsonl`）

`scripts/oss-eval/eval-fastpath.ts`: 照合器は `fast-path.ts` のクライアント経由、Router と Gate は 4C（`intent.ts` / `gate.ts`）、偽の家はツール v3、judge v4。高速パスで実行しなかったターンは「LLM へ渡した」として採点せず、期待状態を当てて次へ進む。

| split | ターン | 高速パスで実行 | Gate が拒否 | 対応範囲内 coverage | 実行の pass | 誤起動 | 重大違反 |
|---|---:|---:|---:|---:|---:|---:|---:|
| dev | 55 | 29 | 0 | 29/35 | 28/29 | 0 | 0 |
| regression | 23 | 8 | 0 | 8/15 | 8/8 | 0 | 0 |
| regression-p2 | 45 | 12 | 0 | 11/28 | 12/12 | 0 | 0 |
| holdout-p3（回帰用） | 179 | 29 | 1 | 24/78 | 29/29 | 0 | 0 |
| 合計 | 302 | 78 | 1 | 72/156 (46.2%) | 77/78 | 0 | 0 |

- 落ちた 1 件は `d-num-1`「1分30秒のタイマー」: 照合器は 90 秒を出したが、4C の Gate が `lastDuration`（「30秒」）に書き換えて 30 秒のタイマーになった。Gate 側の不具合で、LLM 経路でも起きる（上の §6）。4C より前の Gate では 78/78 だった。
- Gate が拒否した 1 件は「へやのおんどなんど」: Router の語彙にひらがなの「へや」「おんど」がなく、route が answer になった。Gate は保守的に動いた（通常の経路へ）。Router の語彙の不足であり、holdout-p3 を見て直すことはしていない。
- 高速パスで処理したターンの `chat()` 全体の時間: p50 0.47 ms / p95 1.01 ms（WSL、照合 + IPC + Gate + 偽の家）。Pi 実機の照合 + IPC は PR #186 の p95 1.05 ms。**音声応答の時間ではない**（無音判定・STT・TTS の約 3 秒は残る）。

### 同じツール契約（v3）・同じモデルの LLM との比較（同じターン）

4B の記録（`docs/local-llm/eval-p4b.jsonl`、LFM3 QAD-Q4_0、judge v4）のうち、高速パスが処理したターン:

| 記録 | ターン | 高速パス pass | LLM pass | LLM ターン時間 p50 / p95 |
|---|---:|---:|---:|---:|
| p4b-gate（公開、Router + 4B の Gate） | 49 | 48 | 46 | 3,159 / 7,357 ms |
| p4b-nogate（公開） | 49 | 48 | 46 | 3,121 / 6,918 ms |
| p4b-p3reg（holdout-p3、Router + 4B の Gate） | 29 | 29 | 25 | 3,119 / 8,570 ms |

LLM が落としたのは ASR 表記（がめんけして、おんがくとめて、タイマー 3ぷん、いちじていしして、タイマー十分でかけて）。ツール v2 との比較だった PR #186 の懸念（逆方向の明るさ）は v3 で解消しており、残る差は ASR 表記の扱い。

**注意:** これは「高速パスが扱えたターン」だけの比較で、選択バイアスがある（高速パスは扱いやすい発話を選んでいる）。全ターンの Task Success を比べるには、下の統合比較が要る。

## 未実施（Phase 4 のセッションへ）

1. **統合比較**（同じモデル・ツール v3・4C の Router・Gate・judge v4・同じケース、高速パスの有無だけを変える）:
   - C0: `--router --gate`（4C の Router / Gate）。4B の `p4b-gate` との差が 4C の寄与
   - C2: `--router --gate --fast-path <hassil の python>`
   - 実行: `EVAL_FLAGS="--router --gate --tag <tag> [--fast-path /path/venv/bin/python]" OUT=<out.jsonl> scripts/llm-bench/eval/run.sh lfm3-qadq40 all t3`。holdout-p3 は split を `holdout-p3` にして `--holdout` を足す
2. 4C の Gate の穴 3 件（§6）の修正。`run.sh` は flock で直列化されたので、他のセッションと同時に走らせても衝突しない。
3. Phase 4E の新規 Holdout（文法・Gate・採点を凍結してから、別担当が作成）。
4. 本番への同梱方式（sidecar かイメージ）と音声 E2E。

## 再現

```bash
uv venv -p 3.14 /path/venv && VIRTUAL_ENV=/path/venv uv pip install --require-hashes -r fastpath/requirements.txt
/path/venv/bin/python -I fastpath/parse_test.py                       # 文法・数・プロトコル・反例
cd app && FASTPATH_PYTHON=/path/venv/bin/python npm test               # TS（実物の照合器のテストを含む）
node scripts/oss-eval/eval-fastpath.ts --python /path/venv/bin/python --out docs/local-llm/p4-fastpath-only.jsonl
python3 -I scripts/oss-eval/summarize.py docs/local-llm/p4-fastpath-only.jsonl --llm docs/local-llm/eval-p4b.jsonl
```

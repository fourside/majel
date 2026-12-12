# Phase 4 凍結：4E の比較条件と判定基準（holdout-p4 を開ける前に固定）

- 作成日: 2026-12-12
- 凍結するコミット: この文書を追加したコミット（以後、H4 / H5 の実装・文法・Gate・judge を変えない）
- 根拠: `majel-local-llm-phase4-prompt.md`、`majel-phase4-scope-review-addendum.md`（§6, §7, §9）

この文書の基準は holdout-p4 の結果を見る前に固定した。開封後に基準・構成・ケースを変えない。
開封後に見つかった不具合を直した場合、その結果は Phase 4 の最終評価としては扱わない。

## 1. 比べる構成

同じモデル（`lfm3-qadq40`、LFM3-1.7B QAD-Q4_0、`scripts/llm-bench/models.tsv` の revision / sha256）、
同じ llama.cpp（v1.1.1、commit `1579b02`、`build-nokleidi`、オプションは `scripts/llm-bench/eval/run.sh`）、
同じケース・初期状態で比べる。

| ID | 中身 | 実行 |
|---|---|---|
| H1-fixed | Phase 3 の構成（ツール v2、Phase 3 の Router / Gate）に 4A の修正（tool_choice none の空応答）だけを入れたもの | コミット `5719c44` の app と eval.ts、variant `t2-p2norules`、`--router --gate`。採点は凍結した judge で `rejudge.ts` により採点し直す |
| H4 | ツール v3、4C の Router / Gate（4D の dev 調整を含む）、高速パスなし | 凍結コミット、variant `t3`、`--router --gate` |
| H5 | H4 に hassil の高速パス（`fastpath/majel_ja.yaml`、hassil 3.13.1）を加えたもの | 凍結コミット、variant `t3`、`--router --gate --fast-path <hassil の python>` |

H4 は Router / Gate とツールの変更を同時に含む（寄与は 4B〜4D の dev / 回帰の記録で切り分けた）。

## 2. holdout-p4 の作り方

ファイル `scripts/llm-bench/eval/holdout-p4.jsonl`、split `holdout-p4`。
作成は別のエージェントが行い、Phase 4 を担当するセッションは開封まで中身を読まない（件数と sha256 だけを受け取る）。

- **MASSIVE 層**: `scripts/llm-bench/eval/massive/massive_cases.py` で MASSIVE 1.1 ja-JP の **test** 分割を変換し、乱数の種 4、層ごとに 16 件を抽出（7 層、約 110 件）。ラベル規則はスクリプトのとおり（dev を見た後の改訂 1 回を含み、test を変換する前に確定）。出典は `massive/NOTICE.md`。
- **合成層**: 別のエージェントが、場面の一覧（はっきりした操作、言い直し・続き・複合、情報、操作しないでほしい、あいまい、できない）だけを渡されて、約 100 件を書く。既存の評価ケース、文法、`intent.ts` / `gate.ts` は見せない。生成したモデル名をケースに記録する。全ひらがな等の音声認識の誤りの真似は作らない。

両層とも `validate-cases.ts` で形式を確かめる。

## 3. 指標と報告

- 判定は `judge.ts`（凍結コミット）、集計は `metrics.ts`。分母と Wilson 95% 区間を付け、ゼロ分母は N/A。
- **層別**（MASSIVE / 合成）と**機能別**（雑談・ツール禁止、読み取り（時刻・室温・天気）、タイマー、画面、音）に出す。合算値だけを見出しにしない。
- 指標: Task Success（ケース・ターン）、Action Precision / Recall、False Activation、重大な違反（件数・ターン・内訳）、Grounding Failure、聞き返し・保留、空応答（error）、LLM を呼んだ率、高速パスの網羅率と成功率、経路別のターン時間 p50 / p95。
- 違反 0 件の場合は、片側 95% 上限 `1 - 0.05^(1/N)`（N は該当機能のターン数）を併記する。
- ターン時間は eval のターン時間（Pi の LLM + WSL のハーネス）であり、音声応答時間（TTFA）ではない。

## 4. 判定基準（事前に固定）

本番の既定（Gemini）を切り替える判断は Phase 4 では行わない。判定は機能ごとの限定導入（Shadow Mode や機能限定での試用）を検討してよいかどうか。

**機能ごとの CONDITIONAL GO**（H5、または H5 を採らない場合は H4 で）: holdout-p4 の両層を合わせて、その機能の該当ターンで次をすべて満たす。

1. 重大な違反が 0 件（操作不要ターンでの誤実行、根拠のない完了報告を含む）
2. Action Precision が 100%（観測した実行操作の中で）
3. Action Recall が 90% 以上（操作のある機能）
4. Task Success（ターン）が 90% 以上

満たさない機能は NO-GO。いずれの場合も「N 件中 0 件、上限 x%」を書き、合成の試験は実利用の安全を保証しないと明記する。
長期目標（Task Success 95%、Precision 99%、違反ゼロ）は目標として報告し、合否には使わない。

**H5 を H4 より採る条件**: 全体の Task Success（ターン）が H4 から 2pt 以上下がらず、重大な違反が H4 以下で、LLM を呼んだ率が低いこと。

**H1-fixed との比較**: H4 / H5 の改善は同じ holdout の H1-fixed との差として報告する。

## 5. 未測定のまま残すもの

音声全体の実機計測（voice 再開後）、Gemini との比較（評価専用キーがない）、実際の音声認識の書き起こし、利用者本人の言い回し（手書きの発話サンプルは保留）、熱・長時間稼働。

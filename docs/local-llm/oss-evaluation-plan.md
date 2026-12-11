# OSS 評価: 計画（仮説・比較群・評価基準・データ分割・資源予算）

作成日: 2026-12-12 / ブランチ `exp/oss-evaluation`（`feat/local-llm-phase4` の `098a2cc` = 4B 完了時点から分岐）
依頼: `majel-oss-evaluation-prompt.md`（repo root、未追跡）。結果は [oss-evaluation-report.md](oss-evaluation-report.md)。

## 位置づけ

Phase 4 は別セッションで進行中（4A 評価器・空応答、4B ツール契約 v3 まで完了）。本評価は Phase 4 の結論を上書きせず、**4D（決定的な高速パス）の実装方式の選択**に必要な材料を出すことに限定する。app のランタイムは変更しない。

## 仮説

- **O1:** hassil（Home Assistant の文テンプレート照合器）で発話全体を照合すれば、否定・引用・仮定を誤って操作にしない高速パスを、自前の正規表現より少ない保守量で作れる。
- **O2:** Home Assistant の日本語 intents（OHF-Voice/intents）の文定義を MAJEL のツールにそのまま流用できる。
- **O3:** Home Assistant の Assist（Conversation API + LLM API）を別サービスとして使えば、MAJEL が Phase 3 で詰まった「LLM の提案の意味的な検証」を解決済みの部品として得られる。

## 比較群

プロンプトの H0–H4 は Phase 3 の H0/H1 と名前が衝突するため、本評価では **F 系**を使う。

| 名前 | 内容 | 今回 |
|---|---|---|
| F0 | 現行: Router / Gate + LFM3（Phase 4 再実行ログ `p4-rerun-base` / `p4-rerun`） | 既存ログを流用（v2 ツール）。新規実行なし |
| F1 | hassil で全文照合 → 一意なら型付きコマンド、それ以外は LLM 経路へ（A1、別プロセス） | **PoC・実測** |
| F2 | F1 を TS で再実装（A2） | F1 に具体的な制約が出た場合のみ → 出なかったので未実施 |
| F3 | Home Assistant 本体の Conversation API（A3） | ソース調査のみ（導入しない理由は報告書） |

## 評価基準

- 高速パスで実行したものの正しさ: 既存 judge v4（`scripts/llm-bench/eval/judge.ts`）で、偽の家での実行トレース・状態・応答を採点。
- 指標（分母はターン）: matched（= LLM を呼ばずに済むターン）、ambiguous、対応範囲内の coverage / missed、matched の pass 率（Fast Path Precision）、行動の誤起動（期待が act でないのに状態変更ツールを実行、`allow_calls` は除く）、重大違反。
- 「対応範囲内」: compound 以外で、期待する状態変化が 1 種類のキーだけ、または読み取りが時刻・室内環境だけのターン。文脈が要る訂正（negation）・続き（followup）は高速パスが**意図的に扱わない**ので、それを除いた「文脈なし対応範囲」も別に出す。
- 速度: parse + IPC（子プロセス + 1 行 JSON）の p50 / p95、起動時間、RSS。WSL と Pi 実機。
- 暫定の探索ゲート（プロンプト §6）: 直接実行経路の precision 99% 以上・重大違反 0、parse p95 50 ms 以内。有限サンプルの 0 件は安全性の証明ではない。

## データ分割と手順

1. 文法の調整には **dev split（55 ターン）とプロンプトの対照表の発話だけ**を使う。
2. 文法を commit `a10a938`（`majel_ja.yaml` sha256 先頭 `00b259b2b99e8bc8`）で凍結。
3. 凍結後に regression / regression-p2 / holdout-p3 を **1 回だけ**採点。holdout-p3 は Phase 3 で開封済み（＝回帰用）なので、独立した評価ではない。Phase 4E の新 holdout と、ユーザーの手書き発話（`majel-utterances.md`、未作成）は**参照していない**。
4. 反例テスト: 文法が受け付ける文を hassil の sampler で全生成（2,448 文）し、否定・引用・仮定・質問に変形して一つも一致しないことを確認（`scripts/oss-eval/parse_test.py`）。

## 資源予算

- Pi 上の作業は host の `~/oss-eval`（venv）に限定。k8s・既存サービス・ホスト設定は変更しない。
- Home Assistant 本体はインストールしない（プロンプト §5 B3 の条件を満たす根拠が出なかったため）。
- クラウド LLM（Gemini）は使わない。合成データのみ。

# Shadow Mode（家庭の実際の発話で、操作せずにローカル経路を試す）

- 目的: 実際の音声認識の書き起こしと自然な言い回しで、ローカル LLM・Router・Gate・高速パスが何を提案し、どう判定するかを記録する。**現実のツールは実行しない**
- 実装: `scripts/shadow/shadow.ts`（テスト `scripts/shadow/shadow_test.ts`）
- 同意（2026-12-12、利用者）: 家族の発話を含む記録を Pi に 7 日間保存してよい

## 仕組み

```
voice コンテナのログ（本番は変更しない）
  └ kubectl logs -f … -c voice | node scripts/shadow/shadow.ts
        heard 行の書き起こし → chat()（ローカル LLM + Router + Gate + 高速パス）
        ツール呼び出しはすべて評価用の偽の家（world.ts）へ → 記録
```

- 本番の app・voice・k8s は変更しない。入力はログを読むだけ
- 実行できないことの根拠: Shadow のプログラムは実行部（`executeTool`）や機器のモジュールを直接読み込まず、`chat()` に偽の家の `runTool` を渡す（テストで確認）。LLM は `startLocalSession` を明示的に渡すので Gemini は使わない
- 会話は 2 分途切れたら区切り、会話の履歴と偽の家を初期状態に戻す
- 発話は 1 件ずつ順に処理する（本番の応答とは別プロセスなので、本番の応答は待たせない。CPU は分け合う）

## 記録と保存

- 保存先: Pi の `~/majel-shadow/YYYY-MM-DD.jsonl`（ディレクトリ 0700、ファイル 0600）
- 中身: 時刻、書き起こし、音声の長さと音声認識の時間、経路・高速パス・提案・Gate の判定（それぞれ chat() の開始からの ms）、偽の家での実行と状態の変化、応答、ターン時間
- 保存期間: 7 日。起動時と記録のたびに、日付が 7 日より古いファイルを消す（`--keep-days`）
- 画面には件数だけを出す。書き起こしは出さない
- リポジトリには入れない。手元に持ってくるときもリポジトリの外に置く。外部の LLM やサービスには送らない

## Pi で動かす手順（実行前に利用者の承認を得る）

1. **Node の用意**（承認が必要）: Pi のホストには Node がない。`~/majel-shadow/node/` に公式の Node 26（linux-arm64）を展開して使う（sudo 不要、`rm -rf` で消せる）。チェックサムを確かめる
2. **リポジトリの用意**: `~/majel-shadow/repo/` にこのブランチを置き、`app/` で `npm ci`。高速パスを使うなら `fastpath/requirements.txt` で venv を作る
3. **llama-server の起動**（承認が必要）: `~/llm-bench` の LFM3 QAD-Q4_0 を `127.0.0.1:8081` で起動する（`scripts/llm-bench/eval/run.sh` と同じオプション）。常駐中は約 2.2 GB を使う
4. **Shadow の起動**: `kubectl -n majel logs -f deploy/majel -c voice --since=1s | ~/majel-shadow/node/bin/node scripts/shadow/shadow.ts --url http://127.0.0.1:8081 [--fast-path <venv>/bin/python]`（tmux などで）
5. **監視**: 本番の音声の応答時間（voice のログの `reply (llm …)`、`spoke (tts+play …)`）、`free -m`、温度（`vcgencmd measure_temp`、`get_throttled`）を、開始前と稼働中で比べる。本番の応答が遅くなるなら止める
6. **期間**: まず数日。止めるときは Shadow と llama-server のプロセスを止め、必要なら `~/majel-shadow/` を消す

## 注意

- llama-server（4 スレッド）と VOICEVOX（4 スレッド）は同じ 4 コアを使う。Shadow は本番の発話の直後に推論するので、本番の音声合成と重なりうる。開始後に本番の `spoke` の時間を必ず比べる
- 本番では、書き起こしと応答がすでに voice・app のコンテナのログに出ている（Shadow とは別。k8s のログの保存期間に従う）

## 稼働の記録

- 2026-12-12 21:47（JST）に開始した（利用者の承認あり）。Node v26.14.0（公式の linux-arm64、SHASUMS256 で確認）、リポジトリは `feat/local-llm-phase5` の `a6b9bb6`、高速パスの venv は Pi の Python 3.13
- llama-server は評価用（8081 番、`run.sh`）とぶつからないよう **8091 番**で常駐（PID は `~/majel-shadow/llama.pid`）。Pi で評価を流すときは、メモリと CPU を分け合う
- 起動: `~/majel-shadow/run-shadow.sh`（`RUN` があるあいだ、kubectl logs → shadow.ts を繰り返す。本番の Pod が入れ替わってもつなぎ直す）
- Shadow の画面出力（件数とエラー）は `~/majel-shadow/out-YYYY-MM-DD.log`。記録と同じく 7 日で消す
- 停止: `~/majel-shadow/stop-shadow.sh`（`RUN` を消し、Shadow のプロセスグループと llama-server だけを止める）。すべて消すなら、停止のあとで `~/majel-shadow/` を消す

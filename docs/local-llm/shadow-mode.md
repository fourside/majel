# Shadow Mode（家庭の実際の発話で、操作せずにローカル経路を試す）

- 目的: 実際の音声認識の書き起こしと自然な言い回しで、ローカル LLM・Router・Gate・高速パスが何を提案し、どう判定するかを記録する。**現実のツールは実行しない**
- 実装: `scripts/shadow/shadow.ts`（テスト `scripts/shadow/shadow_test.ts`。app/ から `node --test ../scripts/shadow/shadow_test.ts`）。記録の見直しは `scripts/shadow/review.ts`（Pi の上で実行する。本番の Gemini の応答は正解ではないので、自動では判定せず、すべて「unjudged」として出す）。どちらも `--help` で使い方を出す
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

## Pi での動かし方（`scripts/shadow/pi/`）

```
host:     kubectl logs -f (voice, --timestamps) ──> ~/majel-shadow/in.fifo
sandbox:  nice 19 + unshare -rn（自分専用のネットワーク名前空間。loopback だけ）
            llama-server 127.0.0.1:8091  <──  node --permission shadow.ts  <──  FIFO
```

- 起動: `~/majel-shadow/repo/scripts/shadow/pi/start.sh`、停止: `stop.sh`（start.sh が作った 2 つのプロセスグループだけを止める）
- 置き場所: `~/majel-shadow/`（0700）。`node/`（公式の Node 26、チェックサム確認済み）、`repo/`（コード）、`venv/`（hassil）、`records/`（記録、0600）、`out-YYYY-MM-DD.log`（件数とエラーだけ）
- すべて消すとき: 停止してから `~/majel-shadow/` を消す

### 隔離（なぜ届かないか）

| 経路 | 仕組み | 確認 |
|---|---|---|
| 本物の実行部・機器 | `chat()` に実行部の既定値はなく、本番の API だけが `tools/executor.ts` を渡す。Shadow は偽の家を渡す | `shadow_test.ts` が import をたどり、実行部と機器のモジュールに届かないことを確かめる |
| k8s の API・外部のネットワーク | llama-server と Node は `unshare -rn` の中。loopback 以外のインターフェースがない。kubectl は外側でログを FIFO に書くだけ | 名前空間の ID がホストと違う。中から 6443 と外部に届かない |
| ファイル・資格情報 | Node の権限モデル: 読めるのはコードと記録、書けるのは記録だけ。環境変数は PATH と HOME だけ | `/etc/rancher/k3s/k3s.yaml` の読み取りとホームへの書き込みは `ERR_ACCESS_DENIED` |
| 本番の応答 | 別プロセスで、本番はログを書くだけ。Shadow が止まっても落ちても本番は影響を受けない | — |

注意: hassil の python（子プロセス）は Node の権限モデルの外だが、同じ名前空間の中なのでネットワークはない。
Pi のユーザーは `/etc/rancher/k3s/k3s.yaml`（644）を読めるので、Pi の上で動く任意のプロセスが k3s の管理者権限を持てる。これは Shadow とは別のホストの問題（変えるには sudo が必要）。

### キュー、時刻、保存

- 発話の時刻は kubectl のタイムスタンプ（voice がログを書いた時刻）。会話の区切り（2 分）もこの時刻で決める。kubectl の `--timestamps` は RFC 3339 のナノ秒（`2026-12-12T13:00:00.123456789Z`）なので、`Date` に渡す前にミリ秒まで切る
- `chat()` は各段階（書き起こしを含む）を console に出すので、shadow.ts は `console.log` と `console.warn` を黙らせ、件数だけを自分で出す
- サンドボックスの Node は `--allow-net` を付ける。loopback の llama-server に届くためで、名前空間には他に何もない
- 待ち行列は 4 件まで。あふれたら古いものを捨てる。番が来たときに 60 秒より古い発話は、遅れて処理せずに捨てる
- 捨てた発話は `{at, dropped: "queue_full" | "stale"}` として記録する（書き起こしは残さない）。成功率の分母から黙って外さない
- 7 日より古い記録は、起動時、記録のたび、1 時間ごとに消す（発話がない日が続いても消える）。止めている間は消えない（再開時に消える）
- 1 日のファイルは 20 MB まで。超えたら記録せず件数だけ数える
- CPU: llama-server と Node は nice 19。VOICEVOX・Kanaria・ウェイクワードを優先する

## 稼働の記録

- 2026-12-12 21:47（JST）開始（利用者の承認あり）。23:03 に上の隔離した構成で再起動した（`feat/phase6-p0`）
- 本番の voice の timing の行（PR #191、#192 で 2026-12-12 22:5x にデプロイ）で、Shadow の有無による応答時間の差を比べる

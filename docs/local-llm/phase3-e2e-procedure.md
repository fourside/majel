# 音声全体の時間（TTFA）の計測手順（Phase 3 では未実施）

Phase 3 では、テキスト経路（app の `chat()` から llama-server まで）だけを測った。この文書は、発話の終わりから最初の意味のある音声が出るまで（TTFA）を Pi の実機で測るための手順。voice コンテナに計測用のコードを入れる必要があり、家で動いている音声機能に触れるため、別の段階で行う。

## 今の処理の流れ（`voice/listener.py`、`tts.py`）

1. ウェイクワードを検出し、`/api/voice/phase`（listening）を送る
2. `record_request`：無音が `END_SILENCE_SEC`（1.2秒）続いたら録音を終える
3. `stt.transcribe`（Kanaria）
4. `ask_app`：`/api/voice` に全文を送り、応答を全文で受け取る（ストリーミングなし）
5. `tts.speak`：文ごとに合成し、1文目を再生している間に次の文を合成する（`aplay`）

今のログにあるのは、STT の時間、LLM の時間（`ask_app` の往復）、TTS と再生の合計時間だけ。最初の音声が出た時刻、録音の終わりと実際の発話の終わりとの差は記録していない。

## 計測点（同じ turn ID、すべて `time.monotonic()`）

| 計測点 | 記録する場所 |
|---|---|
| t0 実際の発話の終わり | 録音 fixture の既知の時刻。マイクを使う場合は「最後に音量が閾値を超えたチャンク」の時刻 |
| t1 録音の終了 | `record_request` が戻る時刻（t1 − t0 ≒ `END_SILENCE_SEC`） |
| t2 STT の完了 | `transcribe` の後 |
| t3 app への送信 | `ask_app` の直前 |
| t3a Router / Gate の判定、LLM の初回トークン、ツールの実行、完了 | app 側：`chat()` の `onEvent` に時刻を付けてログに出す。応答ヘッダで turn ID を往復させる |
| t4 応答の受信 | `ask_app` の後 |
| t5 1文目の合成の完了 | `produce` の1回目の `wavs.put` |
| t6 最初の音声の再生開始 | 1回目の `play` の直前（`aplay` の起動遅れは別途、ループバックで補正する） |
| t7 再生の完了 | `speak` が戻る時刻 |

TTFA = t6 − t0。「定型の受付音」（ビープなど）を足す場合は、意味のある応答の TTFA とは別に記録する。異なるサンプルの中央値を足し合わせて、E2E の値として扱わない。

## 手順

1. **fixture を用意する**：発話の WAV を 30〜50本。合成音声または家族の同意を得た録音で、無音の末尾は含めない。内容は、Phase 3 の dev / regression の発話から、直接の回答・操作1回・読み取り・確認・複合依頼の5種類を選ぶ。私的な内容は入れない
2. **voice に fixture モードを足す**（`MAJEL_FIXTURE_DIR`）：マイクとウェイクワードの代わりに WAV を順に読み、上の計測点を JSON Lines で出す。再生はループバックデバイスに出して、スピーカーを鳴らさない選択肢も用意する
3. **app 側**：`/api/voice` が `chat()` の TraceEvent に時刻を付けてログに出す。`LLM_PROVIDER=local LLM_ROUTER=on LLM_GATE=on` の試験用デプロイ（別の Deployment、または一時的な overlay）で動かす。llm サイドカーは `127.0.0.1:8081`。フラグは `scripts/llm-bench/eval/run.sh` と同じものを使う（LFM2.5 には `-ub 32 -cms 0`）
4. **条件を分ける**：
   - 起動直後（モデルのロード、キャッシュなし）と、暖まった状態
   - 推論だけを動かす場合と、Chromium・sensors・voice を通常どおり動かす場合
   - llm と VOICEVOX のスレッド数（2/3/4）
   - 連続10ターン（会話履歴が伸びたときのキャッシュの効き方）
5. **資源を記録する**：各コンテナの `memory.current` / `memory.peak` / `memory.events`、ホストの MemAvailable、swap、major page fault、温度、`vcgencmd get_throttled`
6. **集計する**：種類ごとに TTFA の p50 / p95 / 最大値 / 標本数 / 失敗数。Gemini（現行）とローカルで、同じ fixture を使う

## 実施のときの注意

- 家の音声機能を止める時間帯を事前に決める。本番の Deployment は変えず、試験用の Deployment を一時的に動かして、終わったら消す
- Gemini と比べる場合は、無料枠の1日の上限に注意する（Phase 3 の評価中に上限に達していた）。本番と同じキーを使うと、本番の枠を食う
- 目標の目安（計画書から）：直接の回答で TTFA p50 4秒程度以下。Gemini の通常時（4.5〜6秒）より悪くしないこと

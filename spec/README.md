# 形式仕様

[Quint](https://quint-lang.org/) で書いたモデルを、TLC で全状態調べる。

- `voice.qnt`: 音声の会話でやりとりする 3 者
- `audio.qnt`: `audio-player` と、それを呼ぶタイマー・音声コマンド・mpv プロセス

## voice.qnt

| モデルの部分 | 実装 |
| --- | --- |
| `voice` | `voice/listener.py`（`show_phase`、`ask_app` の 60 秒の打ち切り、フォローアップ） |
| `pending`、`history`、`chatSucceeds` / `chatFails` | `app/src/routes/api.ts` の `createApiRoutes()` の `/api/voice`（閉包の `conversation` と `record()`）と `/api/voice/phase`、`app/src/services/llm.ts` の `chat()`、`app/src/services/conversation.ts` の `record()` |
| `ui`、`reduce`、`uiCloses` | `app/ui/voice.ts` の `reduce`（`ui.view` と `asked` / `transcript` / `response` は `Voice` の各 view、`closeIn` は返す `closeAfterMs`）と `voiceDriver` のタイマー、`app/ui/ws.ts` の `handleWsMessage` |

### 時間

1 単位 = 5 秒。`tick` で時間が進み、期限が来たタイマー（UI の `closeIn == 0`、`voice` の打ち切り）は時間がそれ以上進む前に発火する。

- `PHASE_MAX`: `PHASE_MAX_MS`。`ASK_TIMEOUT` より長くないと、voice が返事を待っている間に画面が閉じる（`waitingIsVisible`、`spokenReplyIsShown`）
- `HOLD`: `DONE_HOLD_MS` / `EMPTY_HOLD_MS`
- `ASK_TIMEOUT`: `ask_app` の `urlopen(timeout=60)`
- `RECORD_MAX`: 声の始まりまで 5 秒、発話は最大 10 秒、終わりの無音 1.2 秒、STT を合わせた上限（仮定）
- `SPEAK_MAX`: 返事 1 回の読み上げの上限（仮定）
- `chat()` の所要時間には上限を置かない（モデル呼び出し 1 回は 15〜30 秒で打ち切られるが、1 ターンに最大 5 ラウンドある）

voice が待つのをやめた依頼（打ち切りで接続が閉じ、`c.req.raw.signal` が abort される）は、`chat()` が終わっても何も残さない。履歴に入れず、broadcast せず、残りのツールも実行しない（`chat()` の `abandoned`: `kept` は `nothing` になり、`/api/voice` も abort されていたら `record()` しない）。モデルでは `awaited(u)` が偽のときにあたる。履歴は、`chat()` が返した 1 つの `Exchange`（依頼と返事の組）を、`/api/voice` がそのとき持っている会話に `record()` で一度に加える（重なった依頼が互いの組を上書きしない）。

画面に出る返事が最後の依頼への返事であること（`answerIsForLatestRequest`、`spokenReplyIsShown`）は、このサーバー側の abort による打ち切りに頼っている。モデルから `awaited(u)` の条件を外すと、この 2 つは破れる。画面は `speaking` の返事を、待っている依頼（`waiting` の `asked`）があるときだけ表示する。wake word と `done` は `asked` を空にするので、録音中に古い返事が出ることはない。これは録音中だけに効く二重の守りで、新しい依頼の `thinking` の後に古い依頼の `speaking` が届けば、新しい発話と古い返事が組になって表示される。

WebSocket の broadcast はサーバーの送信順に届き、届くまでの時間は秒の単位より十分短いので、broadcast と同時に UI に反映する。

### 性質

- `answerIsForLatestRequest`: 画面の返事は、最後に頼んだ発話への返事で、表示中の発話と組になっている
- `waitingIsVisible`: voice が返事を待っている間、画面は会話を表示している
- `spokenReplyIsShown`: 読み上げている返事は画面にも出ている
- `historyPairsReplies`: 履歴の返事は、その直前にある自分の発話への返事
- `dashboardWillClose`: 会話の表示には必ず閉じるタイマーがある

## audio.qnt

| モデルの部分 | 実装 |
| --- | --- |
| `procs`、`mpvExits` | mpv プロセス。一時停止していなければ自分で終わる（アラームの再生が終わる）。`quit` を受けたら一時停止中でも終わる |
| `mpvProcess`、`playback`、`exit` | `app/src/services/audio-player.ts` の `player` と、`play()` が登録する `finished.then` |
| `threads`、`queue` | `exclusive` の順番待ちと、`await` の途中にある操作。`stop.ipc` → `stop.wait` は `quit()`、`ipc` は `switchTo()`、`ring.wait` はタイマーの `ring()` が再生の終わりを待っているところ |
| `timer`、`ringGen` | `app/src/services/timer.ts` の `createTimer`（`ringGen` は `state === ringing` の同一性） |
| `userCommands` | `app/src/tools/executor.ts` の `stop_audio` / `pause_audio` / `resume_audio`（音声コマンドは同時に 1 つ） |

`audio-player` の操作は `exclusive` で 1 つずつ順に動くので、操作の途中に入りうる外のできごとは mpv の終了と SIGTERM のタイマーだけになる。そのため `pause()` / `resume()` は、IPC が返ってきたときに同じ mpv がまだ再生中である場合だけ状態を変える。`stop()` は状態を書き換えず（`finished.then` が idle にする）、SIGTERM は止めようとした mpv にだけ送る。

1 ステップは、JS で途中に別の処理が入りえない区間にあたる。mpv の `close` と `finished.then` は同じステップにする。IPC の宛先は送った時点でソケットを持っている mpv で、返ってくるまでの間に別の処理が入りうる。時間は持たず、タイマーはいつ鳴ってもよい（1 秒のタイマーもある）。

### 性質

- `atMostOneMpv`: mpv は同時に 1 つしか動かない
- `stateMatchesMpv`: 処理が落ち着いたとき（`await` の途中の呼び出しがタイマーの `ring()` だけのとき）、`getPlaybackState()` は mpv の実際の状態と一致する
- `alarmOnlyWhileRinging`: 処理が落ち着いたとき、音が鳴っているならタイマーは鳴っている状態

## 実行

```sh
spec/check.sh
```

mise（Java）と npx（Quint）が要る。性質が破れたら、そこに至る最短の手順を表示する。

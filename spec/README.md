# 形式仕様

`voice.qnt` は、音声の会話でやりとりする 3 者を [Quint](https://quint-lang.org/) で書いたモデルで、TLC で全状態を調べる。

| モデルの部分 | 実装 |
| --- | --- |
| `voice` | `voice/listener.py`（`post_phase`、`ask_app` の 60 秒の打ち切り、フォローアップ） |
| `pending`、`history`、`chatSucceeds` / `chatFails` | `app/src/routes/api.ts` の `/api/voice` と `/api/voice/phase`、`app/src/services/llm.ts` の `chat()` |
| `ui`、`onPhase`、`uiCloses` | `app/ui/voice.ts` の `onVoicePhase` と `app/ui/ws.ts` の `handleWsMessage` |

## 時間

1 単位 = 5 秒。`tick` で時間が進み、期限が来たタイマー（UI の `closeIn == 0`、`voice` の打ち切り）は時間がそれ以上進む前に発火する。

- `PHASE_MAX`: `PHASE_MAX_MS`。`ASK_TIMEOUT` より長くないと、voice が返事を待っている間に画面が閉じる（`waitingIsVisible`、`spokenReplyIsShown`）
- `HOLD`: `DONE_HOLD_MS` / `EMPTY_HOLD_MS`
- `ASK_TIMEOUT`: `ask_app` の `urlopen(timeout=60)`
- `RECORD_MAX`: 声の始まりまで 5 秒、発話は最大 10 秒、終わりの無音 1.2 秒、STT を合わせた上限（仮定）
- `SPEAK_MAX`: 返事 1 回の読み上げの上限（仮定）
- `chat()` の所要時間には上限を置かない（モデル呼び出し 1 回は 15〜30 秒で打ち切られるが、1 ターンに最大 5 ラウンドある）

voice が待つのをやめた依頼（打ち切りで接続が閉じ、`c.req.raw.signal` が abort される）は、`chat()` が終わっても何も残さない。履歴に入れず、broadcast せず、残りのツールも実行しない（`chat()` の `abandoned`）。モデルでは `awaited(u)` が偽のときにあたる。履歴は、依頼と返事を組にして `chat()` の終わりに一度に入れる。

WebSocket の broadcast はサーバーの送信順に届き、届くまでの時間は秒の単位より十分短いので、broadcast と同時に UI に反映する。

## 性質

- `answerIsForLatestRequest`: 画面の返事は、最後に頼んだ発話への返事で、表示中の発話と組になっている
- `waitingIsVisible`: voice が返事を待っている間、画面は会話を表示している
- `spokenReplyIsShown`: 読み上げている返事は画面にも出ている
- `historyPairsReplies`: 履歴の返事は、その直前にある自分の発話への返事
- `dashboardWillClose`: 会話の表示には必ず閉じるタイマーがある

## 実行

```sh
spec/check.sh
```

mise（Java）と npx（Quint）が要る。性質が破れたら、そこに至る最短の手順を表示する。

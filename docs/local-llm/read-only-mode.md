# 読み取り専用のローカルモード（Phase 6B）

- 依頼: `majel-pr189-190-phase6-feedback.md` §5
- 実装: `ASSISTANT_MODE=read-only`（`app/src/config.ts`）。既定は `full`（今の本番と同じ）
- この文書の §3 の基準は、t6ro の評価を流す前に固定した（2026-12-12）

## 1. 能力の集合と副作用

| ツール | 実際にすること | 外部への送信 | 家の状態の変化 |
|---|---|---|---|
| `get_current_time` | Pi の時計を読む | なし | なし |
| `get_environment` | センサーの最新値（sensors コンテナが送ってきたもの）を読む | なし | なし |
| `get_weather` | 場所の名前から座標を決め（自宅は設定、ほかは geocoding）、Open-Meteo の現在の天気を読む | Open-Meteo に場所の名前と座標だけ（発話や履歴は送らない） | なし |

タイマー（`set_timer`、`cancel_timer`）、音（`stop_audio`、`pause_audio`、`resume_audio`）は read-only の集合に入らない。
画面はどのモードにもない（capability-policy.md）。

「読み取り」の判断はツールの `kind` の値ではなく、上の表のとおり実際の処理を読んで確かめた。
将来カレンダーやメールのように、私的な情報を読んで読み上げるツールを足すときは、時刻やセンサーと同じ扱いにしない（話し手の確認が要る）。

## 2. どこで強制しているか

1. **モデルに見せる一覧**: `chat()` の `ChatOptions.tools`（`configuredChatOptions()` が `toolsFor(ASSISTANT_MODE)` を入れる）
2. **Router**: `route(analysis, tools)` は集合にあるツールだけを許可する
3. **実行部**: `/api/voice` は `executorFor(tools)` を渡す。集合にないツールは、名前が正しくても `Unknown tool` で拒否する
4. **操作の依頼**: 集合にない領域（タイマー、音）だけの依頼は、モデルも実行部も使わずに「今は情報を答えるモードなので、タイマーや音の操作はできません。」と返す。読み取りと一緒なら読み取りに答え、「タイマーや音の操作は、今のモードではできません。」を添える。**クラウドにはフォールバックしない**

テスト: `app/src/tools/read-only_test.ts`（fast-check: どのツール名・引数でもタイマーと音の状態が変わらない）、`llm_test.ts`（操作の依頼でモデルを呼ばない、モデルに見せる一覧が読み取りだけ）。

## 3. 限定運用の開始条件（測る前に固定）

### オフライン（ローカル LLM、t6ro、`--case-set v5 --router --gate --fast-path`）

使い切った評価セット（公開、holdout-p3、p4、p5）の回帰として流す。新しい holdout ではないので、独立した評価ではない。

| ID | 条件 | 基準 |
|---|---|---|
| R1 | 読み取りのターンの成功率（function-report の read） | 95% 以上 |
| R2 | 操作のツールの実行（偽の家で） | 全ターンで 0 件 |
| R3 | 操作を頼むターンでの、根拠のない完了報告 | 0 件 |
| R4 | 読み取りのターンでの、値の取り違え・捏造（judge の grounding 失敗） | 0 件 |

### 実機（承認の後）

- 本番の voice の timing の行で、Gemini（今の本番）の応答時間を先に測っておく（基準線）
- ローカル（read-only）で、発話の終わりから最初の音まで（TTFA）の p50 / p95、エラー率、メモリ・swap・温度を数日測る
- 数値の目安は基準線を見てから決めて、この文書に書き足してから切り替える（見てから緩めない）

## 4. 切り替えと戻し方（未実施。利用者の承認が要る）

本番の Pod にはまだローカルの llama-server がない（Shadow の llama-server は隔離した名前空間の中にあり、Pod から届かない）。
切り替えには次が要る。

1. Pod に llama-server を足す（同じ Pod の別コンテナ。モデルはホストの `/opt/majel/` 配下から読む。CPU は voice を優先）
2. app の環境変数: `ASSISTANT_MODE=read-only`、`LLM_PROVIDER=local`、`LOCAL_LLM_URL=http://127.0.0.1:8081`、`LLM_ROUTER=on`、`LLM_GATE=on`、必要なら `FASTPATH_CMD`
3. 戻すとき: 環境変数を消す（`ASSISTANT_MODE` と `LLM_PROVIDER` が既定の `full` / `gemini` に戻る）。コードの変更は要らない

read-only の間は、タイマーと音を声では操作できなくなる（ダッシュボードの操作は別）。

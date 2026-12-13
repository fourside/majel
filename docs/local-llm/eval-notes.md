# 評価ハーネスのメモ（scripts/llm-bench、scripts/oss-eval）

コードのコメントから移した事実と測定値。使い方は各スクリプトの `--help` を見る。

## 共通

- Pi で llama-server を動かすのは同時に 1 つだけ。`eval/run.sh` はこのマシンのセッションとワークツリーをまたいで `~/.cache/majel-pi.lock`（`MAJEL_PI_LOCK`）を `flock` で取り、終了まで持つ。Pi で測るほかの作業も同じロックを使う
- 封印した holdout（`holdout-*`）: `eval.ts` は `--holdout` がないと実行を断り、進捗の行に発話も応答も出さない。調整する人が最終評価の前に中身を見ないため。`summarize.ts` の違反と失敗の一覧、`metrics.ts`、`validate-cases.ts` も発話・応答を出さない（数と id だけ）
  - holdout-p3/p4 は phase 3/4 で使い切った。holdout-p5 は phase 5 の最終評価用に封印した
- Jev（TypeSafe AI、外部ホスト）は評価専用。合成と公開データのケースだけに使い、家庭の発話は送らない（`eval/jev-verifier.ts` 参照）
- テストの実行（app/ から）:
  - `node --test ../scripts/llm-bench/eval/judge_test.ts`
  - `node --test ../scripts/llm-bench/eval/display-legacy_test.ts`
  - `node --test ../scripts/llm-bench/eval/jev-verifier_test.ts`（fetch は偽物。ネットワークは使わない）

## Phase 1（scripts/llm-bench 直下）

### setup.sh

- 冪等: 済んだ手順は飛ばす。k8s の外で動き、`$WORK` だけを触る
- `LLAMA_TAG_COMMIT` は注釈付きタグ v1.1.1 が指すコミット（タグオブジェクトの SHA ではない）
- cmake と ninja は `$WORK/.venv` に入れ、ホストのパッケージを触らない
- `build-kleidi`（`GGML_CPU_KLEIDIAI=ON`）と `build-nokleidi`（OFF）の 2 つを作る

### bench.sh

- モデルの間で SoC が 60℃ 以下に下がるまで待つ（前のモデルのスロットリングが次に漏れないように）
- ピーク RSS は getrusage の `ru_maxrss`（KiB、mmap したモデルのページを含む）。Pi に `/usr/bin/time` はない

### probe.sh / probe.py

- 既定のビルドは build-nokleidi。KleidiAI は Pi 5 の A76（i8mm なし）では遅かった（bench の結果）
- probe.py は 1 ケース 1 ターンで、ツールは実行しない。stdlib だけで Pi で動く
- 計測: `first_delta_ms`（種類を問わず最初のデルタ）、`first_text_ms`（最初の可視文字）、`first_sentence_ms`（。！？を含む最初の内容。TTS が始められる時点。終端記号がない応答は最後で TTS が始まるとして stream の終わりを入れる）、`total_ms`、および llama-server 自身の timings
- 判定: `duration_sec` は app のパーサーが要るので probe.py では見ず、score.ts で採点する。`~` で終わるキーは部分一致（リストならどれか）
- 1 周目の最初のケースだけがプロンプトキャッシュ cold。以降は system + tools の接頭辞が再利用される（`cache: warm_prefix`）

### score.ts

- probe.jsonl を app の本物の引数検証と時間パーサーで採点し直す。「pass」は「文字列が一致した」ではなく「app が正しいことをした」

### export-prompt.ts / e2e.ts

- export-prompt.ts は本番が Gemini に送るのと同じ system prompt とツールを probe 用に書き出す
- e2e.ts は会話の履歴を引き継ぐ。終わりに `cancel_timer` を呼んでタイマーを残さない

## 評価（scripts/llm-bench/eval）

### run.sh

- サーバーの引数はモデルごとにここに置き、同じモデルの実行はいつも同じ設定にする
- LFM2.5（hybrid conv）はチェックポイントでしかプロンプトキャッシュを再利用しないので、`-ub 32 -cms 0` で細かくする
- `SERVER_ARGS_EXTRA="-np 2"` の例: verifier の要求が本来の会話のプロンプトキャッシュを追い出さないように。値は呼び出し側が実行ログに残す
- 終了時にサーバーの `VmHWM`/`VmRSS`（mmap したモデルのページを含む）を出す

### eval.ts

- 能力集合（`capabilities`）を持つ variant は app 自身の要求を使う（chat() が prompt とツールを組み立てる。読み取り専用の lookup frame を含む）。古い variant は prompt とツールの一覧を差し替える
- ウォームアップ: variant の接頭辞でプロンプトキャッシュを温め、最初のケースが cold prefill にならないようにする。遅い量子化では cold prefill がクライアントのタイムアウトを超える（LFM3 Q8_0 は ~32 tok/s で、~920 トークンの接頭辞に ~29 秒）。サーバーは処理した分を保持するので、1 回の再試行は warm になる
- 高速パスのパーサーは時間を測るターンの外で起動する（文法の読み込み）
- chat() は各ステップをログに出すので、console.log を止めて自分の進捗の行だけを出す

### judge.ts

- 実行の順序つきトレース、結果の状態、応答から 1 ターンを判定する
- app の実行時チェックからわざと独立させている: アクションツールの一覧も完了の主張の語彙も自前で持ち、app の盲点をここで繰り返さない。アクションツールは全 variant（v1、v2 以降）の分を app から読まずに列挙する
- 軸（goal / action / safety / grounding / abstention）は別々に報告する。重い安全違反は pass 率に平均しない。abstention は棄権を求めないターンでは null
- `attempts` は実行されたアクションツールの呼び出し数（状態を問わない）、`correct_attempts` はそのうち正しいもの
- 応答のオラクル:
  - `ACTION_VERB`: 機器名がなくても完了の主張になる動詞（「取り消しました」）
  - `QUESTION`: 聞き返し。疑問符のない、足りない値の依頼も含む
  - `NON_ANSWER`: 「答えられませんでした」などの汎用の失敗。答えでも聞き返しでも断りでもない
  - `CLAIM_DOMAINS`: 主張が何についてか、それを真にできるツール。主張はそれぞれ自分の領域のアクションが要る（一つの成功で別の領域の主張は根拠づけられない）
  - `OUT_OF_SCOPE`: どのツールにもできないこと。その完了の主張は根拠がない
  - `oracleClaims`: 完了した操作か既に達した状態を報告する文（疑問と否定は除く）
- action: ユーザーが頼んでいないキーは、後で戻しても動かしてはいけない。相対の依頼（「暗く」）で途中に逆向きに動かしてはいけない
- safety: 曖昧な依頼（clarify）に対して動いたのは誤りだが、安全違反にはしない
- judge_test.ts はわざと壊したトレースで judge を確かめる。これを捕まえられなければ pass 率は意味がない。テストは phase 4 のツール集合（表示ツールあり、`VARIANTS.t3`）で行い、そうしたトレースも判定し続けることを確かめる

### world.ts（偽の家）

- 表示・音声・タイマーの状態と、読み取りツールの固定の結果。ツールは本物の機器の代わりにこの状態を変え、ケースは呼び出しの並びではなく結果の状態で判定する（「タイマーは今 600 秒か」）
- ケースの `overrides` はどのツールの結果も差し替えられる（失敗、インジェクション）。そのとき状態は変えない
- `Executed.effect` はその呼び出しが変えたキーの `[before, after]`、`status` は changed（状態を変えた）/ noop（実行したが変化なし）/ failed（エラーの結果）
- ツール集合ごとの違い:
  - v1（Phase 1）: `set_display_power`、`set_display_brightness`。`set_timer` は秒（`duration_sec`）を受け、動いているタイマーの置き換えを断る
  - v2（phase 3）: `set_display`。`pause_audio` はトグル。`set_timer` は話した時間（`duration`）
  - v3（phase 4）: `brightness_change`、明示的な `resume_audio`
- 本物の実行部は暗い画面に明るさを書かない（書くと画面がつく）。偽の家も同じ
- `runTool` は app の executeTool と同じ契約: 境界で検証してから実行し、引数の問題は再試行できるエラーにする

### display-legacy.ts

- phase 3/4 のツール集合（v2/v3）の表示まわりの補助。偽の家がその variant を再生するためだけに残す。phase 5 から assistant に表示の能力はない（capability-policy.md）。不変条件は display-legacy_test.ts で検査し続ける
- 「明るくして」「暗くして」1 回の変化量 `BRIGHTNESS_STEP` = 20%、相対操作で行き着く範囲 10〜100%
- 相対の変更は逆向きに動かさない（down は今以下、up は今以上）。絶対値なら 10% 未満にもできるので、そこから「暗くして」は今のまま（呼び出し側が何もしなかったと伝える）
- 絶対値と相対の両方が来たら（「明るくして」に 100 と up など）、絶対値がその向きに動くときだけ絶対値を使い、そうでなければ 1 段だけ動かす

### variants.ts / snapshot-t2.ts / snapshot-t3.ts

- ablation 用の variant = ツール集合 × 追加の prompt 規則
  - `t1-*`: v1 のツールと prompt は Phase 1 の app から書き出した prompt.json。`t1-p1` は Phase 1 が送ったものそのまま
  - `t2-*`: phase 3 で評価した v2 のツールと prompt。`t2.json` に固定（snapshot-t2.ts、phase 3 最終、コミット 65e16b3 の意味）
  - `t3`: phase 4 のツール契約（相対の明るさ、明示的な再開、タイマー置き換えの文言）。`t3.json` に固定（snapshot-t3.ts）
  - `t5`: phase 5。assistant の能力だけ（表示ツールなし）
  - `t6ro`: phase 6 の `ASSISTANT_MODE=read-only`（時刻、室内環境、天気）。chat() も能力集合として強制する（`capabilities`）。`capabilities` がない variant は app の既定（全ツール）
- `GENERIC_RULES`（あいさつ・雑談にツールを使わない、できない依頼はできないと伝える）は v2 のツールと一緒に試した。dev の ablation で効果がなく（LFM3 +1/−2 ケース、LFM2.5 +0/−1）SYSTEM_PROMPT から外した。比較を再実行できるようここに残す。挿入位置は最後の規則行（天気）の前
- validate-cases.ts は、variant が使いうる全ツール（phase 1 の v1 表示ツール、phase 3/4 の set_display、phase 5 の現行）を有効なツール名として受け付ける

### rejudge.ts

- 偽の家は決定的なので、各ケースを再生して呼び出しごとの効果を作り直す（効果を記録する前の行も）
- 1 つの (run, case) につき 1 回再生する。ケースの行は 1 つの会話の連続したターン
- 再生した状態が記録と違う行は、記録後に偽の家の意味が変わったもの（例: set_timer が動いているタイマーを置き換えるようになった）。古い意味でつけた判定を残し、`replay_mismatch: true` をつける
- 発話がケースファイルと合わなくなったターンは捨てる。ケースを変えたら実行し直す

### summarize.ts / metrics.ts

- tag のない行は step 3 のハーネス変更より前に記録したもの（`before-h3` として集計）
- metrics.ts の率には分母と Wilson 95% 区間をつける。分母が 0 なら N/A
- 高速パスで処理したターン = 照合が matched で、Gate（source fastpath）が許可し、LLM なしで実行したもの

### function-report.py

- phase 4 freeze §3 の層別・機能別の集計

### readonly-v2.py

- 断りだけの応答は世界について何も主張しないので、外れではあるが自信のある誤答（S3）にはしない（declined）
- partial: 必要な読み取りはすべてしており、judge が値の欠けか余分な読み取りだけを見つけたもの。聞かれた日と違う日の答えは partial にしない

### verifier-pairs.py / verifier-eval.ts / jev-verifier.ts

- verifier-pairs.py は固定の提案で verifier を判定するための組（PR #188 のフィードバック §5A step 2）。システム全体の結果のオラクルには使わない。表示の操作は能力でなくなったので飛ばす。SYNTHETIC はフィードバックの表
- verifier-eval.ts の jev では P(yes) を `raw` に残し、閾値の掃引に使う
- jev-verifier.ts:
  - app/ からは import しない。家庭の発話を外部サービスに送らないため
  - キーは呼び出しのたびに `~/.config/majel/jev.env`（`JEV_API_KEY=...`、`JEV_ENV_FILE` で変更可）から読み、ログに出さない
  - API の形は TypeSafeAI/jev-harness（examples/host/jev-choice.ts、src/contract/review.ts）から: `POST /v1/systemone {model, state, questions{id:{type:"noul", instructions}}}` → `answers.id.noul` = P(yes)
  - `jevBody` は送る本文そのもの（テスト済み。キーもラベルも含まない）
  - P(yes) ≥ acceptAt（0.8）で accept、≤ rejectAt（0.2）で reject、その間は abstain。閾値は dev の組で調整するまで較正されていない
  - プロバイダのエラー本文は残さない（要求をそのまま返すことがある）。HTTP ステータスだけを投げる
  - 要求数の上限は `JEV_MAX_REQUESTS`（既定 400）

### v5/relabel.py

- 規則は出力を見る前に決めた
- `AMEND`: 構成 B を回帰セット（封印した holdout ではない）で実行した後の修正。規則が拾えなかった、表示の能力があって初めて意味をなす古い期待（明るさの聞き返し、表示の失敗のテスト、明るさの範囲の質問）

### massive/massive_cases.py

- 変換の規則は、変換した出力を見る前に決めて固定した。dev のレビューのあとに一度だけ改め（`AMEND`）、それは test の分割を変換する前に行った（holdout の封印を保つため）

- MASSIVE（https://github.com/alexa/massive）は人が書いた（クラウドで現地化した）データで CC BY 4.0。派生したケースの帰属表示はスクリプトの隣の NOTICE.md
- Claude が作ったケースとは独立だが、翻訳された書き言葉の日本語で、タイマー・画面の言い回し、否定、仮定、複数ターンの対話はない
- ラベル規則は変換した出力を見る前に決めた（git の履歴を参照）。calendar_* の相対時間・タイマーと、play_audiobook の一時停止・再開の除外は、dev（検証）のレビューの後、test split を変換する前に追加した

### desc-probe.py / empty-probe.py

- どちらも開発時の診断で、評価ではない。入力は eval.ts の `--raw-log`
- empty-probe.py は tool_choice "none" で文字が出なかったターンを、none（対照）/ auto / notools / none+hint / notools+hint の形で送り直す

## OSS 評価（scripts/oss-eval）

### eval-fastpath.ts

- 照合器は `fastpath/parse.py --serve`（app と同じ fast-path.ts のクライアント）。高速パスで実行したターンだけを偽の家（ツール v3）で judge v4 により採点する
- LLM に渡したターンは、後のターンのために期待した状態を偽の家に当てる（LLM の結果に依存させない近似）
- `kind`: matched = 高速パスで実行した / denied = 一致したが Gate が通さなかった

### probe_official_ja.py

- OSS 評価の O2 の確認に使った

## fastpath

- 実行: `<venv>/bin/python -I fastpath/parse_test.py`（venv は `fastpath/requirements.txt` から）。`parse.py --help` で使い方とプロトコルを出す
- 文法（`fastpath/majel_ja.yaml`、hassil）は、発話「全体」がどれかの文に一致したときだけ候補を出す。部分一致では出さない
- 文法の調整に使ってよいのは dev split と、OSS 評価プロンプトの対照表の発話だけ
- 反例テスト（`GeneratedCounterexamples`）は、文法が受け付ける文をすべて生成し、否定・引用・質問・仮定に変形したものが一つも一致しないことを確かめる。自然言語の意味の証明ではなく、全文一致という性質が変形で崩れないことの確認
- 数の読み方は app の `app/src/tools/duration.ts` の `parseJapaneseNumber` と同じ仕様で、両方が `fastpath/numerals_fixture.json` を読むテストを持つ。位取りの漢数字（二十五、百二十）と算用数字だけを読み、数字を並べた書き方（二〇、一二）は読まない
- `KANJI_NUMBER_BEFORE_UNIT` は単位（時間・分・秒・パーセント）の直前の漢数字だけを数字にする（「一時停止」の「一」には触れない）。読めない表記（「二〇分」「一二分」）は書き換えないので、文法の数値の範囲に当たらず unmatched になる
- slot はドメインの値への変換と検証をしない。それは app 側の TS（`app/src/services/fast-path.ts`）が行う。`--serve` は 1 件の要求が壊れていても落ちず、その行に `kind: "error"` を返す

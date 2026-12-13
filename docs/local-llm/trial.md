# ローカル LLM の試用（本番）

Phase 6 までの評価は、合成データでの採否の判定で終わった（読み取り専用モードは不採用、`read-only-mode.md` §10）。
評価のための実際の発話は、Gemini の経路が遅い（混雑時に 46 秒）ため使われず、集まらなかった。
そこで利用者の判断で、本番をローカルの経路に切り替えて実際に使い、使い心地と記録を見てから採否を決める。
これは採用の判定ではない。

## 構成

- 能力は今の本番と同じ（`ASSISTANT_MODE` は既定の `full`）: 読み取り（時刻・室内・天気）、タイマー、音声の停止・一時停止・再開。画面の操作はどの経路にもない（`capability-policy.md`）
- 経路: fast path（hassil、決まった言い回しはモデルを通さない）→ Router → LFM3 → Gate → 実行 → 実行結果からの返事。Phase 5 / 6 の評価と Shadow Mode と同じ組み合わせ
- llama-server は Pod の `llm` コンテナ（`k8s/base/app-deployment.yaml`）。評価と同じビルド（llama.cpp `1579b02`、build-nokleidi）、モデル（LFM3-1.7B QAD-Q4_0、sha256 `43a7d09a…`）、フラグ（`-c 4096 -np 1 -t 4 -tb 4 --jinja --cache-prompt -cram 512`）
  - ファイルは Pi の `/opt/majel/llm` に `scripts/host/stage-llm.sh` で置く（root 所有、読み取り専用でマウント）
  - 127.0.0.1:8081 で待ち受け、Pod の外からは届かない。コンテナは uid 65534、ルートファイルシステムは読み取り専用、特権なし
- app のイメージに fast path の Python（hassil 3.13.1、ハッシュ固定）を入れた
- 発話はどこにも送らない（`LLM_PROVIDER=local` のとき外部の LLM は呼ばない）。天気の Open-Meteo への問い合わせは今と同じ
- 永続メモリは今と同じくオフ
- Shadow Mode は試用中は止める（同じことを本番がしているため。CPU とメモリも空ける。`scripts/shadow/pi/stop.sh`）
- メモリの上限は 3 GiB（同じサーバーの Shadow での最大は約 2.1 GiB: モデルの 1 GB の mmap とプロンプトのキャッシュ）
- 起動の確認はコンテナの中から行う（kubelet の httpGet はホストの名前空間から来るので、Pod の loopback に届かない）

## 反映の順番

1. Shadow を止める
2. この PR をマージする（ArgoCD が環境変数を反映。イメージは古いままなので、fast path は起動に失敗して LLM に回る。止まりはしない）
3. すぐにイメージのタグの PR をマージする（fast path 入りのイメージになる）

## 見るもの

- 使い心地（利用者の感想。遅い、間違えた、答えられなかった、など）
- 応答時間: voice の `timing (ms from end of speech)` の行。Gemini の直近の例は返事まで 47 秒（混雑時）
- 誤操作と、やっていないことをやったと言う返事: app のログ（`[voice]`、chat の各段階）を見る
- うまくいかなかった発話は、fast path の言い回しの追加か、Router / Gate の修正の候補にする（合成の評価セットは作らない）

## 戻し方

`k8s/base/app-deployment.yaml` の app の環境変数のうち、`LLM_PROVIDER`、`LOCAL_LLM_URL`、`LLM_ROUTER`、`LLM_GATE`、`FASTPATH_CMD` の 5 つを消す（PR を revert する）。
`LLM_PROVIDER` が既定の `gemini` に戻り、ほかは無効になる。`llm` コンテナは残っていても使われない（消せばメモリが空く）。

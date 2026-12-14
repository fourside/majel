# Pi ホストと k3s の運用メモ

Raspberry Pi 5 1 台の k3s で動かすための、マニフェストやスクリプトだけでは読み取れない事実。

## Deployment（`k8s/base/app-deployment.yaml`）

- **`strategy: Recreate`**: Pi は 1 台で、マイク・スピーカー・I2C は 1 つの Pod しか使えない。ローリング更新だと新旧の Pod がマイクを取り合うので、古い Pod を止めてから新しい Pod を起こす。それでも古い Pod がまだデバイスを握っている間は `arecord` が終了するので、voice は `MIC_RETRY_SEC` 待って開き直す
- **音のデバイス**: voice コンテナは `/dev/snd` のために `privileged: true`。app コンテナの `aplay` には audio グループ（GID 29）が要るので Pod の `supplementalGroups: [29]`
- **メモリ**: app の上限 640Mi は高速パスの Python プロセスの分を含む。llm の上限 3Gi は、同じサーバーの Shadow Mode での最大が約 2.1 GiB（モデルの 1 GiB の mmap とプロンプトのキャッシュ）だったことによる
- **llm コンテナ**: 評価と Shadow Mode と同じ llama-server のビルド・モデル・フラグ（llama.cpp 1579b02、build-nokleidi、LFM3-1.7B QAD-Q4_0）。Pod の loopback（127.0.0.1:8081）だけで待ち受け、app 以外は届かない。kubelet はホストのネットワーク名前空間からプローブするので、startupProbe はコンテナの中から聞く（イメージに curl がないので bash の `/dev/tcp`）
- ローカル LLM の試用と Gemini への戻し方は [docs/local-llm/trial.md](../local-llm/trial.md)

## ホストに置くファイル（hostPath）

| パス | 中身 | なぜホストか |
|---|---|---|
| `/opt/majel/voice-models` | Kanaria と VOICEVOX のモデル（[voice/README.md](../../voice/README.md)） | VOICEVOX の利用規約はダウンローダーで対話的に同意するので、イメージに焼かない |
| `/opt/majel/llm` | llama-server、そのライブラリ、モデル | `scripts/host/stage-llm.sh` が置く（下記） |
| `/home/fourside/majel/data/sprites` | ドット絵 GIF | 著作物なのでリポジトリに入れない |

### `scripts/host/stage-llm.sh`

- 元は `~/llm-bench`（Phase 1-6 の評価の作業場所）: llama.cpp 1579b02 の build-nokleidi（`GGML_CPU_KLEIDIAI=OFF`、OpenMP）と LFM3-1.7B QAD-Q4_0。サーバーのバイナリとモデルは sha256 で固定しているので、`~/llm-bench` で作り直しても別のビルドが黙って置かれることはない
- `LIBS` は llama-server がビルドからリンクするもの（`ldd`）。コンテナにない OpenMP（`libgomp.so.1`）はホストから足す
- 新しいファイルは隣に書いてから rename で入れ替える。動いている llama-server は mmap したファイルを持ち続けるので、mmap 中のライブラリをその場で上書きすると落ちることがある。モデル（約 1 GB）は無いか違うときだけコピーする

## ALSA

- `voice/host-majel-audio.conf` を `/etc/modprobe.d/` に置き、USB スピーカー（Jieli、app もここで鳴らす）を ALSA の id `Device`、USB マイク（JMTek、ウェイクワード）を `Mic` に固定する
- マイクの雑音の床は RMS 約 200–330。voice の `MIN_SPEECH_RMS`（400）はこれより上に置いている

## k3s（`scripts/host/k3s-config.yaml`）

- Pi の `/etc/rancher/k3s/config.yaml` に置く。変えたら k3s を再起動する
- 管理者の kubeconfig は cluster-admin なので `0640`・グループ `fourside`（理由は [docs/security.md](../security.md)）
- イメージ GC: デプロイのたびに app・sensors・voice の新しいイメージを pull し、既定ではディスク使用率 85% まで GC が始まらないので古いイメージが溜まった（88 個、33 GB）。そのため high 70 / low 60
- `imageMaximumGCAge`（経過時間での削除）は kubelet の設定ファイルの項目で、フラグではない。`--image-maximum-gc-age` を `kubelet-arg` に渡すと kubelet（と k3s）が起動しなくなる

## キオスク（cage）

- cage はタッチスクリーンしかなくても画面の中央にカーソルを描く。読むのは "default" という名前の xcursor テーマで、`XCURSOR_THEME` は無視される
- `scripts/host/install-invisible-cursor.sh` が `~/.icons` に 1x1 の透明なテーマを書き、"default" をそれに向ける。Xcursor ファイルは、ファイルヘッダー 16 バイト + 目次 1 件 12 バイト + 画像チャンク（ヘッダー 36 バイト、ARGB 1 ピクセル）
- `scripts/host/majel-kiosk-cursor.conf` を `/etc/systemd/system/majel-kiosk.service.d/cursor.conf` に置き、`XCURSOR_PATH` を `~/.icons` だけにする。そうしないと `/usr/share/icons/default` から Adwaita が選ばれる
- 画面はキオスク（`localhost:30000`）専用で、LAN からは見られない（`docs/security.md`）。`ALLOWED_HOSTS` は設定していない（localhost、127.0.0.1、[::1] だけ許可）

# Pi ホストと k3s の運用メモ

Raspberry Pi 5 1 台の k3s で動かすための、マニフェストやスクリプトだけでは読み取れない事実。

## Deployment（`k8s/base/app-deployment.yaml`）

- **`strategy: Recreate`**: Pi は 1 台で、マイク・スピーカー・I2C は 1 つの Pod しか使えない。ローリング更新だと新旧の Pod がマイクを取り合うので、古い Pod を止めてから新しい Pod を起こす。それでも古い Pod がまだデバイスを握っている間は `arecord` が終了するので、voice は `MIC_RETRY_SEC` 待って開き直す
- **デバイスと権限**: どのコンテナも privileged ではなく、uid 1000（app のイメージの node と同じ）で、ルートファイルシステムは読み取り専用。デバイスは `k8s/base/device-plugin.yaml`（generic-device-plugin）が資源として渡す。`devic.es/audio`（`/dev/snd` まるごと、app と voice の 2 つ）と `devic.es/i2c`（`/dev/i2c-1`、sensors）。hostPath でデバイスを渡しても、privileged でなければ cgroup が open を拒む（`Operation not permitted`）
  - グループ: audio（GID 29）と i2c（GID 988）。988 はこの Pi の Raspberry Pi OS の値で、OS を入れ直したら `getent group i2c` で確かめる
  - デバイスの一覧は Pod を作ったときに決まり、コンテナの再起動では変わらない。USB のマイクやスピーカーが挿し直しなどで数え直されると（2026-12-10 に一度起きている）、voice の録音と app・voice の再生が失敗し続ける。`kubectl -n majel delete pod -l app=majel` で作り直す。以前は privileged とホストの `/dev/snd` そのもののマウントで、voice の再試行が自然に拾っていた
  - プラグインは ArgoCD の sync wave -1 で、Deployment より先に入る。プラグインが登録する前の Pod は `Insufficient devic.es/audio` で Pending になる
  - バックライト: `/sys/class/backlight` の中身は `/sys/devices/...` へのシンボリックリンクで、privileged でないコンテナの `/sys` は読み取り専用なので、リンク先（`.../i2c-10/10-0045/backlight`）を直接 `/sys/class/backlight` にマウントする。`brightness` はホストの udev の規則（`/etc/udev/rules.d/` の backlight の規則、`chmod 0666`。リポジトリにはない）が 0666 にしている。画面を替えてこのパスが変わると Pod が起動しない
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

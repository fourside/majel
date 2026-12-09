# sensors

RPi 上で動作するセンサー読み取り＋ウェイクワード検出コンテナ。

## 構成

| ファイル | 役割 |
|---------|------|
| `main.py` | I2C センサー読み取り (HTU21D, BMP180, BH1750) → `/tmp/majel/majel_sensors.json` に書き出し |
| `wakeword_listener.py` | マイクで "Hey Majel" を検出 → ビープ → 依頼を録音 → app の `/api/voice` に WAV で POST → 返答を再生 |
| `wake.py` | ウェイクワードのスコア計算（openwakeword 互換、numpy + onnxruntime のみ） |
| `models/hey_majel_v4.onnx` | ウェイクワードモデル（学習は `training/`）。特徴量モデル 2 つは Dockerfile で取得 |
| `host/majel-audio.conf` | Pi ホストの `/etc/modprobe.d/` に置く。USB スピーカー = `Device`、マイク = `Mic` に固定 |
| `entrypoint.sh` | センサー読み取りを起動（`WAKEWORD_ENABLED=true` のときウェイクワードも並行起動） |
| `Dockerfile` | マルチステージビルド (uv + python:3.14-slim) |

## Python バージョン: 3.14

`Dockerfile` で `python:3.14-slim` を使用している。

ウェイクワードは openwakeword パッケージを使わず、`wake.py` で同じ特徴量計算を再現している
（openwakeword は `speexdsp-ns` / `tflite-runtime` が Python 3.13 以降で入らないため）。
スコアは `openwakeword.Model` と一致する（起動直後の数フレームを除く）。

### uv.lock とローカル Python バージョンの不一致に注意

`uv lock` はローカルの Python バージョンを基準にロックファイルを生成する。Docker と異なるバージョンだとビルドが失敗することがある。

```bash
# Docker 内の Python バージョンに合わせてロックファイルを生成する
uv lock --python 3.14
```

### 脆弱性チェック

```bash
uv export --frozen --no-dev --no-hashes --no-emit-project > /tmp/req.txt
uvx pip-audit --no-deps --disable-pip -r /tmp/req.txt
```

## RPi オーディオデバイス

USB 機器のカード番号・名前は認識順で変わるため、`host/majel-audio.conf` で名前を固定している。

- スピーカー: `Device`（app の `asound.conf` の `softvol` が出力先にしている）
- マイク: `Mic`（`ALSA_CAPTURE_DEVICE`、デフォルト `plughw:CARD=Mic,DEV=0`）

`hw:` ではなく `plughw:` を使うこと（フォーマット変換を自動で行う）。

## ウェイクワードの環境変数

| 変数 | デフォルト | |
|---|---|---|
| `WAKEWORD_THRESHOLD` | `0.5` | 検出しきい値 |
| `WAKEWORD_FOLLOWUP_TURNS` | `1` | 返答後、ウェイクワードなしで続けて聞ける回数（音量だけで判定するので TV の声でも始まる） |
| `ALSA_CAPTURE_DEVICE` / `ALSA_PLAYBACK_DEVICE` | `plughw:CARD=Mic,DEV=0` / `softvol` | |

# sensors

RPi 上で動作するセンサー読み取りコンテナ（ウェイクワード・音声アシスタントは `voice/`）。

## 構成

| ファイル | 役割 |
|---------|------|
| `main.py` | I2C センサー読み取り (HTU21D, BMP180, BH1750) → `/tmp/majel/majel_sensors.json` に書き出し |
| `entrypoint.sh` | センサー読み取りを起動 |
| `Dockerfile` | マルチステージビルド (uv + python:3.14-slim) |

## Python バージョン: 3.14

`Dockerfile` で `python:3.14-slim` を使用している。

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

# Irodori-TTS 実機検証

- 実施日: 2026-12-13〜14
- 依頼: `majel-irodori-tts-evaluation-prompt.md`。途中の追加指示（2026-12-13）: plain smoke の打ち切り、Vulkan（GTX 1650）、v4.1 と量子化の比較、Pi の並行検証、worker 互換性の確認。Mecari はスコープ外
- 本番への影響: なし。VOICEVOX の設定・既定・本番 Pod は変更していない。Pi での実験はホームの `~/majel-tts-eval/` で、sudo、サービス停止、自動起動の追加はしていない
- スクリプト: `scripts/tts-eval/`。生データ: `docs/tts-evaluation/data/`。互換性: `protocol-compat.md`

## 結論

**判定: Raspberry Pi 上での Irodori 運用は見送り。声の設計は WSL＋GTX 1650 で成功し、語尾の伸びは style caption の書き方で解消した（利用者の試聴）。Pi で使わないため、声の確定は行わない。**

1. **Pi では、どのランタイム・モデル・量子化でも実用にならない**。speech.cpp（ネイティブビルド）の v5-MF Q8_0 を 4 スレッドで動かすと、短文 30 回の warm TTFA は p50 6.41 s / p95 8.33 s、RTF は約 7〜10 だった。同じ文の VOICEVOX（style 6、本番の Synthesizer）は TTFA p50 1.45 s、RTF 約 1.1〜1.3。
2. **ボトルネックは codec（DACVAE デコーダ）**で、合成時間の約 86% を占める（4.8 秒の音声で 30.2 s 中の codec）。上流の資料によると codec は F32 固定で、量子化タイプに関係しない。このため v5-MF Q4_K、v4.1-MF Q8_0 でも RTFx は 0.14〜0.16 で変わらない。スレッド数を 1→2→4 にすると TTFA は 15.0→8.3→5.6 s とほぼ線形に縮み、計算律速である。4 コアを使い切っても足りない。`GGML_LLAMAFILE=ON` で再ビルドしても codec は 8% 速くなっただけだった。
3. **irodori-cpu は Pi でも開発 PC でも高速経路を使えない**。速いカーネルは AVX-512 専用で、それ以外は scalar・実質シングルスレッドの plain 経路になる。ソース（`src/kernels/dispatch.cpp`）で確認した。開発 PC の i7-10750H（AVX2 のみ）では RF 1 文が 17.5 分で終わらず（timeout として記録）、MF の「はい。」に 21 s かかった。ARM64 用のカーネルはない（"no kernels for this ISA yet"）。
4. **GTX 1650（speech.cpp Windows 版 Vulkan）なら速い**。v5-MF Q8_0 は短文 TTFA p50 0.42 s、全 13 文の RTF p50 0.52。RF 40 ステップは RTF 約 2.3 で、声の設計には十分。WSL 内の Linux 版 Vulkan からは GPU が見えない（dzn ICD がない）ため、Windows の `speech.exe` を WSL interop から呼んだ。
5. **量子化（Q4_K）は利点がなく、品質は下がる**。GPU でも Q4_K は Q8_0 より遅かった（MF 0.42→0.67 s、RF 2.8→4.1 s）。ASR では v5-MF Q4_K の T13（長文）の終盤が崩れ、T05 で「四十五分」が「十五分」になった。Pi でも codec 律速のため速くならない。
6. **worker プロトコルは共通部分だけで両ランタイムを交換できる**。同じクライアント（`worker_client.py`）が speech.cpp と irodori-cpu の両方で動き、speech.cpp で作った voice file を irodori-cpu も読めた。違いは `cancel`（irodori-cpu は無視）、`progress`、`ready` のフィールドなど（`protocol-compat.md`）。

Phase 4（MAJEL への統合 PoC）は、条件「Phase 1〜3 で動作する運用候補が確認できた場合のみ」を満たさないため実施していない。

## 環境

| | 開発 PC（WSL2） | Raspberry Pi |
|---|---|---|
| CPU | Intel i7-10750H、6C/12T、x86_64、AVX2（**AVX-512 なし**） | Cortex-A76 ×4、aarch64、asimd/dotprod/fphp（i8mm・SVE なし） |
| 型番 | — | Raspberry Pi 5 Model B Rev 1.1（`/proc/device-tree/model`） |
| OS / glibc | Ubuntu、glibc 2.43 | Debian 13 trixie、glibc 2.41 |
| RAM | 31 GiB（swap 8 GiB） | 7.9 GiB（swap 2 GiB）。計測時の空きは約 2.4〜4 GiB（本番 Pod の app/llm/sensors/voice が常駐、llm は約 1.4 GiB） |
| GPU | GTX 1650 4 GB（Windows ドライバ 531.61。Windows の Vulkan で見える） | なし（CPU のみで計測） |
| 温度 | — | 計測中 47〜66 °C、`throttled=0x0` |

## 一次資料と版

| もの | 版・ハッシュ |
|---|---|
| irodori-cpu | v0.1.3（release tarball の SHA256SUMS で検証、commit `0a6682b`）、Apache-2.0 |
| speech.cpp | v0.18.0。linux-x64-cpu / linux-x64-vulkan / windows-x64-vulkan の zip を SHA256SUMS で検証。Pi ではタグ v0.18.0（`88790e3`）をソースからビルド（`-mcpu=cortex-a76+dotprod`、`GGML_NATIVE=ON`、`GGML_OPENMP=ON`。追加実験で `GGML_LLAMAFILE=ON`）、MIT |
| モデル | `sakasegawa/Irodori-TTS-{v5-Small,v5-Small-MF,v4.1-Small,v4.1-Small-MF}-GGUF`。取得時に SHA-256 を検証。ファイルの SHA-256 はキャッシュのディレクトリ名と同じ（例: v5-MF Q8_0 `4f490910…`、v5 Q8_0 `b7e32a22…`、v4.1-MF Q8_0 `2d161b0b…`）。元モデルと codec は MIT |
| 倫理条件 | モデルカード: 本人の同意のない声の模倣と、人を欺く音声の生成を禁止。今回の声は voice caption だけから作り、実在の人物の録音は使っていない。speech.cpp は透かし（watermark）を実装していない |

インストールスクリプト（`curl | sh`）は使っていない。release の tarball/zip を直接取得し、ハッシュを確認して展開した。

## Phase 1: 声の設計（WSL）

- ランタイムの変遷: irodori-cpu（plain 経路、17.5 分で打ち切り）→ speech.cpp CPU（RF 7.6 秒の音声に 172 s、RTFx 0.044）→ **speech.cpp Windows Vulkan GTX 1650**（同じ文が 28.5 s）。
- V1〜V3 × seed 42/7 × 試聴文 A1/A2 の 12 本を v5-Small Q8_0（40 ステップ）で生成した。caption と style caption は依頼書のもの（`fixtures.json`）。音量は −16〜−18 dBFS RMS に揃っていたため加工していない。
- **利用者の試聴（2026-12-13）: 「おはようございまーす」「承知しましたー」と語尾が伸びる**。仮説は 3 つ: (a) style caption の否定形（「語尾の引き伸ばし…を避ける」）が逆効果、(b) 予測される長さが長すぎる、(c) タグのない文は平板に読まれる。これを切り分ける 7 通り（`g0`〜`g6`）を V1-seed42 で生成した。短い肯定形の style caption（S2）にすると音声長が 7.6→7.0 s、`duration_scale 0.85` ではさらに 5.96 s に縮んだ。
- **利用者の試聴（2026-12-14）: 語尾が伸びたままなのは g0 と g6 だけで、g1〜g5 はすべて改善した**。g0 と g6 に共通するのは依頼書の style caption（S1）で、g6 は長さを 0.85 倍に縮めても伸びた。原因は (a) の S1 の書き方で、(b) の長さではない。否定形の指示（「語尾の引き伸ばし…を避ける」）は、その語を条件に入れることで逆に誘発したと考えられる。`fixtures.json` の `style_caption` は S2 に替えた（S1 は `style_caption_rejected_s1` として残した）。
- 教訓: Irodori の style caption は、避けたいことではなく、望む話し方を肯定形で書く。

| パターン | 内容 | A2 の長さ |
|---|---|---|
| g0 | 依頼書の style caption | 7.60 s |
| g1 | style caption なし | 7.32 s |
| g2 | S2 =「落ち着いた知的なシステム音声。語尾は短く簡潔に言い切る。平坦で安定したテンポ、はっきりした発音。」 | 7.00 s |
| g3 | S2 ＋ duration_scale 0.85 | 5.96 s |
| g4 | S2 ＋ 先頭タグ `[calm, crisp, matter-of-fact announcement]` | 7.00 s |
| g5 | g4 ＋ duration_scale 0.9 | 6.28 s |
| g6 | 依頼書の style caption ＋ duration_scale 0.85 | 6.48 s |

## Phase 2: 声の固定と MF

- 暫定の参照: `V1-s42-A1.wav`（12.36 s、単一話者）。`speech voice irodori-tts-v5-mf` で `majel-v1.voice.gguf` を作った（40 KB、SHA-256 `af1face9…`。参照 WAV は `05046adc…`）。v5-MF、v4.1-MF、v4.1-RF、v5-RF のすべてが同じ voice file を受け付けた（codec が共通）。
- この参照で T01〜T13 を 8 構成（v5 / v4.1 × RF / MF × Q8_0 / Q4_K）に読ませた。v5 には S1 の style caption を付けた。v4.1 の `instructions` は声と話し方の両方を指定するため、参照の声を保つ目的で付けていない。
- **話者の一貫性、抑揚、MF と RF の違いは未試聴**。

## Phase 3: 性能

### Raspberry Pi（speech.cpp ネイティブ、CPU）

| 構成 | n | TTFA p50 | TTFA p95 | RTF p50 | cold（起動→ready） | PSS ピーク |
|---|---|---|---|---|---|---|
| **VOICEVOX style 6**（本番の Synthesizer、4 スレッド、T01〜T03） | 9 | **1.45 s** | 1.96 s | 1.28 | 1.9 s | 287 MB |
| VOICEVOX 全 13 文 | 39 | 2.34 s | 6.81 s | 1.11 | | 393 MB |
| v5-MF Q8_0、4 スレッド、T01〜T03 ×10 | 30 | **6.41 s** | 8.33 s | 8.81 | 42.8 s | 1837 MB |
| 同、T01（はい。） | 10 | 4.97 s | 5.24 s | 9.72 | | |
| 同、T02（承知しました。） | 10 | 6.41 s | 6.72 s | 7.56 | | |
| 同、T03（予定を確認しました。） | 10 | 7.96 s | 8.37 s | 8.81 | | |
| v5-MF Q8_0、2 スレッド（T02） | 2 | 8.27 s | | 9.94 | 68.2 s | 1836 MB |
| v5-MF Q8_0、1 スレッド（T02） | 2 | 15.00 s | | 17.44 | 118.1 s | 1837 MB |

ステージ別（`irodori-tts-timing`、2 回の中央値。T04 =「おはようございます。現在時刻は…」4.8 s）:

| モデル | 合計 | サンプリング（DiT） | codec | RTFx |
|---|---|---|---|---|
| v5-MF Q8_0 | 34.9 s | 4.49 s | **30.2 s** | 0.14 |
| v5-MF Q4_K | 34.6 s | 3.91 s | **30.5 s** | 0.14 |
| v4.1-MF Q8_0（5.48 s） | 33.3 s | 4.64 s | **28.5 s** | 0.16 |
| v5-MF Q8_0、`GGML_LLAMAFILE=ON` | 31.7 s | 3.74 s | **27.7 s** | 0.15 |

- warm の短文 1 件が使う CPU 時間は 25〜60 CPU 秒（4 コアを数秒〜十数秒使い切る）。計測中は、本番 Pod（STT・ウェイクワード・llm コンテナ）がアイドル状態で常駐していた。STT/LLM を意図的に動かした同時負荷試験は、TTS 単独で目安（warm TTFA ≲ 2 s）を満たさないため行っていない。
- 共存の見通し: 常駐 RSS が約 1.8 GB で、計測中の空きメモリは約 2.4 GB まで下がった。合成中は 4 コアが飽和するため、ウェイクワード・STT・ローカル LLM と同時には実用にならない。
- VOICEVOX の計測（1 回目）はモデル転送の rsync と重なっていた（主にネットワーク I/O）。README の RTF ~0.9 より遅い 1.1〜1.3 は、この影響と本番 Pod の常駐を含む値。

### 開発 PC

| 構成（T01〜T13、voice majel-v1、seed 1） | TTFA p50（短文 T01〜T03） | TTFA p50（全文） | RTF p50 |
|---|---|---|---|
| v5-MF Q8_0、GTX 1650 Vulkan | 0.42 s | 0.70 s | 0.52 |
| v5-MF Q4_K、GTX 1650 Vulkan | 0.67 s | 1.00 s | 0.59 |
| v4.1-MF Q8_0、GTX 1650 Vulkan | 0.37 s | 0.94 s | 0.46 |
| v4.1-MF Q4_K、GTX 1650 Vulkan | 0.55 s | 1.20 s | 0.55 |
| v5-RF Q8_0（40 ステップ）、Vulkan | 2.83 s | 8.04 s | 2.34 |
| v5-RF Q4_K、Vulkan | 4.05 s | 11.09 s | 2.94 |
| v4.1-RF Q8_0（40 ステップ）、Vulkan | 2.69 s | 12.65 s | 2.16 |
| v4.1-RF Q4_K、Vulkan | 4.32 s | 16.63 s | 3.13 |
| v5-RF Q8_0、speech.cpp CPU（AVX2、7.6 s の音声 1 本） | — | 33.3 s | 22.6 |
| v5-MF Q8_0、irodori-cpu plain（「はい。」1 本） | 21.0 s | — | 29.2 |

- Windows の exe を interop 経由で動かしたため、GPU 構成のメモリは計測していない。上流の値（RTX 2080）では VRAM 1.9 GB。
- v5 の TTFA は最初の 1 文の合成完了まで（v5 は段落の第 1 文を先に合成する）。v4.1 は要求全体の合成完了まで。どちらもモデルのストリーミングではない。

## 読みの確認（ASR、Kanaria）

MAJEL の STT（`voice/stt.py`）で 9 構成 × 13 文を書き起こした（`data/asr-all.jsonl`）。Kanaria は漢字で出力するため同形異音語の読みは判別できない。アクセントや声質も判断できない。数字や英語は表記揺れで CER が大きく出るので、CER の数値ではなく書き起こし文を並べて見た。

| 文 | 観察 | 試聴で確認すること |
|---|---|---|
| T07「生物は冷蔵庫に」 | v4.1 は 4 構成とも「生物」。**v5 は 4 構成とも崩れる**（ネームツ / 名物 / 冷物 / そは） | v5 が「なまもの」を言い損ねているか |
| T10「Raspberry Pi」 | v4.1 は「ラズベリーパイ」。v5 は「ラズペイリパイ」「ラズケーパイ」 | v5 の英語の読み |
| T05「15時45分」 | v5-MF Q4_K で「十五時十五分」。v5-MF Q8_0 は文末の「です」が欠落 | 数字・文末の欠落 |
| T13（長文） | v5-MF Q4_K で終盤が崩れる（「必要であら調査を呼びます」） | Q4_K の劣化 |
| T06「23.5度」 | 全 9 構成（VOICEVOX を含む）で「二百三十五度」 | ASR 側の正規化と思われる |
| T11「再試行」 | 「再思考」「再志向」が多い（VOICEVOX も同様） | ASR の同音異義と思われる |

Mecari はスコープ外。T07 と T10 で v5 の誤読が疑われるが、Mecari の要否は試聴で確認した後の別実験とする。

## 試聴用ファイル

Windows で再生できるよう `C:\Users\Public\majel-tts-eval\listen\` に置いた（WSL では `/mnt/c/Users/Public/majel-tts-eval/listen/`）。原本と結果の JSONL は `~/majel-tts-eval/out/`（Git 管理外）にある。各 `results.jsonl` が manifest を兼ね、要求内容（caption、seed、パラメータ）、計測値、WAV のパスを 1 行ずつ記録している。

| フォルダ | 中身 |
|---|---|
| `01-rf-candidates-v5/` | V1〜V3 × seed 42/7 × A1/A2（v5-RF Q8_0） |
| `02-ending-grid/` | 語尾の伸び対策 g0〜g6 × A1/A2 |
| `03-corpus/<構成>/T01〜T13.wav` | VOICEVOX style 6、v5/v4.1 × RF/MF × Q8_0/Q4_K（声 majel-v1） |

主観評価（明瞭さ、自然さ、知的・落ち着いた印象、非アニメ的な声質、聞き疲れのなさ、MAJEL らしさ）は**すべて未評価**。

## 再実行

```sh
# 開発 PC（GTX 1650）: 候補の生成
python3 scripts/tts-eval/make_requests.py candidates --seeds 42 7 > req.jsonl
python3 scripts/tts-eval/worker_client.py --label L --out OUT --requests req.jsonl --cwd SPEECH_DIR -- \
  SPEECH_DIR/speech.exe worker ../models/Irodori-TTS-1.3B-v5-Q8_0.gguf --device Vulkan1
# voice file
speech voice irodori-tts-v5-mf ref.wav majel-v1.voice.gguf
# Pi: warm 計測（speech.cpp v0.18.0 をソースからビルド、cmake は venv の pip で用意）
python3 scripts/make_requests.py warm --voice majel --seed 1 --ids T01 T02 T03 --repeat 10 > warm.jsonl
python3 scripts/worker_client.py --label pi --out out/warm --requests warm.jsonl -- \
  speech worker Irodori-TTS-1.3B-MF-v5-Q8_0.gguf --device cpu --threads 4 --add-voice majel=majel-v1.voice.gguf
# VOICEVOX 基準（本番の voice コンテナ内で別プロセスとして実行。listener には触れない）
kubectl -n majel exec -i POD -c voice -- /app/.venv/bin/python - --repeat 3 --fixtures-json "$(jq -c .texts scripts/tts-eval/fixtures.json)" < scripts/tts-eval/voicevox_bench.py
# 集計、ASR
python3 scripts/tts-eval/summarize.py docs/tts-evaluation/data/pi-warm30.jsonl
cd voice && uv run python ../scripts/tts-eval/asr_check.py KANARIA_DIR OUT_DIR...
```

## 依頼書の問いへの回答

1. **MAJEL らしい声の候補は生成できたか**: 生成できた。v5-RF の caption 3 種 × seed 2 種 × 2 文の 12 本（`listen/01-rf-candidates-v5/`）。利用者の試聴で語尾の伸びが指摘された。比較 7 種（`listen/02-ending-grid/`）の試聴で、原因は依頼書の style caption（S1）の否定形とわかり、肯定形の S2 か caption なしで解消した。
2. **MF でも個性と品質を保てるか**: 動作は確認した。暫定の V1 参照で 13 文を生成済み。ASR の範囲では v5-MF Q8_0 は RF とほぼ同等（T05 の文末欠落のみ）で、Q4_K は劣化する。試聴（2026-12-14）では v5 と v4.1 に明確な好みの差はなかった。MF と RF の声の一致は個別に評価していない。
3. **Pi でどのランタイムが動くか**: speech.cpp（ソースビルド）は動くが、v5-MF Q8_0 の warm 短文 TTFA は p50 6.4 s / p95 8.3 s で、VOICEVOX（1.45 s）の約 4.4 倍。RTF は約 9 対 1.2、RSS は 1.84 GB 対 0.29〜0.39 GB、合成中は 4 コアが飽和する。irodori-cpu には ARM64 用のカーネルがない（plain 経路）。
4. **STT/LLM と共存できるか**: 現状は不可。採用するには codec の CPU 計算を約 6〜7 倍速くする必要がある（例: ARM NEON 向けの F16/int8 codec カーネル。irodori-cpu の AVX-512 カーネルの移植に相当）。または、常時稼働する GPU マシンへのオフロードが要る。どちらも今回のスコープ外の大きな作業。
5. **Mecari を使うべき問題は観測されたか**: ASR で、v5 の T07（なまもの）と T10（Raspberry Pi）に誤読の疑いがある。v4.1 では見られない。試聴で確認するまでは判断しない（スコープ外）。
6. **採用・保留・見送り**: Pi での運用は**見送り**。運用先がないため、声（参照 WAV と voice file）の確定は行わない。将来作るときは S2 の style caption で RF の候補を作り直し、そこから参照を選ぶ。v5 と v4.1 に好みの差がないため、モデルは速さと ASR の結果で選んでよい（v4.1-MF は GPU で最も速く、T07・T10 の読みもきれいだった）。運用を再検討するのは、上流（speech.cpp / irodori-cpu）に ARM 向けの codec 最適化が入ったときに、`irodori-tts-timing` で codec の時間を測り直してから。

# hey_majel wake-word training

Trains the "Hey Majel" ([heɪ ˈmeɪdʒɛl]) openWakeWord model on a local NVIDIA GPU (developed on a GTX 1650 4 GB under WSL2).
The deployed artifact is `sensors/models/hey_majel_v4.onnx` (used by `sensors/wakeword_listener.py`).

## Results (held-out real takes recorded with the Pi's USB mic, threshold 0.5)

| model | real recall (21 takes) | Japanese podcast via Pi mic (30 min) | oww validation set (11.3 h) |
|---|---|---|---|
| v2 (old Docker pipeline) | 0% | — | 0 FP/h |
| v3 | 62% | 0 FP/h | 0 FP/h |
| **v4** | **81%** (near 96%, TV on 91%, far + quiet 27%) | **0 FP/h** | **0 FP/h** |

### Why v2 failed (verified, not guessed)
- AudioSet/FMA downloads failed silently and the trainer fell back to **white noise** (200 + 100 clips = its fallback counts).
- `mit_rirs` was empty (`rir_paths: []`): no room reverberation.
- Positives were TTS only, and evaluation was a single real utterance.

### What v3/v4 changed
- Real background audio (AudioSet balanced-train, 8000 clips / 22 h) and 270 MIT room impulse responses.
- Real takes from the Pi mic mixed into positives (43 takes × 300, each copy gets a different random augmentation).
- Japanese TV speech (ReazonSpeech test split, 8.2 h) and recorded confusable phrases as negatives.
- **v4:** real takes with a > 100 ms pause between "Hey" and "Majel" were detected 10% of the time by v3 (72% without a pause), and Piper says the phrase joined. v4 adds 40k TTS positives spelled `hey, …` / `hey... …`, which produce 0.1–0.6 s pauses.

Real recordings stay local (`$MAJEL_TRAINING/rec`, gitignored as `*.wav`): they contain household audio.

## Reproduce

```bash
training/setup.sh                                   # venv + patches + ~20 GB of data into ~/majel-training (idempotent)
export MAJEL_TRAINING=~/majel-training S=$PWD/training/scripts
cd $MAJEL_TRAINING && . .venv/bin/activate

# real recordings (on the Pi: training/pi/rec.sh NAME SECONDS), then copy into rec/
python $S/segment.py rec/pos_a.wav rec/seg/pos_a pos_a      # one clip per utterance (energy vs noise floor)
python $S/split_real.py rec/seg rec/real                   # every 3rd take -> eval (never trained on)

# v3: TTS clips, inject real/Japanese clips, augment + features, train
cd trainer
for st in resolve-config generate; do python train_wakeword.py --config configs/hey_majel_v3.yaml --step $st; done
python $S/inject_real.py output/hey_majel_v3
python train_wakeword.py --config configs/hey_majel_v3.yaml --step augment
python train_wakeword.py --config configs/hey_majel_v3.yaml --step train

# v4: v3 features + paused positives (+ real takes again), retrain
python $S/gen_pause.py output/extra/pause_train 20000 pt && python $S/gen_pause.py output/extra/pause_test 1000 pv
python $S/feat_extra.py output/extra/extra_pos_train.npy output/extra/pause_train $MAJEL_TRAINING/rec/real/train:150
python $S/feat_extra.py output/extra/extra_pos_test.npy output/extra/pause_test
#   output/hey_majel_v4/: symlink v3's clip dirs + negative_features_*.npy, and write
#   positive_features_{train,test}.npy = concat(v3's, extra_pos_{train,test}.npy)
python train_wakeword.py --config configs/hey_majel_v4.yaml --step train

# evaluate on real audio
python $S/evaluate.py output/hey_majel_v4.onnx --pos $MAJEL_TRAINING/rec/real/eval \
  --neg $MAJEL_TRAINING/rec/neg_tv.wav --fp-features data/validation_set_features.npy
```

The `train` step ends with `ModuleNotFoundError: onnx_tf` (TFLite export); the `.onnx` is already written by then and is all we use.

Time on a GTX 1650: TTS generation ~1.5 h, augmentation + features ~2.5 h, training ~25 min.

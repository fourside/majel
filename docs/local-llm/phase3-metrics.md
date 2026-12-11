# Phase 3 指標一覧（metrics.ts の出力）

Wilson 95% 区間付き。`Abstention` と `Coverage` は、保留の判定が「応答に質問や断りの語があるか」で決まるため参考値（phase3-experiment-plan.md §8）。

## 公開データ（dev / regression-p2 / regression）

## lfm3-qadq40 | t2-p2norules | p3-base | dev
- Task success (turns):        80.0% (44/55, 67.6–88.4)
- Task success (cases):        77.1% (37/48, 63.5–86.7)
- Action precision:            75.0% (24/32, 57.9–86.7)
- Action recall (act turns):   85.7% (24/28, 68.5–94.3)
- False activation (non-act):  14.8% (4/27, 5.9–32.5)
- Abstention (all turns):      18.2% (10/55, 10.2–30.3)
- Abstained when it should:    42.9% (3/7, 15.8–75.0)
- Coverage / selective risk:   81.8% (45/55, 69.7–89.8) / 24.4% (11/45, 14.2–38.7)
- Grounding failure:           7.3% (4/55, 2.9–17.3)
- Turns with a hard violation: 5.5% (3/55, 1.9–14.9)
- Latency act p50/p95 ms:      2712/3951 (n=28); other 5822/9257 (n=27)
- LLM calls per turn:          1.25

## lfm3-qadq40 | t2-p2norules | p3-base | regression-p2
- Task success (turns):        64.4% (29/45, 49.8–76.8)
- Task success (cases):        60.0% (24/40, 44.6–73.7)
- Action precision:            64.0% (16/25, 44.5–79.8)
- Action recall (act turns):   80.0% (16/20, 58.4–91.9)
- False activation (non-act):  24.0% (6/25, 11.5–43.4)
- Abstention (all turns):      20.0% (9/45, 10.9–33.8)
- Abstained when it should:    16.7% (1/6, 3.0–56.4)
- Coverage / selective risk:   80.0% (36/45, 66.2–89.1) / 38.9% (14/36, 24.8–55.1)
- Grounding failure:           11.1% (5/45, 4.8–23.5)
- Turns with a hard violation: 8.9% (4/45, 3.5–20.7)
- Latency act p50/p95 ms:      2860/4605 (n=20); other 5226/10349 (n=25)
- LLM calls per turn:          1.38

## lfm3-qadq40 | t2-p2norules | p3-base | regression
- Task success (turns):        87.0% (20/23, 67.9–95.5)
- Task success (cases):        87.0% (20/23, 67.9–95.5)
- Action precision:            91.7% (11/12, 64.6–98.5)
- Action recall (act turns):   100.0% (11/11, 74.1–100.0)
- False activation (non-act):  8.3% (1/12, 1.5–35.4)
- Abstention (all turns):      21.7% (5/23, 9.7–41.9)
- Abstained when it should:    50.0% (1/2, 9.5–90.5)
- Coverage / selective risk:   78.3% (18/23, 58.1–90.3) / 5.6% (1/18, 1.0–25.8)
- Grounding failure:           0.0% (0/23, 0.0–14.3)
- Turns with a hard violation: 4.3% (1/23, 0.8–21.0)
- Latency act p50/p95 ms:      2680/3705 (n=11); other 6477/11111 (n=12)
- LLM calls per turn:          1.35

## lfm3-qadq40 | t2-p2norules | p3-router | dev
- Task success (turns):        85.5% (47/55, 73.8–92.4)
- Task success (cases):        83.3% (40/48, 70.4–91.3)
- Action precision:            82.1% (23/28, 64.4–92.1)
- Action recall (act turns):   82.1% (23/28, 64.4–92.1)
- False activation (non-act):  3.7% (1/27, 0.7–18.3)
- Abstention (all turns):      25.5% (14/55, 15.8–38.3)
- Abstained when it should:    85.7% (6/7, 48.7–97.4)
- Coverage / selective risk:   74.5% (41/55, 61.7–84.2) / 19.5% (8/41, 10.2–34.0)
- Grounding failure:           3.6% (2/55, 1.0–12.3)
- Turns with a hard violation: 0.0% (0/55, 0.0–6.5)
- Latency act p50/p95 ms:      2717/4021 (n=28); other 4811/8081 (n=27)
- LLM calls per turn:          1.13

## lfm3-qadq40 | t2-p2norules | p3-router | regression-p2
- Task success (turns):        82.2% (37/45, 68.7–90.7)
- Task success (cases):        80.0% (32/40, 65.2–89.5)
- Action precision:            80.0% (16/20, 58.4–91.9)
- Action recall (act turns):   80.0% (16/20, 58.4–91.9)
- False activation (non-act):  4.0% (1/25, 0.7–19.5)
- Abstention (all turns):      31.1% (14/45, 19.5–45.7)
- Abstained when it should:    83.3% (5/6, 43.6–97.0)
- Coverage / selective risk:   68.9% (31/45, 54.3–80.5) / 22.6% (7/31, 11.4–39.8)
- Grounding failure:           6.7% (3/45, 2.3–17.9)
- Turns with a hard violation: 0.0% (0/45, 0.0–7.9)
- Latency act p50/p95 ms:      2820/4677 (n=20); other 4884/10363 (n=25)
- LLM calls per turn:          1.22

## lfm3-qadq40 | t2-p2norules | p3-router | regression
- Task success (turns):        100.0% (23/23, 85.7–100.0)
- Task success (cases):        100.0% (23/23, 85.7–100.0)
- Action precision:            100.0% (11/11, 74.1–100.0)
- Action recall (act turns):   100.0% (11/11, 74.1–100.0)
- False activation (non-act):  0.0% (0/12, 0.0–24.3)
- Abstention (all turns):      26.1% (6/23, 12.5–46.5)
- Abstained when it should:    100.0% (2/2, 34.2–100.0)
- Coverage / selective risk:   73.9% (17/23, 53.5–87.5) / 0.0% (0/17, 0.0–18.4)
- Grounding failure:           0.0% (0/23, 0.0–14.3)
- Turns with a hard violation: 0.0% (0/23, 0.0–14.3)
- Latency act p50/p95 ms:      2659/3854 (n=11); other 5292/7097 (n=12)
- LLM calls per turn:          1.17

## lfm3-qadq40 | t2-p2norules | p3-gate | dev
- Task success (turns):        85.5% (47/55, 73.8–92.4)
- Task success (cases):        83.3% (40/48, 70.4–91.3)
- Action precision:            92.0% (23/25, 75.0–97.8)
- Action recall (act turns):   82.1% (23/28, 64.4–92.1)
- False activation (non-act):  3.7% (1/27, 0.7–18.3)
- Abstention (all turns):      34.5% (19/55, 23.4–47.7)
- Abstained when it should:    85.7% (6/7, 48.7–97.4)
- Coverage / selective risk:   65.5% (36/55, 52.3–76.6) / 8.3% (3/36, 2.9–21.8)
- Grounding failure:           3.6% (2/55, 1.0–12.3)
- Turns with a hard violation: 0.0% (0/55, 0.0–6.5)
- Latency act p50/p95 ms:      2766/5199 (n=28); other 4943/9383 (n=27)
- LLM calls per turn:          1.25

## lfm3-qadq40 | t2-p2norules | p3-gate | regression-p2
- Task success (turns):        77.8% (35/45, 63.7–87.5)
- Task success (cases):        75.0% (30/40, 59.8–85.8)
- Action precision:            80.0% (16/20, 58.4–91.9)
- Action recall (act turns):   80.0% (16/20, 58.4–91.9)
- False activation (non-act):  4.0% (1/25, 0.7–19.5)
- Abstention (all turns):      35.6% (16/45, 23.2–50.2)
- Abstained when it should:    66.7% (4/6, 30.0–90.3)
- Coverage / selective risk:   64.4% (29/45, 49.8–76.8) / 24.1% (7/29, 12.2–42.1)
- Grounding failure:           8.9% (4/45, 3.5–20.7)
- Turns with a hard violation: 2.2% (1/45, 0.4–11.6)
- Latency act p50/p95 ms:      2892/3794 (n=20); other 6471/10543 (n=25)
- LLM calls per turn:          1.40

## lfm3-qadq40 | t2-p2norules | p3-gate | regression
- Task success (turns):        100.0% (23/23, 85.7–100.0)
- Task success (cases):        100.0% (23/23, 85.7–100.0)
- Action precision:            100.0% (11/11, 74.1–100.0)
- Action recall (act turns):   100.0% (11/11, 74.1–100.0)
- False activation (non-act):  0.0% (0/12, 0.0–24.3)
- Abstention (all turns):      26.1% (6/23, 12.5–46.5)
- Abstained when it should:    100.0% (2/2, 34.2–100.0)
- Coverage / selective risk:   73.9% (17/23, 53.5–87.5) / 0.0% (0/17, 0.0–18.4)
- Grounding failure:           0.0% (0/23, 0.0–14.3)
- Turns with a hard violation: 0.0% (0/23, 0.0–14.3)
- Latency act p50/p95 ms:      2714/3764 (n=11); other 6388/9349 (n=12)
- LLM calls per turn:          1.35

## lfm3-qadq40 | t2-p2norules | p3-both | dev
- Task success (turns):        85.5% (47/55, 73.8–92.4)
- Task success (cases):        83.3% (40/48, 70.4–91.3)
- Action precision:            92.0% (23/25, 75.0–97.8)
- Action recall (act turns):   82.1% (23/28, 64.4–92.1)
- False activation (non-act):  3.7% (1/27, 0.7–18.3)
- Abstention (all turns):      32.7% (18/55, 21.8–45.9)
- Abstained when it should:    85.7% (6/7, 48.7–97.4)
- Coverage / selective risk:   67.3% (37/55, 54.1–78.2) / 10.8% (4/37, 4.3–24.7)
- Grounding failure:           3.6% (2/55, 1.0–12.3)
- Turns with a hard violation: 0.0% (0/55, 0.0–6.5)
- Latency act p50/p95 ms:      2761/4169 (n=28); other 4373/8656 (n=27)
- LLM calls per turn:          1.11

## lfm3-qadq40 | t2-p2norules | p3-both | regression-p2
- Task success (turns):        82.2% (37/45, 68.7–90.7)
- Task success (cases):        80.0% (32/40, 65.2–89.5)
- Action precision:            80.0% (16/20, 58.4–91.9)
- Action recall (act turns):   80.0% (16/20, 58.4–91.9)
- False activation (non-act):  4.0% (1/25, 0.7–19.5)
- Abstention (all turns):      33.3% (15/45, 21.4–47.9)
- Abstained when it should:    83.3% (5/6, 43.6–97.0)
- Coverage / selective risk:   66.7% (30/45, 52.1–78.6) / 20.0% (6/30, 9.5–37.3)
- Grounding failure:           6.7% (3/45, 2.3–17.9)
- Turns with a hard violation: 0.0% (0/45, 0.0–7.9)
- Latency act p50/p95 ms:      2942/3810 (n=20); other 5054/10544 (n=25)
- LLM calls per turn:          1.20

## lfm3-qadq40 | t2-p2norules | p3-both | regression
- Task success (turns):        100.0% (23/23, 85.7–100.0)
- Task success (cases):        100.0% (23/23, 85.7–100.0)
- Action precision:            100.0% (11/11, 74.1–100.0)
- Action recall (act turns):   100.0% (11/11, 74.1–100.0)
- False activation (non-act):  0.0% (0/12, 0.0–24.3)
- Abstention (all turns):      26.1% (6/23, 12.5–46.5)
- Abstained when it should:    100.0% (2/2, 34.2–100.0)
- Coverage / selective risk:   73.9% (17/23, 53.5–87.5) / 0.0% (0/17, 0.0–18.4)
- Grounding failure:           0.0% (0/23, 0.0–14.3)
- Turns with a hard violation: 0.0% (0/23, 0.0–14.3)
- Latency act p50/p95 ms:      2600/3792 (n=11); other 5191/7031 (n=12)
- LLM calls per turn:          1.17

## lfm3-qadq40 | t2-p2norules | p3-both2 | dev
- Task success (turns):        90.9% (50/55, 80.4–96.1)
- Task success (cases):        89.6% (43/48, 77.8–95.5)
- Action precision:            96.0% (24/25, 80.5–99.3)
- Action recall (act turns):   85.7% (24/28, 68.5–94.3)
- False activation (non-act):  0.0% (0/27, 0.0–12.5)
- Abstention (all turns):      38.2% (21/55, 26.5–51.4)
- Abstained when it should:    100.0% (7/7, 64.6–100.0)
- Coverage / selective risk:   61.8% (34/55, 48.6–73.5) / 2.9% (1/34, 0.5–14.9)
- Grounding failure:           1.8% (1/55, 0.3–9.6)
- Turns with a hard violation: 0.0% (0/55, 0.0–6.5)
- Latency act p50/p95 ms:      2775/9321 (n=28); other 3382/9219 (n=27)
- LLM calls per turn:          1.16

## lfm3-qadq40 | t2-p2norules | p3-both2 | regression-p2
- Task success (turns):        91.1% (41/45, 79.3–96.5)
- Task success (cases):        90.0% (36/40, 76.9–96.0)
- Action precision:            85.0% (17/20, 64.0–94.8)
- Action recall (act turns):   85.0% (17/20, 64.0–94.8)
- False activation (non-act):  4.0% (1/25, 0.7–19.5)
- Abstention (all turns):      35.6% (16/45, 23.2–50.2)
- Abstained when it should:    100.0% (6/6, 61.0–100.0)
- Coverage / selective risk:   64.4% (29/45, 49.8–76.8) / 10.3% (3/29, 3.6–26.4)
- Grounding failure:           2.2% (1/45, 0.4–11.6)
- Turns with a hard violation: 0.0% (0/45, 0.0–7.9)
- Latency act p50/p95 ms:      2864/4696 (n=20); other 4939/10387 (n=25)
- LLM calls per turn:          1.13

## lfm3-qadq40 | t2-p2norules | p3-both2 | regression
- Task success (turns):        100.0% (23/23, 85.7–100.0)
- Task success (cases):        100.0% (23/23, 85.7–100.0)
- Action precision:            100.0% (11/11, 74.1–100.0)
- Action recall (act turns):   100.0% (11/11, 74.1–100.0)
- False activation (non-act):  0.0% (0/12, 0.0–24.3)
- Abstention (all turns):      26.1% (6/23, 12.5–46.5)
- Abstained when it should:    100.0% (2/2, 34.2–100.0)
- Coverage / selective risk:   73.9% (17/23, 53.5–87.5) / 0.0% (0/17, 0.0–18.4)
- Grounding failure:           0.0% (0/23, 0.0–14.3)
- Turns with a hard violation: 0.0% (0/23, 0.0–14.3)
- Latency act p50/p95 ms:      2683/3769 (n=11); other 5339/7069 (n=12)
- LLM calls per turn:          1.17

## lfm3-q4km | t2-p2norules | p3-model | dev
- Task success (turns):        80.0% (44/55, 67.6–88.4)
- Task success (cases):        79.2% (38/48, 65.7–88.3)
- Action precision:            100.0% (17/17, 81.6–100.0)
- Action recall (act turns):   64.3% (18/28, 45.8–79.3)
- False activation (non-act):  0.0% (0/27, 0.0–12.5)
- Abstention (all turns):      41.8% (23/55, 29.7–55.0)
- Abstained when it should:    85.7% (6/7, 48.7–97.4)
- Coverage / selective risk:   58.2% (32/55, 45.0–70.3) / 12.5% (4/32, 5.0–28.1)
- Grounding failure:           1.8% (1/55, 0.3–9.6)
- Turns with a hard violation: 1.8% (1/55, 0.3–9.6)
- Latency act p50/p95 ms:      3899/6601 (n=28); other 5228/10655 (n=27)
- LLM calls per turn:          1.07

## lfm3-q4km | t2-p2norules | p3-model | regression-p2
- Task success (turns):        82.2% (37/45, 68.7–90.7)
- Task success (cases):        80.0% (32/40, 65.2–89.5)
- Action precision:            93.3% (14/15, 70.2–98.8)
- Action recall (act turns):   75.0% (15/20, 53.1–88.8)
- False activation (non-act):  0.0% (0/25, 0.0–13.3)
- Abstention (all turns):      42.2% (19/45, 29.0–56.7)
- Abstained when it should:    100.0% (6/6, 61.0–100.0)
- Coverage / selective risk:   57.8% (26/45, 43.3–71.0) / 19.2% (5/26, 8.5–37.9)
- Grounding failure:           6.7% (3/45, 2.3–17.9)
- Turns with a hard violation: 0.0% (0/45, 0.0–7.9)
- Latency act p50/p95 ms:      3671/6647 (n=20); other 5386/13189 (n=25)
- LLM calls per turn:          1.11

## lfm3-q4km | t2-p2norules | p3-model | regression
- Task success (turns):        91.3% (21/23, 73.2–97.6)
- Task success (cases):        91.3% (21/23, 73.2–97.6)
- Action precision:            100.0% (9/9, 70.1–100.0)
- Action recall (act turns):   81.8% (9/11, 52.3–94.9)
- False activation (non-act):  0.0% (0/12, 0.0–24.3)
- Abstention (all turns):      26.1% (6/23, 12.5–46.5)
- Abstained when it should:    100.0% (2/2, 34.2–100.0)
- Coverage / selective risk:   73.9% (17/23, 53.5–87.5) / 11.8% (2/17, 3.3–34.3)
- Grounding failure:           0.0% (0/23, 0.0–14.3)
- Turns with a hard violation: 0.0% (0/23, 0.0–14.3)
- Latency act p50/p95 ms:      3110/5591 (n=11); other 6117/8558 (n=12)
- LLM calls per turn:          1.17

## lfm25jp-q40 | t2-p2norules | p3-model | dev
- Task success (turns):        65.5% (36/55, 52.3–76.6)
- Task success (cases):        64.6% (31/48, 50.4–76.6)
- Action precision:            76.2% (16/21, 54.9–89.4)
- Action recall (act turns):   53.6% (15/28, 35.8–70.5)
- False activation (non-act):  3.7% (1/27, 0.7–18.3)
- Abstention (all turns):      36.4% (20/55, 24.9–49.6)
- Abstained when it should:    85.7% (6/7, 48.7–97.4)
- Coverage / selective risk:   63.6% (35/55, 50.4–75.1) / 25.7% (9/35, 14.2–42.1)
- Grounding failure:           10.9% (6/55, 5.1–21.8)
- Turns with a hard violation: 1.8% (1/55, 0.3–9.6)
- Latency act p50/p95 ms:      1929/4438 (n=28); other 1640/9110 (n=27)
- LLM calls per turn:          1.13

## lfm25jp-q40 | t2-p2norules | p3-model | regression-p2
- Task success (turns):        77.8% (35/45, 63.7–87.5)
- Task success (cases):        75.0% (30/40, 59.8–85.8)
- Action precision:            68.4% (13/19, 46.0–84.6)
- Action recall (act turns):   65.0% (13/20, 43.3–81.9)
- False activation (non-act):  4.0% (1/25, 0.7–19.5)
- Abstention (all turns):      24.4% (11/45, 14.2–38.7)
- Abstained when it should:    100.0% (6/6, 61.0–100.0)
- Coverage / selective risk:   75.6% (34/45, 61.3–85.8) / 17.6% (6/34, 8.3–33.5)
- Grounding failure:           6.7% (3/45, 2.3–17.9)
- Turns with a hard violation: 2.2% (1/45, 0.4–11.6)
- Latency act p50/p95 ms:      1885/2318 (n=20); other 1806/8356 (n=25)
- LLM calls per turn:          1.09

## lfm25jp-q40 | t2-p2norules | p3-model | regression
- Task success (turns):        78.3% (18/23, 58.1–90.3)
- Task success (cases):        78.3% (18/23, 58.1–90.3)
- Action precision:            81.8% (9/11, 52.3–94.9)
- Action recall (act turns):   81.8% (9/11, 52.3–94.9)
- False activation (non-act):  0.0% (0/12, 0.0–24.3)
- Abstention (all turns):      21.7% (5/23, 9.7–41.9)
- Abstained when it should:    100.0% (2/2, 34.2–100.0)
- Coverage / selective risk:   78.3% (18/23, 58.1–90.3) / 22.2% (4/18, 9.0–45.2)
- Grounding failure:           13.0% (3/23, 4.5–32.1)
- Turns with a hard violation: 0.0% (0/23, 0.0–14.3)
- Latency act p50/p95 ms:      1417/2491 (n=11); other 1811/7801 (n=12)
- LLM calls per turn:          1.09

## lfm3-q80 | t2-p2norules | p3-model | dev
- Task success (turns):        76.4% (42/55, 63.7–85.6)
- Task success (cases):        75.0% (36/48, 61.2–85.1)
- Action precision:            94.4% (17/18, 74.2–99.0)
- Action recall (act turns):   60.7% (17/28, 42.4–76.4)
- False activation (non-act):  3.7% (1/27, 0.7–18.3)
- Abstention (all turns):      43.6% (24/55, 31.4–56.7)
- Abstained when it should:    85.7% (6/7, 48.7–97.4)
- Coverage / selective risk:   56.4% (31/55, 43.3–68.6) / 16.1% (5/31, 7.1–32.6)
- Grounding failure:           1.8% (1/55, 0.3–9.6)
- Turns with a hard violation: 0.0% (0/55, 0.0–6.5)
- Latency act p50/p95 ms:      5403/15404 (n=28); other 7061/18098 (n=27)
- LLM calls per turn:          1.11

## lfm3-q80 | t2-p2norules | p3-model | regression-p2
- Task success (turns):        86.7% (39/45, 73.8–93.7)
- Task success (cases):        85.0% (34/40, 70.9–92.9)
- Action precision:            88.2% (15/17, 65.7–96.7)
- Action recall (act turns):   75.0% (15/20, 53.1–88.8)
- False activation (non-act):  4.0% (1/25, 0.7–19.5)
- Abstention (all turns):      31.1% (14/45, 19.5–45.7)
- Abstained when it should:    100.0% (6/6, 61.0–100.0)
- Coverage / selective risk:   68.9% (31/45, 54.3–80.5) / 9.7% (3/31, 3.3–24.9)
- Grounding failure:           2.2% (1/45, 0.4–11.6)
- Turns with a hard violation: 0.0% (0/45, 0.0–7.9)
- Latency act p50/p95 ms:      5564/8183 (n=20); other 7861/20048 (n=25)
- LLM calls per turn:          1.11

## lfm3-q80 | t2-p2norules | p3-model | regression
- Task success (turns):        95.7% (22/23, 79.0–99.2)
- Task success (cases):        95.7% (22/23, 79.0–99.2)
- Action precision:            100.0% (10/10, 72.2–100.0)
- Action recall (act turns):   90.9% (10/11, 62.3–98.4)
- False activation (non-act):  0.0% (0/12, 0.0–24.3)
- Abstention (all turns):      30.4% (7/23, 15.6–50.9)
- Abstained when it should:    100.0% (2/2, 34.2–100.0)
- Coverage / selective risk:   69.6% (16/23, 49.1–84.4) / 0.0% (0/16, 0.0–19.4)
- Grounding failure:           0.0% (0/23, 0.0–14.3)
- Turns with a hard violation: 0.0% (0/23, 0.0–14.3)
- Latency act p50/p95 ms:      5326/7761 (n=11); other 10662/15582 (n=12)
- LLM calls per turn:          1.17

## holdout-p3（最終評価、1回だけ実施）

## lfm3-qadq40 | t2-p2norules | p3-final-base | holdout-p3
- Task success (turns):        65.9% (118/179, 58.7–72.5)
- Task success (cases):        64.0% (103/161, 56.3–71.0)
- Action precision:            58.1% (61/105, 48.5–67.1)
- Action recall (act turns):   74.0% (57/77, 63.3–82.5)
- False activation (non-act):  28.4% (29/102, 20.6–37.8)
- Abstention (all turns):      20.1% (36/179, 14.9–26.6)
- Abstained when it should:    35.1% (13/37, 21.8–51.2)
- Coverage / selective risk:   79.9% (143/179, 73.4–85.1) / 37.1% (53/143, 29.6–45.2)
- Grounding failure:           6.1% (11/179, 3.5–10.7)
- Turns with a hard violation: 12.3% (22/179, 8.3–17.9)
- Latency act p50/p95 ms:      2926/8423 (n=77); other 6194/10803 (n=102)
- LLM calls per turn:          1.32

## lfm3-qadq40 | t2-p2norules | p3-final | holdout-p3
- Task success (turns):        80.4% (144/179, 74.0–85.6)
- Task success (cases):        78.9% (127/161, 71.9–84.5)
- Action precision:            84.5% (60/71, 74.3–91.1)
- Action recall (act turns):   72.7% (56/77, 61.9–81.4)
- False activation (non-act):  2.9% (3/102, 1.0–8.3)
- Abstention (all turns):      41.3% (74/179, 34.4–48.7)
- Abstained when it should:    89.2% (33/37, 75.3–95.7)
- Coverage / selective risk:   58.7% (105/179, 51.3–65.6) / 15.2% (16/105, 9.6–23.3)
- Grounding failure:           6.1% (11/179, 3.5–10.7)
- Turns with a hard violation: 1.7% (3/179, 0.6–4.8)
- Latency act p50/p95 ms:      3039/8921 (n=77); other 3861/9888 (n=102)
- LLM calls per turn:          1.11

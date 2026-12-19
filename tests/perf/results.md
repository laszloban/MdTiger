# Performance results

Written by `npm run perf` (tests/perf/perf.mjs); newest run last. Targets: NFR-01, NFR-02 (S10 §3.5).

## 2026-12-11 17:47

Machine: Intel(R) Core(TM) i5-14600KF, 8 threads, 16 GB RAM, Windows 10.0.26300

| Measure | Target | Result | Notes |
|---|---|---|---|
| Warm startup, no document | <= 0.5 s | 406 ms median | min 387, max 422, first run 405 (10 runs) |
| Warm startup, showcase.md | <= 1 s (aim 0.6 s) | 495 ms median | min 489, max 540, first run 501 (10 runs) |
| Open big.md (2 MB), time to first paint | <= 3 s | 1274 ms median | min 1264, max 1293, first run 1279 (5 runs) |
| Typing in big.md, source (200 keys), p90 | < 50 ms | 16 ms | median 16, max 16, 138 slower than 16 ms |
| Typing in big.md, split (200 keys), p90 | < 50 ms | 16 ms | median 16, max 24, 166 slower than 16 ms |
| Scrolling big.md, Rendered, 200 px per frame, median frame | <= 20 ms | 19.2 ms | p90 73.5, max 151.4 |
| Scrolling big.md, Rendered, 2000 px per frame, median frame | report only | 72.1 ms | p90 128.3, max 140.0 |
| Outline click to heading visible, big.md | <= 200 ms | 6 ms worst of 3 | 6, 5, 6 |
| Memory: working set, no document | report only | 418 MB | one small document |
| Memory: working set, 10 tabs incl. big.md | report only | 775 MB | all processes of the app |
| Session restore: 8 normal tabs | report only | 293 ms until all tabs are in | window shown after 527 ms, 8 tabs, wait 159 ms |
| Session restore: big.md + 8 normal tabs | report only | 2012 ms until all tabs are in | window shown after 1398 ms, 9 tabs, wait 1096 ms |
| Session restore: 5 x big.md copies | report only | 1520 ms until all tabs are in | window shown after 1471 ms, 5 tabs, wait 616 ms |

## 2026-12-18 10:42

Machine: Intel(R) Core(TM) i5-14600KF, 8 threads, 16 GB RAM, Windows 10.0.26300

| Measure | Target | Result | Notes |
|---|---|---|---|
| Warm startup, no document | <= 0.5 s | 430 ms median | min 410, max 461, first run 478 (10 runs) |
| Warm startup, showcase.md | <= 1 s (aim 0.6 s) | 540 ms median | min 527, max 566, first run 546 (10 runs) |
| Open big.md (2 MB), time to first paint | <= 3 s | 1355 ms median | min 1275, max 1471, first run 1416 (5 runs) |
| Typing in big.md, source (200 keys), p90 | < 50 ms | 16 ms | median 16, max 24, 159 slower than 16 ms |
| Typing in big.md, split (200 keys), p90 | < 50 ms | 64 ms **MISSED** | median 24, max 80, 200 slower than 16 ms |
| Scrolling big.md, Rendered, 200 px per frame, median frame | <= 20 ms | 58.5 ms **MISSED** | p90 111.5, max 181.2 |
| Scrolling big.md, Rendered, 2000 px per frame, median frame | report only | 113.1 ms | p90 178.2, max 196.8 |
| Outline click to heading visible, big.md | <= 200 ms | 167 ms worst of 3 | 167, 39, 37 |
| Memory: working set, no document | report only | 408 MB | one small document |
| Memory: working set, 10 tabs incl. big.md | report only | 780 MB | all processes of the app |
| Session restore: 8 normal tabs | report only | 417 ms until all tabs are in | window shown after 579 ms, 8 tabs, wait 252 ms |
| Session restore: big.md + 8 normal tabs | report only | 2370 ms until all tabs are in | window shown after 1413 ms, 9 tabs, wait 1522 ms |
| Session restore: 5 x big.md copies | report only | 1821 ms until all tabs are in | window shown after 1583 ms, 5 tabs, wait 896 ms |

## 2026-12-18 10:45

Machine: Intel(R) Core(TM) i5-14600KF, 8 threads, 16 GB RAM, Windows 10.0.26300

| Measure | Target | Result | Notes |
|---|---|---|---|
| Warm startup, no document | <= 0.5 s | 447 ms median | min 437, max 492, first run 468 (10 runs) |
| Warm startup, showcase.md | <= 1 s (aim 0.6 s) | 533 ms median | min 522, max 570, first run 540 (10 runs) |
| Open big.md (2 MB), time to first paint | <= 3 s | 1339 ms median | min 1324, max 1503, first run 1343 (5 runs) |
| Typing in big.md, source (200 keys), p90 | < 50 ms | 16 ms | median 16, max 16, 174 slower than 16 ms |
| Typing in big.md, split (200 keys), p90 | < 50 ms | 48 ms | median 40, max 64, 200 slower than 16 ms |
| Scrolling big.md, Rendered, 200 px per frame, median frame | <= 20 ms | 58.5 ms **MISSED** | p90 132.0, max 189.8 |
| Scrolling big.md, Rendered, 2000 px per frame, median frame | report only | 111.8 ms | p90 180.4, max 218.4 |
| Outline click to heading visible, big.md | <= 200 ms | 40 ms worst of 3 | 40, 39, 36 |
| Memory: working set, no document | report only | 409 MB | one small document |
| Memory: working set, 10 tabs incl. big.md | report only | 751 MB | all processes of the app |
| Session restore: 8 normal tabs | report only | 430 ms until all tabs are in | window shown after 616 ms, 8 tabs, wait 249 ms |
| Session restore: big.md + 8 normal tabs | report only | 2393 ms until all tabs are in | window shown after 1435 ms, 9 tabs, wait 1549 ms |
| Session restore: 5 x big.md copies | report only | 1876 ms until all tabs are in | window shown after 1492 ms, 5 tabs, wait 1017 ms |

## 2026-12-18 12:06

Machine: Intel(R) Core(TM) i5-14600KF, 8 threads, 16 GB RAM, Windows 10.0.26300

| Measure | Target | Result | Notes |
|---|---|---|---|
| Warm startup, no document | <= 0.5 s | 404 ms median | min 384, max 494, first run 497 (10 runs) |
| Warm startup, showcase.md | <= 1 s (aim 0.6 s) | 503 ms median | min 482, max 556, first run 537 (10 runs) |
| Open big.md (2 MB), time to first paint | <= 3 s | 1319 ms median | min 1294, max 1457, first run 1325 (5 runs) |
| Typing in big.md, source (200 keys), p90 | < 50 ms | 16 ms | median 16, max 24, 171 slower than 16 ms |
| Typing in big.md, split (200 keys), p90 | < 50 ms | 24 ms | median 16, max 24, 200 slower than 16 ms |
| Scrolling big.md, Rendered, 200 px per frame, median frame | <= 20 ms | 22.9 ms **MISSED** | p90 94.4, max 172.8 |
| Scrolling big.md, Rendered, 2000 px per frame, median frame | report only | 86.9 ms | p90 146.7, max 180.5 |
| Outline click to heading visible, big.md | <= 200 ms | 7 ms worst of 3 | 7, 6, 5 |
| Memory: working set, no document | report only | 407 MB | one small document |
| Memory: working set, 10 tabs incl. big.md | report only | 761 MB | all processes of the app |
| Session restore: 8 normal tabs | report only | 401 ms until all tabs are in | window shown after 545 ms, 8 tabs, wait 247 ms |
| Session restore: big.md + 8 normal tabs | report only | 1923 ms until all tabs are in | window shown after 1406 ms, 9 tabs, wait 1066 ms |
| Session restore: 5 x big.md copies | report only | 1531 ms until all tabs are in | window shown after 1434 ms, 5 tabs, wait 706 ms |

## 2026-12-18 22:28

Machine: Intel(R) Core(TM) i5-14600KF, 8 threads, 16 GB RAM, Windows 10.0.26300

| Measure | Target | Result | Notes |
|---|---|---|---|
| Warm startup, no document | <= 0.5 s | 402 ms median | min 374, max 434, first run 417 (10 runs) |
| Warm startup, showcase.md | <= 1 s (aim 0.6 s) | 487 ms median | min 467, max 519, first run 487 (10 runs) |
| Open big.md (2 MB), time to first paint | <= 3 s | 1273 ms median | min 1224, max 1285, first run 1273 (5 runs) |
| Typing in big.md, source (200 keys), p90 | < 50 ms | 16 ms | median 16, max 24, 159 slower than 16 ms |
| Typing in big.md, split (200 keys), p90 | < 50 ms | 24 ms | median 16, max 56, 199 slower than 16 ms |
| Scrolling big.md, Rendered, 200 px per frame, median frame | <= 20 ms | 35.8 ms **MISSED** | p90 101.6, max 153.0 |
| Scrolling big.md, Rendered, 2000 px per frame, median frame | report only | 87.7 ms | p90 145.5, max 176.4 |
| Outline click to heading visible, big.md | <= 200 ms | 11 ms worst of 3 | 11, 6, 6 |
| Memory: working set, no document | report only | 409 MB | one small document |
| Memory: working set, 10 tabs incl. big.md | report only | 776 MB | all processes of the app |
| Session restore: 8 normal tabs | report only | 279 ms until all tabs are in | window shown after 560 ms, 8 tabs, wait 56 ms |
| Session restore: big.md + 8 normal tabs | report only | 1976 ms until all tabs are in | window shown after 1326 ms, 9 tabs, wait 1133 ms |
| Session restore: 5 x big.md copies | report only | 1738 ms until all tabs are in | window shown after 1476 ms, 5 tabs, wait 891 ms |

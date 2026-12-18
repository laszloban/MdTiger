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

# Playwright — Stage 10.3, 2026-12-02

- Origin http://localhost:30103, /replay/ HTTP 200. External origins blocked.
- Original upload form: three Stage 4 CSV, HTTP 201, session f017f1a1-56d6-4900-ac7e-20d8f0b09223, visible 401, 402, 403.
- Restart produced a separate session. Selected order 401, zone 20 → 29.
- Accept: HTTP 200, stage offer, no order assigned, response «Отклик на 500 рублей отправлен. Ждём пассажира.»
- earnings_step: HTTP 200, stage pickup, order 401, 500 ₽, response «Пассажир подтвердил. Подача — Зона 20.»
- «Я на месте», «Начать поездку», «Завершить поездку»: three POST 200, verified in isolated backend log.
- QA DB after completion: 46aead1e-acbf-4370-9d24-8d7e04e80522, revision 5, stage completed, completed_fares {"401":500}. Source: final-runtime.txt under QA regression.
- Next developer overlay intercepted journal link click. Opened the same UI link href /logs/ directly. Observed 0 voice commands, 0 latency measurements, disabled download. No original export.
- order-401.png, trip-complete.png and journal-empty.png show the three UI checkpoints. Console excerpt is bounded. Browser process metrics were not collected.

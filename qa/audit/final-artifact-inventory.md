# Инвентаризация QA

Установленные зависимости не менялись. Каждая строка указывает действующую точку входа, необходимые данные и пригодное доказательство.

| Набор | Запуск и зависимости | Вход → доказательство | Статус и ограничения |
|---|---|---|---|
| Аудит / 0 | README, TEST_PLAN, baseline, RTM, coverage | Требования → 19/40/92 и реестры | Baseline прежнего checkout исторический. Текущая матрица final-coverage.csv. |
| Backtesting / 1 | backtesting/runner.mjs, Node | EXP-01 → CSV сравнения, 6 тестов | Исторический JS harness. Python parity 541/541 и дополнительная выборка 9/9. Ранний compare-01 с 520 записями superseded. |
| AI / 2 | ai_evaluation/runner.mjs, Node | Golden JSONL и наблюдения → метрики и статусы | 11 тестов контракта, 200 кейсов BLOCKED. Исторический source pin f685f85. |
| Scoring / 3 | scoring/evaluator.py, Python stdlib | CSV + отдельные метки/пары → JSON/Markdown | 16 PASS. Синтетика отдельно, фактического релизного CSV нет. |
| E2E / 4 | Django test client, существующий Docker и Playwright | Компактные три CSV → реальные ответы API | Старый UI smoke и отдельные API проверки. Изолированный связный UI отсутствует. |
| Fault / 5 | Будущий стенд и отдельный план | — | Отложен, NOT_RUN. Unit mocks не закрывают этап. |
| Sensitivity / 6 | sensitivity/runner.py, оригинальный Python | Фикстуры → таблицы границ и устойчивости | Local и снимок master отдельно, 7 и 8 PASS. |
| Strategy / 7.1 | extract.py, Arrow/SQLite; runner.py stdlib | 10 смен → проекции и парные таблицы | Результаты 04/05 итоговые; 01–03 исторические. 6 PASS, включая EXP-01 контроль. |
| Study/TLX / 7.2–8 | user_study/analyzer.py, Python stdlib | Пустые шаблоны и отдельно synthetic_fixture → JSON, CSV | Один набор из 8 PASS. Реальных участников 0. |
| Performance / 9 | performance/runner.py, Python, Windows, Arrow для reader | Малые профили → latency/memory CSV | 6 PASS. Существующие замеры 03/04 f685f85. Старые попытки 01/02 остаются историческими. |
| Release / 10 | regression/run_regression.py, Python/Node | Существующие тесты → per-suite логи и exits | Offline текущий SHA, контейнерные тесты отдельно. Прогоны release target отсутствуют. |

Синтетические результаты отделены источниками и каталогами. Схемы ISO/JSONL для AI, акустические пары в scorer и пользовательские CSV имеют разные контракты. Для совместимости нужны явные адаптеры на основании фактических событий. Дублированные математические вычисления в QA используются как независимые оракулы. Оригинальный scorer и неизменённый снимок нужны для разделения SHA. Прежние результаты, фикстуры и манифесты сохранены.

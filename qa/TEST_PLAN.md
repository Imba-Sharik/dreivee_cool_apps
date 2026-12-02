# План тестирования Driveassist

## Overlay повторной проверки (2 декабря 2026)

Текущий target: ветка `datascients`, `HEAD = origin/master = f685f85de6590d63fa95720a8f6fd52aa9e89f9f`, ahead/behind `0/0`. Первоначальный baseline и отчёты Stage 0–2 сохранены как исторические документы; актуальная фиксация среды и результатов — [revalidation-baseline](revalidation-baseline.md) и [отчёт повторной проверки](reports/stage-00-02-revalidation.md).

Фактически повторно выполнены: оригинальный Parquet/SQLite reader на трёх известных сменах (counts 260/167/114); оригинальный `backend/voice/order_scoring.py:ranked_offers` против QA-порта на 541/541 решениях и 7,839 позициях; независимый выбор смены от 2025-12-02 — 9 решений/143 позиции с полным совпадением ранжирования; QA Node suites — 23 passed. Эти данные не заменяют acceptance и не дают оценки precision/recall, качества AI или причинного эффекта. Golden AI corpus контрактно валиден, но 200/200 кейсов `BLOCKED`.

Локальная политика находится в [`environment-policy.json`](environment-policy.json) и [`environment-guard.mjs`](environment-guard.mjs): один worker; production suite разрешает только smoke, одну сессию и максимум 10 последовательных запросов, без исторических данных, provider calls, fault/stress и destructive операций. Production в этой проверке не запускался. Stage 3 не выполнялся.

## Назначение и доказательства

Проверить требования кейса на конкретном commit и не смешивать четыре источника успеха: (1) официальные критерии Drivee; (2) внутренние продуктовые гипотезы H1–H4; (3) технические требования SRS/RTM; (4) наличие тестов в репозитории. RTM документально связывает 19 BR/FR/NFR со всеми 40 TC (92 пары). Это не результат исполнения; в Notion приёмочный протокол сейчас 0/40.

Актуальные acceptance-кейсы и точные критерии — Notion [Test Cases](https://app.notion.com/p/4296cda1001f8126992eeb3acb587212), [SRS](https://app.notion.com/p/4296cda1001f81b1ab06dfd6459cd692), [RTM](https://app.notion.com/p/4296cda1001f81fe9aeece22962e6b22) и [протокол приёмки](https://app.notion.com/p/4296cda1001f8161ac9dc51efe9f09e1). Матрица требования → кейс → существующий автотест: [audit/test-coverage.csv](audit/test-coverage.csv).

## Подготовка каждого запуска

1. Записать commit SHA, время/часовой пояс, стенд, браузер/device, сеть, микрофон, версии backend/frontend, провайдеры (без секретов), replay session UUID и дату/интервал пакета.
2. Использовать изолированную базу/UUID и синтетический пакет. Для обычных regression tests разрешены mocks. Для latency/голоса отдельно зафиксировать, какие провайдеры реальные.
3. До старта проверить вход: три CSV, UTF-8, заголовки и согласованность ID/distances; нет запрещённых закрытых колонок. Не читать исторический feed целиком в память.
4. Новый запуск начинает новый log/session. Сохранить исходные `log.csv`, диагностические timestamps, запись/заметки ручного прогона и ошибки. Не заменять результаты предыдущих запусков.
5. Не запускать негативные или нагрузочные проверки на production; не выполнять длительный stress на базе исторического набора.

## Приоритеты / наборы

| Набор | Состав | Результат |
|---|---|---|
| P0 functional | TC-F01–F15, F20–F23: replay, offer/price, актуальность, команды, shift lifecycle, upload, export | Корректная и воспроизводимая смена от импорта/старта до `log.csv` |
| P0 safety/reliability | TC-N01–N06, N08–N09; BR-03/04/05/06, NFR-01/02/04 | Нет действия на неактуальном/неоднозначном объекте; graceful fallback; изоляция |
| P0 official score | TC-N04/N07, TC-I01/I02/I05/I06 | 10 unseen one-shot команды, median latency по официальному `real_ts`, чистый CSV; не использовать внутреннюю метку как скрытую |
| P1 quality/research | TC-F16–F19, N11, I04; H1–H4 | Исторические ответы с источником; раздельные backtest, user study, pilot |
| P2 regression/resource | Все 40 TC на итоговом SHA; ограниченный Stage 9 | Обновлённый статус и воспроизводимые артефакты |

## Ключевые правила проверки

- Базовая экономика по SRS/Notion: fare × 60 / max(1, pickup_minutes + trip_minutes), сравнение с порогом 600 ₽/ч; personal preferences могут фильтровать/ранжировать, но не менять базовый score. Предлагаемая ставка — отдельная величина.
- Проверка актуальности — повторная на событии речи и на действии; тестировать истечение notification и disappearance из следующего snapshot.
- В момент решения `t` используем только видимые тогда feed/notice/order/driver settings. Никаких будущих снимков, `status`, `final_price`, `cancel_ts`, bids `outcome`, результата поездки или итоговой смены.
- Команда считается выполненной только по фактическому состоянию/действию, а не по тексту LLM. Ambiguous command без подтверждения/уточнения не меняет state.
- Официальный скоринг из `docs/drivee-case.md`: usefulness 20 completeness + 20 hidden-label recommendation accuracy; understanding 2×10 команд без переспрашивания; response speed по median из `real_ts` с порогами 1/1.5/2/3 секунды и штрафом −2 за позднюю рекомендацию выгодного заказа; unobtrusiveness −1 за каждую невыгодную announce/recommend, −5 при средней фразе >12 слов, −10 при >20. Скрытая разметка/команды неизвестны.
- Внутренние метки выгодности, `potential gross ₽/hour`, выручка/смену и причинное изменение Useful Supply Hours явно маркировать отдельно.

## Exit criteria для Stage 1

- QA target commit совпадает с кодом, который команда планирует испытывать; локальная разница с master снята или явно задана как release blocker.
- Изолированный backtest читает строго временной prefix и сохраняет decision-time feature snapshot.
- Независимый label rubric утверждён до анализа результата; split по сменам/датам зафиксирован.
- Отчёт показывает baseline и новую стратегию, precision/recall или заменённые прокси с пределами, stale recommendation rate и leakage-аудит.
- Все известные данные-ограничения/неполные поля перечислены. Stage 1 не заявляет реальный доход/USH и не делает релизную приёмку.

# Существующие тесты и эксперименты

## Автоматизированные тесты

Инвентаризация подтверждена локальным списком файлов и read-only GitHub master tree. Это перечень тестов, не статус их прохождения. В этапе 0 тестовые команды не запускались.

| Слой | Тестовые модули | Основная область по именам/содержимому |
|---|---|---|
| Django voice (master) | `backend/voice/test_bid_retry.py`, `test_demand.py`, `test_earnings.py`, `test_harness.py`, `test_history.py`, `test_prepared_speech.py`, `test_replay.py`, `test_shift_summary.py`, `test_synthesis.py`, `test_transcription.py`, `tests.py` | Повтор ставок, intent спроса/заработка, сбор контекста, история, prepared speech, replay/импорт/command, summary смены, STT/TTS и общая логика voice. |
| Backend RAG (master) | `backend/voice/rag/test_rag.py`, `test_service.py`, `test_storage.py` | Retrieval, service и хранение. Отдельный локальный benchmark качества RAG не является test suite или актуальным доказательством приёмки. |
| Frontend | `frontend/tests/conversation-end.test.mjs`, `demo-log.test.mjs`, `early-transcription.test.mjs`, `prepared-speech.test.mjs`, `replay-routes.test.mjs`, `voice-assets.test.mjs`, `voice-retry.test.mjs`, `voice-session.test.cjs`, `wait-cue.test.mjs`, `webm-duration.test.mjs` | CSV log/latency scoring, завершение разговора, обработка речи/WebM, playback/retry, геометрия replay, session UI/микрофон и SSE. |

На локальной ветке есть девять backend tests с `test_*.py` плюс aggregation `tests.py`, три RAG-модуля и десять frontend-файлов. Удалённый master добавляет как минимум `test_shift_summary.py`, final replay и связанные проверки; прочие расхождения следует уточнить после перехода команды на общий фиксированный commit. Frontend `package.json` перечисляет `test:clips` и `test:voice`, но отдельной команды для всех `node --test` файлов нет. Backend запускается в Django/pytest конфигурации, фиксировать одну команду следует после актуализации окружения. В среде этого аудита зависимости не ставились.

## Документированные тесты команды

Notion Test Cases содержит 40 сценариев: 23 функциональных (`TC-F01..F23`), 11 нефункциональных/качественных (`TC-N01..N11`), 6 интеграционных (`TC-I01..I06`). RTM связывает 19 BR/FR/NFR с 92 уникальными парами требование–тест. Это документальное покрытие, не доказательство выполнения.

Протокол приёмки — шаблон с **0/40 выполненными кейсами** на дату доступной версии. Основные новые regression-добавления 2 декабря включают загрузку трёх CSV, размер 10 MiB, длину до 20 минут, временной конец, неизвестные поля/ID/размеры, UUID/изоляцию журнала, reservation/revalidation, паузу/возобновление смены и wake-word. Отдельные тесты worker/client в master не заменяют полную приёмку на финальном браузере и свежем финальном пакете.

## Не путать с экспериментами/старыми отчётами

- EXP-01: 541 снимок и сравнение `max(fare)` с эвристикой gross ₽/hour на трёх sample-фрагментах. Выборы различались в 392 снимках. Нет независимого oracle прибыльности и нет полноценного replay/backtest решения.
- Локальная известная серия 10 команд: 10/10 и медиана по журналу 1.078 с (Notion home на 2 декабря). Для официальной скорости это указано как 16/20; неизвестные финальные команды не проверены.
- RAG Recall@3 0.9667 на 30 документах/15 запросах — benchmark поиска документов, не точности выполнения голосовых действий.
- Data Layer прежний локальный ресурсный опыт 1000 вызовов / 0 ошибок / RSS 113.1 MiB — не текущий full voice load и не production stress test.
- Старые замеры latency/экспорты не доказывают прохождение текущего master и финального сценария. Хранить commit, настройки устройств/провайдеров, сырые логи и часы для каждого нового запуска.


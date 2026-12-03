# Stage 5. Проверки отказов на изолированном стенде

Статус **PARTIAL**. SHA `9bd4b6b02d64137d3b0f3cceda182a58cf397dc6`. Django использовал отдельную тестовую базу внутри проекта drivee-qa-103. В тестовом процессе credentials провайдеров пусты. Ни один рабочий сервис не отключался.

| Проверка | Результат и уровень |
|---|---|
| Недопустимый ответ/действие модели | PASS в существующих fixtures: invalid reply fallback, unregistered tool, invalid limit. |
| Повтор и идемпотентность ставки | PASS в test_bid_retry и тестах replay. |
| Истёкшее уведомление | PASS в test_expired_popup_never_redirects_a_voice_bid_to_another_order. |
| Устаревший revision | Live HTTP: строка stale_revision вернула сообщение о повторе, состояние осталось offer с сохранённой ставкой 401. |
| Некорректный ID и зона | Live HTTP: 400 для malformed_order и invalid_destination. |
| Отсутствующая история и ошибка БД | PASS в test_history и классификации unavailable/invalid в replay fixtures. |
| Отказ warmup и пустой TTS | PASS в существующих тестах warmup и пустого аудио до заголовков. |
| Таймаут в полной голосовой цепочке, отсутствие результата STT, тестовый API/Redis outage и восстановление браузера | NOT_RUN. Требуются отдельные точки отказа и проверка полного сценария. |

137 тестов из всего backend запуска прошли. Один тест зоны автоотклика воспроизводимо падает на обычном сценарии, это отдельное наблюдение регрессии. Суммарный результат Stage 5 не равен числу тестов backend. [Лог тестов](../regression/results/acceptance-containers-01/backend.log) · [HTTP-ответы](../e2e/results/acceptance-9bd4b6b-01/http.jsonl)

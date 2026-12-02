# Stage 5.1 — ручной голосовой прогон

Один запуск, один браузерный контекст, одна синтетическая сессия. Подготовительная проверка закрыта с нулевым расходом. Она не включает подключение к провайдерам. Для единственного живого эксперимента использовать свежий UUID в той же QA-БД. Предельные расходы 15, по 5 для STT, LLM и TTS, 0 для warmup и embeddings. Команды выполнять вручную с микрофона.

## Запуск до первой речи

Из корня репозитория в PowerShell. Сначала без ключей:

~~~powershell
$f = 'qa/acceptance/compose.yaml'
$egress = 'qa/acceptance/stage-05-01-egress.override.yaml'
$credentials = 'qa/acceptance/stage-05-01-credentials.override.yaml'
$env:DRIVEE_AI_BUDGET_RUN = [guid]::NewGuid().ToString()
$run = $env:DRIVEE_AI_BUDGET_RUN

docker compose -p drivee-qa-103 -f $f -f $egress up -d --no-build --pull never backend frontend-aligned voice-egress
docker compose -p drivee-qa-103 -f $f -f $egress exec -T backend python -B -m django migrate --check
docker compose -p drivee-qa-103 -f $f -f $egress exec -T backend python -B -m django ai_budget open $run --total 15 --stt 5 --llm 5 --tts 5 --embeddings 0 --warmup 0
docker compose -p drivee-qa-103 -f $f -f $egress exec -T backend python -B -m django ai_budget status $run
~~~

Проверьте, что миграции применены, used=0, closed=False и лимиты точные. Запустите только QA backend с credentials после готовности человека к речи. Существующий .env используется только как вход Compose. Просмотр полной конфигурации и полного docker inspect выводит секреты, для этой процедуры используйте только config -q.

~~~powershell
docker compose -p drivee-qa-103 --env-file .env -f $f -f $egress -f $credentials config -q
docker compose -p drivee-qa-103 --env-file .env -f $f -f $egress -f $credentials up -d --no-deps --no-build --pull never backend
docker compose -p drivee-qa-103 -f $f -f $egress exec -T backend python -B -m django ai_budget status $run
~~~

Перед первой командой бюджет по-прежнему должен быть 0/15. Оператор подтверждает, что backend пересоздан с override и ключи присутствуют, проверяя только булевы признаки. После загрузки CSV проверка STT при нажатии на голосовую кнопку должна разрешить открытие микрофона. Если приложение сообщает, что распознавание недоступно, речь не начинать. Проверка готовности использует только локальную конфигурацию, сессию и записи бюджета.

Backend доступен наружу только через временный HTTPS CONNECT-релей для api.groq.com, api.openai.com и api.fish.audio на 443. Прогрев и wake отключены, embeddings заблокированы. При сетевой ошибке остановить попытку. Отключение TLS или открытие backend прямого маршрута наружу недопустимо.

## Replay и команды

В контролируемом QA каждый ход по умолчанию закрыт. После импорта единственной смены и перед каждым разрешённым ходом оператор выполняет:

~~~powershell
docker compose -p drivee-qa-103 -f $f -f $egress exec -T backend python -B -m django ai_budget arm $run
~~~

Команда выдаёт один допуск на привязанную к run Replay-сессию. Только затем readiness может вернуть `ready=true`. Backend потребляет допуск до STT, в том числе если провайдер впоследствии вернул ошибку. Повторный запуск `arm` при ещё открытом допуске отклоняется. После каждого ответа оператор проверяет результат и бюджет, прежде чем разрешать следующий ход.

1. Открыть http://localhost:30103/replay/?early_stt=0&voice_no_retry=1 в одном новом браузерном контексте. Загрузить три CSV из qa/e2e/fixtures/stage-05-01. Лента содержит 401 и 405 в течение восьми минут. Автоотклик оставить выключенным.
2. Если измеряется акустика, начать одну локальную запись речи и содержательного звука из динамика на общей временной шкале. Если оба сигнала недоступны на одной шкале, записать NOT_MEASURED. Сигнал ожидания не засчитывать. Использовать кнопку разговора и разрешить доступ к микрофону. После каждой фразы один раз нажать «Отправить запись». Автоматическая отправка по паузе отключена. QA Backend допускает один импорт финальной смены и до пяти принятых STT-загрузок на run.
3. «Найди выгодный заказ» при offer. Зафиксировать рекомендуемый заказ и отсутствие ставки или назначения.
4. «Возьми первый» при offer, когда первый видимый заказ зафиксирован как 401 и нет pending offer. После назначения завершить эту поездку вручную штатными кнопками и пропустить оценку, чтобы получить offer для второй заявки.
5. Вручную выбрать актуальный 405, когда прежний отклик завершён. «Ставь 500» должна создать ровно один отклик на 405 с ценой 500 ₽. Дождаться назначения.
6. «Я на месте» только при pickup и назначенном 405. Проверить waiting на том же заказе. Вручную начать и закончить вторую поездку.
7. «Подведи итоги смены» после завершения. Сверить только фактические поездки и начисления. Если предусловие любой команды не выполнено, пропустить её, сохранив причину.

После отправки записи приложение выключает микрофон. Перед следующей фразой дождаться подтверждения оператора и снова включить микрофон. После каждого ответа оператор проверяет распознанный текст, маршрут, состояние заказа и ai_budget status. При ошибке провайдера, неверной мутации или исчерпании лимита выключить разговор и закрыть run. Повторять неуспешную команду нельзя. Записать доступные STT/LLM/TTS длительности отдельно от акустической пары.

## Экспорт и завершение

В этой же вкладке открыть «Логи ответов», нажать «Скачать log.csv» при доступной кнопке и сохранить исходные байты в отдельный каталог. Сверить ts,speaker,order_id,action,bid,text,real_ts. Get-FileHash -Algorithm SHA256 у исходного файла. Передавать существующему оценщику только оригинальные данные. При отсутствии обязательных доказательств использовать NOT_EVALUABLE.

~~~powershell
docker compose -p drivee-qa-103 -f $f -f $egress exec -T backend python -B -m django ai_budget close $run
docker compose -p drivee-qa-103 -f $f -f $egress exec -T backend python -B -m django ai_budget status $run

# Заменить QA backend вариантом с пустыми credentials, сохранив QA БД до записи счётчиков.
docker compose -p drivee-qa-103 -f $f -f $egress up -d --force-recreate --no-deps --no-build --pull never backend
docker compose -p drivee-qa-103 -f $f -f $egress stop frontend-aligned backend postgres redis voice-egress
Remove-Item Env:DRIVEE_AI_BUDGET_RUN
~~~

Сохранить итоговый status до остановки PostgreSQL на tmpfs. Не прикладывать полный docker inspect, полную конфигурацию Compose, cookies или API-ключи.

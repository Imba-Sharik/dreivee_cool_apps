# Drive Assist — закрытый Functional Pilot

**GO для подготовки пилота. NO-GO для смены публичного DNS.** Ручная проверка от 1 декабря подтвердила полную загрузку файлов через диагностический Edge без VPN. В ветке подготовлены конфигурация закрытого пилота, защита голосовых маршрутов, сохранение диагностики в CI/CD и тесты. Развёртывание пилота и окно ограничения публичного голосового API согласуются отдельно. [Результаты Edge PoC](edge-gateway-diagnostics.md#ручной-результат-devops-без-vpn)

## Устройство

~~~text
Chromium с клиентским сертификатом и локальным разрешением трёх имён
  → Monitoring Caddy 94.183.177.131
    → HTTPS на 94.183.159.195 с проверкой исходного Host/SNI
      → drive-assist.ru → Next.js
      → api.drive-assist.ru → REST, SSE, WSS
    www → 308 с путём и параметрами запроса
~~~

Три виртуальных хоста требуют mTLS и публичный серверный сертификат для исходных имён. Фиксированный HTTPS upstream сохраняет Host, SNI и браузерный Origin. Поэтому собранное значение NEXT_PUBLIC_API_ORIGIN, CORS/CSRF, cookies и WebSocket Origin сохраняют исходный контракт. Edge проксирует API и WebSocket по /api и /ws, ограничивает тело до 11 МиБ и передаёт SSE по мере поступления. Существующие маршруты status и edge остаются отдельными. [Caddyfile пилота](../../monitoring/edge-pilot/pilot.caddy) · [Caddy mTLS](https://caddyserver.com/docs/caddyfile/directives/tls#client-authentication) · [Caddy reverse_proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)

Edge заменяет входящий X-Drivee-Pilot-Token серверным значением. Edge подставляет IP своего TCP-клиента в X-Forwarded-For и удаляет Forwarded. Обработка клиентского IP на Origin не меняется. Django сравнивает заголовок до разбора тела. Общий атомарный счётчик Redis ограничивает допуск по минутам, по умолчанию до 30 запросов. 403 означает отсутствие действительного секрета, 429 — превышение квоты, 503 — выключенный пилот для помеченного запроса или недоступный Redis. При выключенном режиме обычные пользователи сохраняют прежний доступ. В restricted анонимный голос блокируется и через Cloudflare, и напрямую к Origin. Preflight, телеметрия, локальные кнопки симулятора и readiness сохраняются. [Django guard](../../backend/config/pilot.py)

Для POST, PUT, PATCH и DELETE Edge требует Origin сайта или API. Запросы со сторонним Origin отклоняются, в том числе если браузер уже установил mTLS. Квота считает HTTP-запросы, включая прогрев, независимо от IP. Один запрос может обращаться к нескольким провайдерам. Окно фиксированное, поэтому на границе минут возможны две выборки подряд. Лимиты расходов и региональные условия согласуются отдельно. Распознавание, LLM и TTS в этой ветке не менялись. [Поддерживаемые страны OpenAI API](https://developers.openai.com/api/docs/supported-countries)

## Сохранение диагностики при выкладке

Согласуйте следующий production-релиз с этим изменением. Merge в master запускает существующую production-автоматику. До согласования исключите выкладку ревизии без импорта direct. Новая версия сохраняет опциональный импорт из постоянного ORIGIN_TLS_DIR и после штатного запуска проверяет direct/health и файл 1 КиБ, если видит установленный direct.caddy. Деплой не обновит current при ошибке smoke. Контейнеры к этому моменту могут быть обновлены. [Caddyfile Origin](../../infra/Caddyfile) · [Скрипт деплоя](../../infra/deploy.sh) · [Откат релиза](../production-deploy.md#5-проверьте-первый-запуск-и-сохранность-данных)

Перед согласованной выкладкой проверьте наличие config/origin/direct-diagnostics/direct.caddy и файлов public/test на текущем VPS. Для восстановления на новом сервере скопируйте фрагмент и public из infra/direct-diagnostics в этот каталог, затем запустите генератор из checkout.

~~~bash
python3 infra/direct-diagnostics/fixtures.py /home/deploy/drivee-copilot/config/origin/direct-diagnostics
(cd /home/deploy/drivee-copilot/config/origin/direct-diagnostics && sha256sum -c SHA256SUMS)
~~~

## Cloudflare и TLS

1. Сохраните основные A/AAAA/CNAME и режимы Proxy без изменений. Для пилота не нужны новые A-записи. В браузере используются локальные переопределения.
2. После согласования временных ACME TXT выпустите отдельный публичный сертификат для Edge на drive-assist.ru, www.drive-assist.ru и api.drive-assist.ru. На административной машине с Certbot и плагином Cloudflare создайте токен Zone:DNS:Edit только для этой зоны. Храните dns_cloudflare_api_token в файле 0600. Certbot создаёт TXT _acme-challenge на время проверки и убирает его. [Certbot DNS Cloudflare](https://certbot-dns-cloudflare.readthedocs.io/en/stable/) · [Let’s Encrypt DNS-01](https://letsencrypt.org/docs/challenge-types/#dns-01-challenge)

   ~~~bash
   certbot certonly --dns-cloudflare \
     --dns-cloudflare-credentials /secure/drivee/cloudflare.ini \
     --cert-name drivee-edge-pilot \
     -d drive-assist.ru -d www.drive-assist.ru -d api.drive-assist.ru
   ~~~

3. Проверьте сроки, имена и соответствие ключа. Доставьте только fullchain.pem и privkey.pem в /secure/drivee/server на Monitoring. Cloudflare API-токен остаётся на административной машине.

   ~~~bash
   openssl x509 -in /secure/drivee/server/fullchain.pem -noout -checkend 604800
   for host in drive-assist.ru www.drive-assist.ru api.drive-assist.ru; do
     openssl verify -verify_hostname "$host" -untrusted /secure/drivee/server/fullchain.pem /secure/drivee/server/fullchain.pem
   done
   diff <(openssl x509 -in /secure/drivee/server/fullchain.pem -noout -pubkey) \
        <(openssl pkey -in /secure/drivee/server/privkey.pem -pubout)
   ~~~

4. Выпустите по одному короткоживущему сертификату с EKU clientAuth на тестировщика под отдельным CA пилота. Передайте PKCS#12 и пароль отдельно. На Monitoring установите только публичный /secure/drivee/client/ca.pem. Закрытый ключ CA остаётся у администратора. Закрыть доступ можно снятием пилота или заменой доверенного CA.
5. Origin сохраняет действующие публичные сертификаты и HTTP-01 через Cloudflare. Перед пилотом с Monitoring проверьте каждый исходный SNI напрямую на Production.

   ~~~bash
   for host in drive-assist.ru api.drive-assist.ru; do
     openssl s_client -connect 94.183.159.195:443 -servername "$host" \
       -verify_hostname "$host" -verify_return_error </dev/null
   done
   ~~~

   Перед будущим DNS cutover нужен независимый механизм продления на Origin. При переводе основных записей HTTP-01 пойдёт на Edge. Рассмотрите DNS-01 отдельно для обоих серверов или доверенное имя Origin с автоматическим продлением. Проверьте сроки и схему выпуска на обоих плечах до решения о cutover.

## Активация после согласования окна

**Production.** Сохраните резервную копию production.env с правами 0600. Создайте значение командой openssl rand -hex 32 в приватном файле и передайте его оператору Edge без Git, GitHub Secrets и журналов. В /home/deploy/drivee-copilot/config/production.env задайте DRIVEE_PILOT_TOKEN, DRIVEE_PILOT_VOICE=restricted и согласованное DRIVEE_PILOT_REQUESTS_PER_MINUTE. Эти параметры вступят в силу при отдельной согласованной выкладке backend. На время окна публичный голос будет закрыт. В штатном режиме off запросы Edge с заголовком получают 503 вместо вызова провайдера.

**Monitoring.** Выполните в согласованном окне из доверенного checkout. Не включайте shell tracing. В /secure/drivee/pilot-token лежит то же значение, что на Production.

~~~bash
set -euo pipefail
umask 077
caddy_container=drivee-monitoring-caddy-1
caddyfile=/opt/drivee-monitoring/Caddyfile
backup=$(mktemp -d /opt/drivee-monitoring/.functional-pilot-backup.XXXXXX)
cp "$caddyfile" "$backup/Caddyfile.before"
docker exec "$caddy_container" sh -ec '
  umask 077; mkdir -p /config/drivee-edge-pilot/server /config/drivee-edge-pilot/client'
for entry in server/fullchain.pem server/privkey.pem client/ca.pem; do
  docker exec -i "$caddy_container" sh -ec 'umask 077; cat > "/config/drivee-edge-pilot/$1"' _ "$entry" \
    < "/secure/drivee/$entry"
done
read -r pilot_token < /secure/drivee/pilot-token
[[ $pilot_token =~ ^[0-9a-f]{64}$ ]]
printf 'header_up X-Drivee-Pilot-Token %s\n' "$pilot_token" |
  docker exec -i "$caddy_container" sh -ec 'umask 077; cat > /config/drivee-edge-pilot/origin-auth.caddy'
unset pilot_token
docker exec -i "$caddy_container" sh -ec 'umask 077; cat > /config/drivee-edge-pilot/pilot.caddy' \
  < monitoring/edge-pilot/pilot.caddy
cp "$backup/Caddyfile.before" "$backup/Caddyfile.candidate"
printf '\nimport /config/drivee-edge-pilot/pilot.caddy\n' >> "$backup/Caddyfile.candidate"
docker exec -i "$caddy_container" caddy validate --config - --adapter caddyfile < "$backup/Caddyfile.candidate"
~~~

В той же оболочке примените Caddyfile. Запись в тот же bind-файл сохраняет привязку текущего контейнера. При сбое reload или проверок сразу откатите. Даже graceful reload может закрыть действующий WebSocket. Окно согласуется с владельцем Kuma.

~~~bash
cmp "$caddyfile" "$backup/Caddyfile.before"
cat "$backup/Caddyfile.candidate" > "$caddyfile"
if ! docker exec "$caddy_container" caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile ||
   ! curl --noproxy '*' -fsS --max-time 10 https://status.drive-assist.ru/ >/dev/null ||
   ! docker exec drivee-monitoring-probes-1 node /app/drivee-probes.cjs --verify; then
  cat "$backup/Caddyfile.before" > "$caddyfile"
  docker exec "$caddy_container" caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
  docker exec "$caddy_container" caddy reload --config /etc/caddy/Caddyfile --adapter caddyfile
  exit 1
fi
~~~

**Продление Edge.** Использовать прежний Certbot DNS-01 на административной машине. Проверить новую пару по командам выше, сохранить старые PEM и доставить оба новых файла на Monitoring в одном согласованном окне. Выполнить caddy validate, затем caddy reload --force --config /etc/caddy/Caddyfile --adapter caddyfile, повторить mTLS smoke и Kuma. При сбое восстановить пару PEM и выполнить принудительный reload. Caddy перечитывает ручные PEM с --force даже при неизменном Caddyfile. Контролировать срок по SNI отдельно на Edge и Origin. [Caddy reload --force](https://caddyserver.com/docs/command-line#caddy-reload)

## Проверки пилота без публичной смены DNS

1. Через Edge без клиентского сертификата убедиться, что для основных имён TLS отклоняется. Status, диагностический Edge и публичные DNS-записи остаются прежними.
2. После активации restricted проверить два бесплатных запроса с намеренно пустым JSON. Напрямую на Origin ожидается 403. На Edge с клиентским сертификатом ожидается 400, что подтверждает доступ к существующей валидации без расхода AI. При 503 не начинать голосовую проверку.

   ~~~bash
   curl --noproxy '*' --resolve api.drive-assist.ru:443:94.183.159.195 \
     -H 'Content-Type: application/json' --data '{}' -sS -o /dev/null -w '%{http_code}\n' \
     https://api.drive-assist.ru/api/voice/synthesize/
   curl --noproxy '*' --resolve api.drive-assist.ru:443:94.183.177.131 \
     --cert /secure/drivee/tester.pem --key /secure/drivee/tester.key \
     -H 'Origin: https://drive-assist.ru' \
     -H 'Content-Type: application/json' --data '{}' -sS -o /dev/null -w '%{http_code}\n' \
     https://api.drive-assist.ru/api/voice/synthesize/
   ~~~

3. В чистый профиль Chromium импортировать личный PKCS#12. Добавить **локально** в hosts строку `94.183.177.131 drive-assist.ru www.drive-assist.ru api.drive-assist.ru`. Перезапустить этот профиль или очистить его DNS-кэш. В DevTools удостовериться, что HTML, чанки, API, CORS preflight и WSS идут через Edge. Пройти появление заказа, отклик, подачу, старт и завершение поездки, карту и карточку спроса. Проверить wss://api.drive-assist.ru/ws/health/. Сначала пройти голосовые сценарии на стенде с имитациями. Один настоящий сценарий допустим после подтверждения региональных условий и бюджетов. Проверить микрофон, распознавание, события SSE и воспроизведение MP3. Сохранить коды и время без секретов, голоса и данных водителя.
4. После теста удалить локальную строку hosts и тестовый профиль или сертификат. При проблеме на Edge восстановить резервный Caddyfile, валидировать, применить graceful reload и проверить Kuma, direct и production smoke. Выключать режим Django и закрывать голосовое окно только в согласованном откате конфигурации. DNS и сертификаты статус-страницы остаются прежними.

## Проверки в PR

- Локально прошли 117 тестов Django с PostgreSQL и Redis, 24 сценария Playwright на Chrome с собранным Next.js и шесть тестов Caddy 2.11.9. Проверены сценарии симулятора, микрофона, SSE и MP3 с имитацией провайдеров. Платных вызовов не было.
- Тест Caddy с временной локальной CA проверяет mTLS, обход через несовпадающий SNI/Host, публичный status, подстановку токена, очистку заголовков IP, CORS, предел тела, SSE и WebSocket. Установку локальной CA в браузер тест не требует. [Тест Edge](../../infra/test_edge_pilot.py)
- Тесты Django проверяют закрытие голосовых маршрутов, квоту, недоступность Redis и совместимость при выключенном пилоте. CI валидирует direct вместе с release-конфигурацией.
- Аудит зависимостей потребовал обновить транзитивный cross-spawn в lock-файле. [Адвизори GHSA](https://github.com/advisories/GHSA-ghv9-86vm-4v8m)
- Реальный браузер из Якутска через mTLS и живые AI-провайдеры остаются проверками согласованного пилота.

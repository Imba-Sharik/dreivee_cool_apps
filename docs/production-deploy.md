# Развёртывание Drivee Copilot на VPS

VPS `94.183.159.195` работает на Ubuntu 24.04 LTS. Caddy обслуживает Next.js на `https://drive-assist.ru`, REST на `https://api.drive-assist.ru/api/` и WebSocket на `wss://api.drive-assist.ru/ws/`. `www.drive-assist.ru` перенаправляется на основной домен с сохранением пути и строки запроса. Только Caddy публикует порты Compose.

## 1. Установите Docker и подготовьте SSH

Установите Docker Engine и Compose на чистой Ubuntu 24.04. Нужен Compose версии 2.24.4 или новее. Образы приложений собираются на `linux/amd64`, поэтому `uname -m` должен показать `x86_64`. При наличии Docker из другого источника проверьте конфликты пакетов перед переходом на официальный репозиторий. [Установка Docker на Ubuntu](https://docs.docker.com/engine/install/ubuntu/)

```bash
uname -m
sudo apt update
sudo apt install -y ca-certificates curl
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
sudo tee /etc/apt/sources.list.d/docker.sources >/dev/null <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: noble
Components: stable
Architectures: $(dpkg --print-architecture)
Signed-By: /etc/apt/keyrings/docker.asc
EOF
sudo apt update
sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
sudo docker compose version
```

Создайте отдельного пользователя для деплоя.

```bash
sudo adduser --disabled-password --gecos '' deploy
sudo usermod -aG docker deploy
sudo install -d -m 0700 -o deploy -g deploy /home/deploy/.ssh
sudo -iu deploy
umask 077
install -d -m 0700 "$HOME/drivee-copilot/config/origin" "$HOME/drivee-copilot/releases"
docker info --format '{{.ServerVersion}}'
```

Если `deploy` уже существует, используйте его и войдите заново после добавления в группу `docker`. Доступ к Docker даёт права уровня root на VPS. Разрешите вход по SSH на `22/tcp` и доступ к Caddy на `80/tcp` и `443/tcp` в сетевом экране провайдера. Для `80/443` можно ограничить источники [сетями Cloudflare](https://www.cloudflare.com/ips/) в экране провайдера. Публикация портов Docker может обходить правила UFW, которые фильтруют входящий трафик на VPS. [Docker и сетевые экраны](https://docs.docker.com/engine/network/packet-filtering-firewalls/)

На доверенном компьютере создайте выделенную пару ключей для GitHub Actions.

```bash
ssh-keygen -t ed25519 -f "$HOME/.ssh/drivee-gh-actions" -N '' -C drivee-github-actions
```

Добавьте содержимое `drivee-gh-actions.pub` в `/home/deploy/.ssh/authorized_keys` одной строкой с префиксом `restrict `. Файл должен принадлежать `deploy` и иметь режим `0600`. Получите публичный ключ SSH-сервера командой `sudo cat /etc/ssh/ssh_host_ed25519_key.pub` из доверенной консоли VPS. Для `known_hosts` составьте строку `94.183.159.195 ssh-ed25519 <публичная часть ключа сервера>`.

## 2. Подготовьте TLS для Cloudflare Full (strict)

От пользователя `deploy` создайте закрытый ключ и CSR на VPS.

```bash
umask 077
cd "$HOME/drivee-copilot/config/origin"
openssl req -new -newkey rsa:3072 -nodes \
  -subj '/CN=drive-assist.ru' \
  -addext 'subjectAltName=DNS:drive-assist.ru,DNS:www.drive-assist.ru,DNS:api.drive-assist.ru' \
  -keyout key.pem -out origin.csr
```

В Cloudflare откройте **SSL/TLS → Origin Server → Create Certificate**, выберите **Use my private key and CSR** и вставьте `origin.csr`. Включите все три имени в сертификат. Сохраните выданный PEM как `/home/deploy/drivee-copilot/config/origin/cert.pem` и выполните `chmod 600 cert.pem key.pem`. Проверьте имена и срок сертификата.

```bash
openssl x509 -in cert.pem -noout -dates -ext subjectAltName
```

Оставьте DNS-записи проксируемыми и выберите **SSL/TLS → Overview → Full (strict)**. Проверьте, что в Cloudflare разрешены WebSockets и правила кэша обходят `/api/` и `/ws/` на `api.drive-assist.ru`. Сертификат Origin CA доверен Cloudflare. Для прямой диагностики origin скачайте соответствующий корневой сертификат из документации Cloudflare и передайте его в `curl --cacert`. Запланируйте замену origin-сертификата до истечения срока. После замены PEM-файлов перезапустите Caddy. [Cloudflare Origin CA](https://developers.cloudflare.com/ssl/origin-configuration/origin-ca/) · [Full (strict)](https://developers.cloudflare.com/ssl/origin-configuration/ssl-modes/full-strict/) · [WebSockets](https://developers.cloudflare.com/network/websockets/)

## 3. Создайте конфигурацию и предоставьте доступ к GHCR

Один раз, до первого запуска PostgreSQL, создайте файл `/home/deploy/drivee-copilot/config/production.env`. Если файл уже существует, сохраните действующие значения. Изменение переменной `POSTGRES_PASSWORD` после инициализации тома требует отдельной ротации пароля роли в PostgreSQL.

```bash
cd "$HOME/drivee-copilot/config"
umask 077
(
  set -euo pipefail
  set -o noclobber
  pg_password=$(openssl rand -hex 32)
  django_key=$(openssl rand -hex 48)
  printf '%s\n' \
    'IMAGE_PREFIX=ghcr.io/nocardvansiegfried/dreivee_cool_apps' \
    "ORIGIN_TLS_DIR=$HOME/drivee-copilot/config/origin" \
    "POSTGRES_PASSWORD=$pg_password" \
    "DJANGO_SECRET_KEY=$django_key" > production.env
)
```

Если образы GHCR закрытые, войдите в реестр от имени `deploy` с GitHub-аккаунтом, которому разрешено читать оба пакета. Используйте отдельный classic PAT с `read:packages`. Сначала настройте Docker credential helper, если он доступен на сервере. При стандартном сохранении Docker ограничьте доступ к `~/.docker/config.json` режимом `0600`.

```bash
read -rp 'GitHub username: ' ghcr_user
read -rsp 'GHCR read:packages token: ' ghcr_token
printf '\n'
printf '%s' "$ghcr_token" | docker login ghcr.io -u "$ghcr_user" --password-stdin
unset ghcr_token
chmod 600 "$HOME/.docker/config.json"
```

Образы `dreivee_cool_apps-frontend` и `dreivee_cool_apps-backend` создаются при первой успешной публикации. Проверьте, что настройки организации и пакетов позволяют GitHub Actions публиковать их, а учётной записи VPS скачивать их. Для fork замените `IMAGE_PREFIX` на `ghcr.io/<owner>/<repo>` в нижнем регистре. [Аутентификация GHCR](https://docs.github.com/en/packages/working-with-a-github-packages-registry/working-with-the-container-registry)

## 4. Настройте GitHub Actions и запустите первый деплой

Создайте в репозитории окружение `production` и разрешите деплой из `master`. Добавьте секреты окружения.

| GitHub Secret | Значение |
| --- | --- |
| `VPS_SSH_PRIVATE_KEY` | Полное содержимое приватного ключа `drivee-gh-actions` |
| `VPS_SSH_KNOWN_HOSTS` | Проверенная строка `known_hosts` для `94.183.159.195` |

`GITHUB_TOKEN` создаётся GitHub на время выполнения workflow. Сертификат, ключ origin, пароль БД и ключ Django хранятся на VPS. Имя пользователя `deploy` и IP берутся из workflow. [Окружения GitHub Actions](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments)

Отправьте изменение в `master`. Workflow выполнит `npm audit`, сборку обоих образов, Django deployment checks и smoke-тесты production Compose с временным TLS-сертификатом. После успешных проверок он опубликует эти образы в GHCR под SHA коммита, по SSH передаст исходники этой ревизии и запустит `docker compose up --wait` на VPS. Затем повторит smoke-тесты по публичным HTTPS/WSS через Cloudflare. Повторный запуск job допустим. Если публикация прошла, а первый `pull` на VPS получил `denied`, предоставьте доступ к созданным пакетам и повторите job `deploy`.

## 5. Проверьте первый запуск и сохранность данных

Команды для пользователя `deploy` после успешного деплоя.

```bash
root="$HOME/drivee-copilot"
release=$(readlink -f "$root/current")
release_name=${release##*/}
export IMAGE_TAG=${release_name%%.*}
cd "$release"
compose=(docker compose --project-name drivee-copilot --env-file "$root/config/production.env"
  -f compose.yaml -f compose.production.yaml)
"${compose[@]}" ps
"${compose[@]}" exec -T backend python - < infra/smoke.py
```

Для диагностики origin с VPS после загрузки соответствующего корневого сертификата Cloudflare.

```bash
curl --noproxy '*' --fail --show-error \
  --cacert /path/to/cloudflare-origin-ca.pem \
  --resolve api.drive-assist.ru:443:127.0.0.1 \
  https://api.drive-assist.ru/api/health/
```

Диагностика контейнеров: `"${compose[@]}" logs --tail 100 caddy backend`. В именованных томах хранятся PostgreSQL, загруженные файлы, Redis AOF и состояние Caddy. Делайте резервные копии PostgreSQL и загрузок, а также отдельно защищайте конфигурацию и TLS-ключ. Перезапуск по политике `unless-stopped` срабатывает при завершении процесса и запуске Docker. Healthcheck отдельно сообщает о состоянии процесса и не инициирует перезапуск контейнера сам.

Если smoke-тест после обновления падает, job завершается ошибкой, а `current` остаётся на последней успешной ревизии. Обновлённые контейнеры могут быть уже запущены. Для диагностики возьмите каталог новой ревизии из `releases/`. Для отката выберите предыдущий каталог, укажите его SHA в `IMAGE_TAG` и выполните `"${compose[@]}" pull`, затем `"${compose[@]}" up -d --no-build --pull never --wait`. Используйте прежние образы только после проверки совместимости уже применённых миграций. При откате и обычном обслуживании сохраняйте тома.

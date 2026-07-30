# Развёртывание на VPS

Production-конфигурация запускает три контейнера:

- `web` — standalone-сервер Next.js на внутреннем порту `3000`;
- `server` — Socket.IO и игровая машина на внутреннем порту `3001`;
- `caddy` — публичные HTTPS/WSS-входы на портах `80` и `443`.

Порты приложений не публикуются напрямую. Caddy автоматически получает и
обновляет TLS-сертификаты, поэтому оба домена должны указывать на VPS и быть
доступны из интернета.

## 1. Подготовка VPS

Рекомендуемая конфигурация: Ubuntu 24.04, 1–2 vCPU, 2 ГБ RAM и 20 ГБ диска.
Установите Docker Engine и Docker Compose Plugin по официальной инструкции
Docker. В firewall разрешите входящие подключения:

- `22/tcp` — SSH;
- `80/tcp` — выпуск сертификата и перенаправление на HTTPS;
- `443/tcp` — HTTPS и WebSocket;
- `443/udp` — HTTP/3.

Не открывайте наружу порты `3000` и `3001`.

## 2. DNS

Создайте две A-записи, указывающие на публичный IPv4 VPS:

```text
mafia.example.com      → IP_VPS
api.mafia.example.com  → IP_VPS
```

Дождитесь обновления DNS перед первым запуском Caddy.

## 3. Переменные окружения

В корне проекта выполните:

```bash
cp deploy/.env.example deploy/.env
nano deploy/.env
```

Укажите реальные домены во всех четырёх значениях:

```dotenv
APP_DOMAIN=mafia.example.com
API_DOMAIN=api.mafia.example.com
APP_URL=https://mafia.example.com
SOCKET_URL=https://api.mafia.example.com
```

`APP_URL` передаётся backend как разрешённый CORS origin.
`APP_URL` и `SOCKET_URL` также встраиваются в браузерный код во время сборки
Next.js. После изменения адресов образ `web` необходимо пересобрать.

## 4. Аудиофайлы

До сборки проверьте, что в `apps/web/public/audio` находятся все OGG-файлы с
точными именами из `apps/web/public/audio/README.md`. Файлы копируются внутрь
образа `web`; после добавления или замены реплики этот образ нужно пересобрать.

## 5. Проверка и запуск

Проверьте итоговую конфигурацию:

```bash
docker compose --env-file deploy/.env -f compose.prod.yaml config
```

Соберите и запустите сервисы:

```bash
docker compose --env-file deploy/.env -f compose.prod.yaml up -d --build
```

Проверьте состояние:

```bash
docker compose --env-file deploy/.env -f compose.prod.yaml ps
docker compose --env-file deploy/.env -f compose.prod.yaml logs --tail=100
curl https://api.mafia.example.com/health
```

Health check должен вернуть JSON со значением `"status":"ok"`.

## 6. Обновление

Не обновляйте и не перезапускайте backend во время партии: комнаты пока
хранятся только в оперативной памяти.

```bash
git pull
docker compose --env-file deploy/.env -f compose.prod.yaml up -d --build
docker image prune -f
```

Последняя команда удаляет только неиспользуемые слои старых образов.

## Управление

Просмотр логов:

```bash
docker compose --env-file deploy/.env -f compose.prod.yaml logs -f
```

Перезапуск одного приложения:

```bash
docker compose --env-file deploy/.env -f compose.prod.yaml restart server
docker compose --env-file deploy/.env -f compose.prod.yaml restart web
```

Остановка:

```bash
docker compose --env-file deploy/.env -f compose.prod.yaml down
```

Не добавляйте `-v` к `down`, иначе будут удалены Docker volumes с
TLS-сертификатами Caddy.

## Временный запуск по IP без домена

Пока DNS делегируется, приложение можно открыть по публичному IPv4 VPS через
обычный HTTP. Скопируйте отдельный шаблон:

```bash
cp deploy/.env.ip.example deploy/.env.ip
nano deploy/.env.ip
```

Замените только `VPS_IP`:

```dotenv
VPS_IP=203.0.113.10
APP_URL=http://${VPS_IP}
SOCKET_URL=http://${VPS_IP}
CADDYFILE=./deploy/Caddyfile.ip
```

Проверьте и запустите временную конфигурацию:

```bash
docker compose --env-file deploy/.env.ip -f compose.prod.yaml config
docker compose --env-file deploy/.env.ip -f compose.prod.yaml up -d --build
```

Приложение будет доступно по адресу `http://IP_VPS`. Socket.IO использует тот
же адрес и проксируется через путь `/socket.io/`. Порт `3001` открывать наружу
не нужно.

В HTTP-режиме недоступны браузерные API, требующие защищённого контекста,
включая Screen Wake Lock. Этот режим предназначен только для временного
тестирования.

Когда DNS-записи начнут указывать на VPS, переключитесь на доменную
конфигурацию:

```bash
docker compose --env-file deploy/.env -f compose.prod.yaml up -d --build
```

Образ `web` пересоберётся с HTTPS-адресами, а Caddy автоматически получит
сертификаты. Удалять контейнеры или volumes вручную не требуется.

## Важное ограничение

`restart: unless-stopped` автоматически поднимает процессы после сбоя или
перезагрузки VPS, но активная комната при перезапуске `server` будет потеряна.
Для восстановления партий после рестартов потребуется внешнее постоянное
хранилище состояния.

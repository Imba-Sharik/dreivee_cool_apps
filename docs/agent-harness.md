# Drivee Agent Harness

**Водитель говорит → помощник понимает и действует → водитель слышит ответ.**

```mermaid
flowchart TD
    Voice["Голос водителя<br/>Браузер записывает микрофон"]
    Whisper["Groq Whisper<br/>Переводит голос в текст"]
    Sound["Готовый MP3 или Fish Audio<br/>Озвучивает ответ"]
    Driver["Голосовой ответ водителю"]

    subgraph Harness["Drivee Agent Harness · Django / Python"]
        Understand["Понимает команду<br/>Локально или через OpenAI"]
        subgraph Blocks["Что использует помощник"]
            direction LR
            subgraph Left[" "]
                direction TB
                Context["Контекст смены"]
                Memory["Память"]
                ReAct["Локальный подбор и выбор через OpenAI"]
                Context ~~~ Memory ~~~ ReAct
            end
            subgraph Right[" "]
                direction TB
                Tools["Инструменты"]
                Safety["Правила безопасности"]
                Logs["Логирование"]
                Tools ~~~ Safety ~~~ Logs
            end
        end
        Act["Проверяет и выполняет действие"]
        Understand --> Blocks --> Act
    end

    Voice --> Whisper --> Harness --> Sound --> Driver
    style Harness fill:#152018,stroke:#68aa6a,color:#f4fff4
    style Left fill:transparent,stroke:transparent
    style Right fill:transparent,stroke:transparent
```

## Компоненты

Браузер записывает микрофон через [useVoiceInput](../frontend/app/use-voice-input.ts#L30). После [запроса на распознавание](../frontend/app/voice-recorder.tsx#L138) он отправляет транскрипт в [обработчик ответа](../backend/voice/views.py#L193).

| Блок | Роль в демосайте | Код |
| --- | --- | --- |
| Контекст смены | Собирает этап поездки, доступные заявки, выбранный заказ, цену, черновик, режим заработка и выбор на карте. При общем запросе к модели Django добавляет правила из `system.md`. Для сложного подбора заказа действует своя инструкция. | [harness.py](../backend/voice/harness.py#L34), [demo_intent.py](../backend/voice/demo_intent.py), [system.md](../backend/voice/prompts/system.md) |
| Инструменты | `orders` — подбор, приём, отказ и ставка. `trip` — этапы поездки и оценка. `messages` — пассажир и поддержка. `earnings` — настройки автооткликов. `demand` — спрос, заработок по часам, события и выезд в район. | [driver_tools.py](../backend/voice/driver_tools.py#L16) |
| Память | PostgreSQL хранит состояние демопоездки, настройки и последний результат команды. Чат держит историю в браузере и отправляет до 50 успешных пар реплик. Результаты инструментов ReAct добавляются к текущему запросу модели. | [models.py](../backend/voice/models.py#L4), [driver-chat.tsx](../frontend/app/driver-chat.tsx#L36), [harness.py](../backend/voice/harness.py#L49) |
| Правила безопасности | Django проверяет имя инструмента и аргументы, состояние заявки или поездки и повтор команды. Сообщение из черновика отправляется после подтверждения. | [driver_tools.py](../backend/voice/driver_tools.py#L82), [demo_api.py](../backend/voice/demo_api.py#L141), [demo_ride.py](../backend/voice/demo_ride.py) |
| Подбор заказа | Django выбирает лучшую заявку по рублям за час для типового запроса. Для нестандартного условия отправляет подходящие заявки и ограничения водителя в одном запросе OpenAI и проверяет ответ. Отдельный цикл Harness по-прежнему обрабатывает структурированные вызовы инструментов общего диалога. | [demo_intent.py](../backend/voice/demo_intent.py), [harness.py](../backend/voice/harness.py) |
| Логирование | `request_id` связывает путь обработки с замерами распознавания, подготовки ответа и начала звука. Поле `audio_source` показывает готовую запись или синтез. | [Журнал задержек](api-integration.md#диагностика-задержки-голосовых-команд) |

## Две команды на демо

- **«Ставь 500».** Если заказ уже выбран, локальный разбор формирует команду со ставкой 500 ₽. Django применяет её и возвращает результат. В браузере звучит готовая запись при точном совпадении с ответом, иначе используется Fish Audio.
- **«Найди выгодный заказ по пути в Сайсары».** Django отбирает заявки по положению машины и условиям водителя и запоминает лучшую по рублям за час с учётом подачи. Если водитель добавит «только с подачей до семи минут», модель получит фразу, подходящие заявки и условия одним запросом.

[Контракт API и озвучка](api-integration.md) · [Архитектура MVP](architecture.md)

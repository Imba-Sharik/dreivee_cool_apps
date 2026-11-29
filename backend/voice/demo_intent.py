import json
import logging
import os
import re

from openai import APIError, OpenAI

from . import demand, earnings, harness
from .demo_ride import ORDERS
from .llm_service import AssistantUnavailable, REPLY_FORMAT, system_instructions


def normalize(text):
    return " ".join(re.findall(r"[а-яёa-z0-9]+", text.lower().replace("ё", "е")))


ALIASES = {
    "market": {"анна", "анну", "анны", "у туймаады", "у тц туймаада", "туймаада", "первый"},
    "theatre": {"иван", "ивана", "ивану", "у театра", "театр", "второй"},
}
PHRASES = {
    "recommend": ("какой заказ лучше", "какой лучше", "посоветуй заказ", "рекомендуй заказ"),
    "arrive": ("я на месте", "я приехал", "я подъехал", "отметь прибытие"),
    "start": ("начинай поездку", "начать поездку", "начни поездку", "поехали"),
    "finish": ("заверши поездку", "завершить поездку", "закончить поездку", "закончи поездку"),
    "skip_rating": ("пропусти оценку", "пропустить оценку", "без оценки"),
    "meeting": ("где встречаемся", "куда подавать машину", "где место встречи"),
    "destination": ("куда ехать", "куда едем"),
    "draft_passenger": ("сообщить пассажиру что я на месте", "скажи пассажиру что я на месте"),
    "draft_support": ("свяжись с поддержкой", "напиши в поддержку"),
    "confirm": ("да отправь", "отправь", "отправить", "подтверждаю"),
    "cancel": ("отмена", "отмени", "не отправляй"),
}
EXACT = {phrase: action for action, phrases in PHRASES.items() for phrase in phrases}
NUMBERS = {"одну": 1, "один": 1, "две": 2, "два": 2, "три": 3, "четыре": 4, "пять": 5,
           "пятьсот": 500, "шестьсот": 600}


def named_order(label):
    return next((key for key, aliases in ALIASES.items() if label in aliases), None)


def local_intent(text, state):
    phrase = normalize(text)
    map_command = demand.local_intent(phrase, state)
    if map_command:
        return map_command
    if "?" not in text or earnings.START.match(phrase) or earnings.STOP.fullmatch(phrase) or earnings.STATUS.fullmatch(phrase):
        mode_command = earnings.earnings_intent(phrase, state)
        if mode_command:
            return mode_command
    if phrase in EXACT and ("?" not in text or EXACT[phrase] in ("recommend", "meeting", "destination")):
        if EXACT[phrase] == "draft_passenger" and state["order"]:
            meeting = ORDERS[state["order"]]["meeting"]
            return {"action": "draft_passenger", "text": f"Здравствуйте! Я на месте. {meeting}."}
        return {"action": EXACT[phrase]}
    if "?" in text and not state["draft"]:
        return None
    if state["draft"] and phrase in ("да", "нет"):
        return {"action": "confirm" if phrase == "да" else "cancel"}
    if state["draft"] and not state["draft"]["text"]:
        return {"action": "draft_" + state["draft"]["recipient"], "text": text}
    if phrase in ("свяжись с пассажиром", "напиши пассажиру"):
        return {"action": "draft_passenger"}
    if state["pending"] and named_order(phrase):
        return {**state["pending"], "order": named_order(phrase)}
    if phrase == "пропусти" and state["stage"] == "completed":
        return {"action": "skip_rating"}
    match = re.fullmatch(r"(?:поставь )?(\w+)(?: звезд[уыа]?| из пяти| из 5)?", phrase)
    if state["stage"] == "completed" and match:
        token = match[1]
        value = int(token) if token.isdecimal() and len(token) < 6 else NUMBERS.get(token)
        if value is not None:
            return {"action": "rate", "value": value}
    match = re.fullmatch(r"(бери|возьми|прими|принять|откликнись|отклони|пропусти)(?: (?:на )?(?:эту |этот )?(?:заказ|заявку)(?: по пути)?)?(?: (.+))?", phrase)
    if match:
        label = match[2]
        if not label or label in ("его", "этот") or named_order(label):
            return {"action": "decline" if match[1] in ("отклони", "пропусти") else "accept",
                    "order": named_order(label)}
    match = re.fullmatch(r"(?:ставь|поставь|предложи) (?:ставку )?(?:(ивану|анне) )?(\d{1,6}|пятьсот|шестьсот)(?: руб(?:лей|ля)?)?", phrase)
    if match:
        return {"action": "bid", "order": {"ивану": "theatre", "анне": "market"}.get(match[1]),
                "value": int(match[2]) if match[2].isdigit() else NUMBERS[match[2]]}
    match = re.fullmatch(r"(?:напиши|скажи|спроси)\s+(пассажиру|у пассажира|в поддержку)[,:]?\s+(.+)", text.strip(), re.I)
    if match:
        return {"action": "draft_support" if match[1].lower() == "в поддержку" else "draft_passenger",
                "text": match[2]}
    return None


SPEECH_FIRST_FORMAT = {
    **REPLY_FORMAT,
    "schema": {
        **REPLY_FORMAT["schema"],
        "properties": {key: {"type": "string"} for key in ("tts_text", "text")},
        "required": ["tts_text", "text"],
    },
}


def first_phrase(output):
    field = re.match(r'^\s*\{\s*"tts_text"\s*:\s*', output)
    if not field:
        return None
    raw = output[field.end():]
    try:
        speech, _ = json.JSONDecoder().raw_decode(raw)
    except ValueError:
        # Decode only a complete JSON string prefix. A delta may end inside an escape.
        boundary = re.search(r'[.!?…](?=\s)', raw)
        if not boundary:
            return None
        try:
            speech = json.loads(raw[:boundary.end()] + '"')
        except ValueError:
            return None
    if isinstance(speech, str) and speech.strip():
        return re.split(r'(?<=[.!?…])\s+', speech.strip(), maxsplit=1)[0]


def stream_reply(client, options):
    output = ""
    sent = False
    with client.responses.create(**options, stream=True) as events:
        for event in events:
            if event.type == "response.output_text.delta" and not sent:
                output += event.delta
                phrase = first_phrase(output)
                if phrase:
                    sent = True
                    yield "speech", {"text": phrase}
            elif event.type == "response.completed":
                return event.response
    raise AssistantUnavailable()


def interpret(text, state, history, streaming, request_id):
    cmd = local_intent(text, state)
    logging.getLogger("voice.timing").info("voice_route request_id=%s path=%s", request_id, cmd["action"] if cmd else "openai")
    if cmd:
        return cmd, None
    model = os.getenv("OPENAI_MODEL")
    if not model or not os.getenv("OPENAI_API_KEY"):
        raise AssistantUnavailable()
    context = harness.shift_context(state)
    instructions = system_instructions() + (
        "\nПонимай команды и вопросы водителя. Для явной команды вызови соответствующий инструмент. "
        "Для вопросов о том, как выполнить действие, или при отрицании отвечай словами. "
        "Если неизвестен адресат, сумма или действие, задай уточнение. "
        "В этом симуляторе есть режим заработка: помощница сама откликается, торгуется и пропускает заказы. "
        "Просьбу запустить его, в том числе вежливую или косвенную, исполняй через earnings_configure; "
        "остановку — через earnings_stop. При неподдерживаемом условии используй earnings_clarify. "
        "Вопрос о наличии или состоянии режима — earnings_status, без включения. "
        "Для спроса сейчас или через полчаса используй demand_forecast, для показа района demand_show. "
        "Для вопросов о скором окончании мероприятий и заказах у выхода вызови demand_events. "
        "Для вопроса, когда и где выгоднее работать по истории заработка, используй demand_plan. "
        "День и час передавай только если их указал водитель, иначе сервер сравнит всю неделю. "
        "Для команды ехать в район используй demand_depart. Если водитель сказал «туда», district=null: "
        "сервер сам подставит выбор карты. Вопрос о выгодном районе сам по себе не запускает маршрут. "
        "Команду отменить маршрут в район выполняй через demand_cancel_route. Заявка по пути — enroute_order; "
        "для пропуска, отклика и ставки используй обычные инструменты заказов. "
        "Не приписывай водителю выбор первого заказа. Его/этот относится к focus. "
        "Для вопроса о лучшем заказе используй orders_recommend. Не подтверждай действие самостоятельно. "
        "Состояние демо и справочник: " + json.dumps([context, ORDERS], ensure_ascii=False)
    )
    try:
        if streaming:
            instructions += "\nДля голосового режима заполни сначала tts_text, затем text."
        with OpenAI(timeout=10, max_retries=0) as client:
            def request(messages, tools):
                options = dict(model=model, instructions=instructions, input=messages, tools=tools,
                    text={"format": SPEECH_FIRST_FORMAT if streaming else REPLY_FORMAT},
                    parallel_tool_calls=False, max_output_tokens=650 if streaming else 300, store=False)
                if harness.OBSERVATION_TOOLS:
                    options["include"] = ["reasoning.encrypted_content"]
                # Intermediate observation turns may contain text before a tool call.
                if streaming and (not harness.OBSERVATION_TOOLS or not tools):
                    return (yield from stream_reply(client, options))
                return client.responses.create(**options)

            return (yield from harness.run_turn(
                request, harness.dialogue_input(history, text), context,
                harness.OBSERVATION_TOOLS,
            ))
    except (APIError, OSError, ValueError) as exc:
        raise AssistantUnavailable() from exc

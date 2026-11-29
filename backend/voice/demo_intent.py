import json
import os
import re

from openai import APIError, OpenAI

from .demo_ride import ACTIONS, ORDERS
from .llm_service import AssistantUnavailable, REPLY_FORMAT, parse_reply, system_instructions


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
    match = re.fullmatch(r"(бери|возьми|прими|принять|отклони|пропусти)(?: заказ)?(?: (.+))?", phrase)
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


TOOL = {
    "type": "function", "name": "ride_command", "strict": True,
    "description": "Запросить явное действие водителя или посмотреть рекомендацию и маршрут.",
    "parameters": {
        "type": "object", "additionalProperties": False,
        "properties": {
            "action": {"type": "string", "enum": list(ACTIONS)},
            "order": {"type": ["string", "null"], "enum": [*ORDERS, None]},
            "value": {"type": ["integer", "null"], "description": "Сумма ставки или оценка 1–5."},
            "text": {"type": ["string", "null"], "description": "Текст для указанного получателя."},
        }, "required": ["action", "order", "value", "text"],
    },
}


def interpret(text, state, history):
    cmd = local_intent(text, state)
    if cmd:
        return cmd, None
    model = os.getenv("OPENAI_MODEL")
    if not model or not os.getenv("OPENAI_API_KEY"):
        raise AssistantUnavailable()
    context = {key: state[key] for key in ("stage", "visible", "order", "focus", "pending", "draft", "price")}
    instructions = system_instructions() + (
        "\nПонимай команды и вопросы водителя. Для явной команды вызови ride_command. "
        "Для вопросов о том, как выполнить действие, или при отрицании отвечай словами. "
        "Если неизвестен адресат, сумма или действие, задай уточнение. "
        "Не приписывай водителю выбор первого заказа. Его/этот относится к focus. "
        "Для вопроса о лучшем заказе используй recommend. Не подтверждай действие самостоятельно. "
        "Состояние демо и справочник: " + json.dumps([context, ORDERS], ensure_ascii=False)
    )
    try:
        with OpenAI(timeout=10, max_retries=0) as client:
            response = client.responses.create(model=model, instructions=instructions,
                input=[*history, {"role": "user", "content": text}], tools=[TOOL],
                text={"format": REPLY_FORMAT}, parallel_tool_calls=False, max_output_tokens=300, store=False)
        if response.status != "completed":
            raise AssistantUnavailable()
        for item in response.output:
            if item.type == "function_call" and item.name == "ride_command":
                cmd = json.loads(item.arguments)
                if isinstance(cmd, dict) and cmd.get("action") in ACTIONS:
                    return cmd, None
                raise AssistantUnavailable()
        if response.output_text.strip():
            return None, parse_reply(response.output_text)
    except (APIError, OSError, ValueError) as exc:
        raise AssistantUnavailable() from exc
    raise AssistantUnavailable()

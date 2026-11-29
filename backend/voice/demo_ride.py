"""Transitions for the two demo orders. All input channels use apply_command."""
import time

ORDERS = {
    "market": dict(passenger="Анна", pickup="ТЦ «Туймаада»", destination="Площадь Ленина",
                   fare=500, pickup_minutes=4, trip_minutes=9, meeting="У главного входа в ТЦ «Туймаада»"),
    "theatre": dict(passenger="Иван", pickup="Театр оперы и балета", destination="Автовокзал",
                    fare=620, pickup_minutes=6, trip_minutes=14, meeting="У главного входа в театр"),
}
ACTIONS = ("recommend", "accept", "decline", "bid", "arrive", "start", "finish", "rate",
           "skip_rating", "meeting", "destination", "draft_passenger", "draft_support",
           "confirm", "cancel")
ACTIVE = ("pickup", "waiting", "trip")


def initial_state():
    return dict(stage="offer", visible=list(ORDERS), order=None, price=0, ratings={},
                messages=[], support=[], draft=None, focus=None, pending=None)


def message(text):
    return {"text": text, "time": time.time_ns() // 1_000_000}


def apply_command(state, cmd):
    action = cmd["action"]
    stage = state["stage"]
    visible = state["visible"]
    current = state["order"]
    order = ORDERS.get(current, {})
    value = cmd.get("value")
    if action == "restore" and stage == "offer" and not visible:
        state.update(initial_state())
        return "Демозаказы снова доступны."
    if action == "recommend" and stage == "offer":
        if not visible:
            return "Пока нет доступных заказов."
        target = max(visible, key=lambda key: ORDERS[key]["fare"] / (
            ORDERS[key]["pickup_minutes"] + ORDERS[key]["trip_minutes"]))
        state.update(focus=target, pending=None)
        item = ORDERS[target]
        minutes = item["pickup_minutes"] + item["trip_minutes"]
        return f'Советую заказ у {item["pickup"]}. {item["fare"]} рублей за {minutes} минут с подачей.'
    if action in ("accept", "decline", "bid") and stage == "offer":
        target = cmd.get("order") or state["focus"]
        if not visible:
            return "Пока нет доступных заказов."
        if not target and len(visible) == 1:
            target = visible[0]
        if not target:
            state["pending"] = cmd
            return "Какой заказ: у Туймаады или у театра?"
        if target not in visible:
            return "Этот заказ уже недоступен."
        state["pending"] = None
        if action == "decline":
            visible.remove(target)
            state["focus"] = None
            return "Заказ отклонён."
        if action == "bid" and (type(value) is not int or not 1 <= value <= 100000):
            return "Назови ставку от 1 до 100000 рублей."
        item = ORDERS[target]
        price = value if action == "bid" else item["fare"]
        state.update(stage="pickup", order=target, focus=target, price=price, messages=[], draft=None)
        return f'Заказ принят за {price} рублей. Подача: {item["pickup"]}.'
    if cmd.get("order") and cmd["order"] != current:
        return "Команда относится к другому заказу."
    if action == "arrive" and stage == "pickup":
        state["stage"] = "waiting"
        return "Прибытие отмечено. Ожидаем пассажира."
    if action == "start" and stage == "waiting":
        state["stage"] = "trip"
        return f'Поездка началась. Едем: {order["destination"]}.'
    if action == "finish" and stage == "trip":
        state.update(stage="completed", draft=None)
        visible.remove(current)
        return "Поездка завершена. Сколько звёзд поставить пассажиру?"
    if action in ("rate", "skip_rating") and stage == "completed":
        if action == "rate":
            if type(value) is not int or not 1 <= value <= 5:
                return "Сколько звёзд поставишь? Можно от одной до пяти."
            state["ratings"][current] = value
        state.update(stage="offer", order=None, focus=None, messages=[], draft=None, price=0)
        return f"Оценка сохранена: {value} из пяти." if action == "rate" else "Оценка пропущена."
    if stage in ACTIVE:
        if action in ("meeting", "destination"):
            return order[action] + "."
        if action in ("draft_support", "draft_passenger", "send_passenger"):
            recipient = "support" if action == "draft_support" else "passenger"
            body = (cmd.get("text") or "").strip()
            if len(body) > 500:
                return "Сократи сообщение до 500 символов."
            if action == "send_passenger":
                if not body:
                    return "Что хочешь передать пассажиру?"
                state["messages"].append(message(body))
                return "Сообщение отправлено в демо."
            state["draft"] = {"recipient": recipient, "text": body}
            if not body:
                return "Что передать поддержке?" if recipient == "support" else "Что передать пассажиру?"
            name = "Поддержка" if recipient == "support" else order["passenger"]
            return f"Получатель: {name}. «{body}». Отправить?"
        if action == "confirm" and state["draft"] and state["draft"]["text"]:
            draft = state["draft"]
            key = "support" if draft["recipient"] == "support" else "messages"
            state[key].append(message(draft["text"]))
            state["draft"] = None
            return f'Сообщение отправлено в демо: «{draft["text"]}»'
    if action == "cancel":
        state.update(draft=None, pending=None)
        return "Отменено."
    return "На этом этапе команда недоступна."

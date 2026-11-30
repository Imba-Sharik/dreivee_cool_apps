"""Driver-authorized automatic replies in the two-order simulator."""
import re
from . import work_area


def initial_mode():
    return dict(enabled=False, configuring=False, min_fare=None, max_pickup=None, work_area=None, home_direction=None, offer=None)


MODE = r"(?:режим (?:заработка|заработок)|авто ?отклики)"
PREFIX = r"(?:(?:можешь|давай|пожалуйста) )?"
STOP = re.compile(rf"{PREFIX}(?:выключи|выключить|отключи|отключить|останови|остановить|заверши|стоп) (?:мне )?{MODE}(?: пожалуйста)?")
START = re.compile(rf"{PREFIX}(?:включи|включить|запусти|запустить|активируй) (?:(?:пожалуйста|мне) )?{MODE}\b(?: пожалуйста\b)?")
STATUS = re.compile(rf"(?:(?:есть ли|есть|у тебя есть|есть ли у тебя|как включить) {MODE}|{MODE} (?:включен|работает))")
WORDS = {
    "одной": 1, "одну": 1, "двух": 2, "две": 2, "трех": 3, "три": 3,
    "четырех": 4, "четыре": 4, "пяти": 5, "пять": 5, "шести": 6, "шесть": 6,
    "семи": 7, "семь": 7, "восьми": 8, "восемь": 8, "девяти": 9, "девять": 9,
    "десяти": 10, "десять": 10, "двадцать": 20, "тридцать": 30, "сорок": 40,
    "пятьдесят": 50, "пятидесяти": 50, "шестьдесят": 60, "семьдесят": 70,
    "восемьдесят": 80, "девяносто": 90, "сто": 100, "двести": 200, "триста": 300,
    "четыреста": 400, "пятьсот": 500, "пятисот": 500, "шестьсот": 600,
    "шестисот": 600, "семьсот": 700, "восемьсот": 800, "девятьсот": 900, "тысячи": 1000,
}
FARE = re.compile(r"(?:(?:заказы?|ставка|цена|цена поездки) )?(?:от|не ниже|не дешевле|минимум) (\d+)(?: руб\w*)?")
PICKUP = re.compile(r"(?:(?:с )?подач\w* )(?:до|не более|не дольше|максимум) (\d+)(?: мин\w*)?")


def earnings_intent(phrase, state):
    if STATUS.fullmatch(phrase):
        return {"action": "earnings_status"}
    if STOP.fullmatch(phrase):
        return {"action": "earnings_stop"}
    mode = state.get("earnings") or initial_mode()
    suggestion = mode.get("suggested_fare")
    if suggestion and mode["configuring"]:
        if phrase in ("да", "давай", "подходит", "да подходит", "согласен", "согласна", "хорошо", "оставь так"):
            return {"action": "earnings_configure", "min_fare": suggestion}
        if phrase in ("нет", "отмена", "отмени"):
            return {"action": "earnings_stop"}
        phrase = phrase.removeprefix("нет ").removeprefix("давай ")
        if phrase.split() and (phrase.split()[0].isdigit() or phrase.split()[0] in WORDS):
            phrase = "от " + phrase
    start = START.match(phrase)
    location = phrase.startswith(("работаю только", "работаем только", "бери заказы только")) or bool(work_area.TOWARD.match(phrase))
    if not start and not (mode["enabled"] or mode["configuring"] or location):
        return None
    conditions = phrase[start.end():].strip().removeprefix("и ") if start else phrase
    if conditions == "сними ограничение по району":
        return {"action": "earnings_configure", "work_area": None, "home_direction": None}
    if not start and not location and not re.match(r"(?:заказ|ставка|цена|от |минимум |не ниже|не дешевле|(?:с )?подач)", conditions):
        return None
    # Consume the entire instruction so an unsupported extra restriction cannot be lost.
    words = conditions.split()
    numbers = []
    i = 0
    while i < len(words):
        if words[i] in WORDS:
            value = last = WORDS[words[i]]
            i += 1
            while i < len(words) and words[i] in WORDS:
                following = WORDS[words[i]]
                if not (last >= 100 and following < 100 or last >= 20 and following < 10):
                    break
                last = following
                value += last
                i += 1
            numbers.append(str(value))
        else:
            numbers.append(words[i])
            i += 1
    rest = " ".join(numbers)
    cmd = {"action": "earnings_configure"}
    while rest:
        area = work_area.WITHIN.match(rest)
        direction = work_area.TOWARD.match(rest)
        geo = area or direction
        if geo:
            district = work_area.NAMES.get(geo[1])
            if not district or "work_area" in cmd or "home_direction" in cmd:
                return {"action": "earnings_clarify"}
            cmd["work_area" if area else "home_direction"] = district
            rest = rest[geo.end():].strip().removeprefix("и ")
            continue
        for field, pattern, limit in (("min_fare", FARE, 100000), ("max_pickup", PICKUP, 120)):
            match = pattern.match(rest)
            if match and len(match[1]) <= 6 and 0 < int(match[1]) <= limit and field not in cmd:
                cmd[field] = int(match[1])
                rest = rest[match.end():].strip()
                rest = rest.removeprefix("и ")
                break
        else:
            return {"action": "earnings_clarify"}
    return cmd


def configure(mode, cmd, available, origin):
    if cmd["action"] == "earnings_stop":
        mode.update(enabled=False, configuring=False, suggested_fare=None)
        return "Автоотклики выключены."
    limits = {key: cmd[key] for key in ("min_fare", "max_pickup") if key in cmd}
    if cmd["action"] == "earnings_clarify":
        mode.update(enabled=False, configuring=True, suggested_fare=None)
        return "Автоотклики на паузе. Назовите минимальную цену или время подачи."
    mode.update(limits)
    if "work_area" in cmd or "home_direction" in cmd:
        mode.update(work_area=cmd.get("work_area"), home_direction=cmd.get("home_direction"))
    location = work_area.describe(mode)
    prefix = location + " " if location else ""
    if not mode["enabled"] and "min_fare" not in limits:
        eligible = [item.get("suggested_fare", item["counter_limit"]) for item in available
                    if work_area.matches(mode, item, origin)
                    and (not mode["max_pickup"] or item["pickup_minutes"] <= mode["max_pickup"])]
        saved = mode["min_fare"]
        suggested = saved or min(eligible, default=550)
        mode.update(configuring=True, suggested_fare=suggested)
        if saved:
            return prefix + f"Оставим прежний минимум {saved} рублей? Можно назвать другую сумму."
        return prefix + f"От какой суммы брать заказы? Советую от {suggested} рублей. Подходит?"
    mode.update(enabled=True, configuring=False, suggested_fare=None)
    summary = []
    if mode["min_fare"]:
        summary.append(f'от {mode["min_fare"]} рублей')
    if mode["max_pickup"]:
        summary.append(f'подача до {mode["max_pickup"]} мин')
    return ("Режим заработка включён. " + ", ".join(summary).capitalize() + ". " + location).strip()


def advance(state, orders, order_id=None, origin=work_area.DRIVER_START):
    mode = state["earnings"]
    visible = state["visible"]
    if state["stage"] != "offer":
        return ""
    offer = mode["offer"]
    if offer:
        # A submitted reply gets a separate simulated passenger confirmation.
        target, price = offer["order"], offer["price"]
        mode["offer"] = None
        if target not in orders or (target not in visible and "replay" not in state):
            return "Заказ уже недоступен."
        if "replay" in state:
            item = orders[target]
            # Simulated willingness to pay. The case data includes no passenger response.
            limit = max(item["suggested_fare"], (item["fare"] * 115 + 999) // 1000 * 10)
            if price > limit:
                if target in visible:
                    visible.remove(target)
                state["focus"] = None
                return f"Пассажир отказался от ставки {price} ₽."
        state.update(stage="pickup", order=target, focus=target, pending=None, draft=None, price=price, messages=[])
        return f'Пассажир подтвердил. Подача — {orders[target]["pickup"]}.'
    if not mode["enabled"] or not visible or (order_id and order_id not in visible):
        return ""
    target = order_id or visible[0]
    item = orders[target]
    if not work_area.matches(mode, item, origin):
        visible.remove(target)
        state.update(focus=None, pending=None)
        return ""
    price = max(item["fare"], mode["min_fare"] or 0)
    if mode["max_pickup"] and item["pickup_minutes"] > mode["max_pickup"]:
        reason = "долгая подача"
    elif price > item["counter_limit"]:
        reason = "цена ниже вашего минимума"
    else:
        mode["offer"] = {"order": target, "price": price}
        verb = "Откликнулась за" if price == item["fare"] else "Предложила"
        return f"{verb} {price} рублей. Ждём пассажира."
    visible.remove(target)
    state.update(focus=None, pending=None)
    if mode.get("work_area") or mode.get("home_direction"):
        return ""
    return f'Пропускаю: {item["pickup"]}, {reason}.'

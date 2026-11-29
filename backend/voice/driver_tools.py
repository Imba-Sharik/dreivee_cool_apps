"""Named model tools grouped by driver task. Each maps to an existing demo action."""
from dataclasses import dataclass

from .demo_ride import ORDERS
from .llm_service import AssistantUnavailable


@dataclass(frozen=True)
class DriverTool:
    action: str
    description: str
    fields: tuple[str, ...] = ()


TOOL_GROUPS = {
    "orders": (
        DriverTool("recommend", "Сравнить доступные заказы и запомнить рекомендованный."),
        DriverTool("accept", "Принять выбранный заказ по команде водителя.", ("order",)),
        DriverTool("decline", "Отклонить выбранный заказ.", ("order",)),
        DriverTool("bid", "Предложить указанную водителем сумму в рублях.", ("order", "value")),
    ),
    "trip": (
        DriverTool("arrive", "Отметить прибытие к пассажиру.", ("order",)),
        DriverTool("start", "Начать поездку с пассажиром.", ("order",)),
        DriverTool("finish", "Завершить активную поездку.", ("order",)),
        DriverTool("rate", "Поставить пассажиру оценку от 1 до 5.", ("order", "value")),
        DriverTool("skip_rating", "Пропустить оценку пассажира.", ("order",)),
        DriverTool("meeting", "Узнать место встречи с пассажиром.", ("order",)),
        DriverTool("destination", "Узнать пункт назначения поездки.", ("order",)),
    ),
    "messages": (
        DriverTool("draft_passenger", "Подготовить черновик сообщения пассажиру.", ("order", "text")),
        DriverTool("draft_support", "Подготовить черновик сообщения поддержке.", ("order", "text")),
        DriverTool("confirm", "Отправить текущий черновик после явного подтверждения.", ("order",)),
        DriverTool("cancel", "Отменить черновик сообщения или ожидающее уточнение заказа."),
    ),
    # Анализ заработка: будущая группа для чтения статистики смены.
    # "earnings": (DriverTool("analyze", "Проанализировать заработок за смену."),),
    # Прогнозирование спроса: будущая группа для чтения прогноза по районам.
    # "demand": (DriverTool("forecast", "Оценить ожидаемый спрос по районам."),),
}

TOOLS_BY_NAME = {f"{group}_{tool.action}": tool
                 for group, tools in TOOL_GROUPS.items() for tool in tools}
ACTIONS = tuple(tool.action for tool in TOOLS_BY_NAME.values())

PARAMETERS = {
    "order": {"type": ["string", "null"], "enum": [*ORDERS, None],
              "description": "ID указанного заказа. Если заказ не назван, передай null."},
    "value": {"type": "integer"},
    "text": {"type": ["string", "null"], "description": "Текст сообщения, если водитель его продиктовал."},
}
COMMAND_SCHEMAS = [
    {"type": "function", "name": name, "description": tool.description, "strict": True,
     "parameters": {"type": "object", "additionalProperties": False, "required": list(tool.fields),
                    "properties": {field: PARAMETERS[field] for field in tool.fields}}}
    for name, tool in TOOLS_BY_NAME.items()
]


def command_from_tool(tool, arguments):
    if not isinstance(arguments, dict) or arguments.keys() != set(tool.fields):
        raise AssistantUnavailable("Invalid driver tool arguments")
    order = arguments.get("order")
    if order is not None and (not isinstance(order, str) or order not in ORDERS):
        raise AssistantUnavailable("Invalid order ID")
    if "value" in arguments and type(arguments["value"]) is not int:
        raise AssistantUnavailable("Invalid numeric argument")
    if arguments.get("text") is not None and not isinstance(arguments["text"], str):
        raise AssistantUnavailable("Invalid message text")
    return {"action": tool.action, **arguments}

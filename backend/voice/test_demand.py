from unittest.mock import patch
from uuid import uuid4

from django.test import TestCase

from .demo_api import run_demo


class DemandTests(TestCase):
    def setUp(self):
        self.session = uuid4()
        self.revision = 0

    def turn(self, text=None, cmd=None, **context):
        context.update(session=self.session, request_id=uuid4(), revision=self.revision)
        result = run_demo(context, cmd=cmd, transcript=text)
        self.revision = result["state"]["revision"]
        return result

    def test_forecast_show_and_depart_to_different_district(self):
        now = self.turn("Куда поехать сейчас?")
        self.assertEqual(now["state"]["demand"]["district"], "Центр")
        future = self.turn("А через полчаса?")
        self.assertEqual(future["state"]["demand"]["district"], "Губинский")
        self.assertIn("2–4", future["answer"])
        show = self.turn("Покажи район Сайсары на карте")
        self.assertEqual(show["state"]["demand"]["period"], 30)
        route = self.turn("Поехали туда")
        self.assertEqual(route["state"]["demand"], dict(sequence=4, action="demand_depart", period=30, district="Сайсары"))

    def test_manual_selection_takes_precedence_and_retry_is_idempotent(self):
        self.turn("Где выше спрос?")
        context = dict(session=self.session, revision=self.revision, request_id=uuid4(), map_district="Аэропорт")
        first = run_demo(context, transcript="Поехали туда")
        self.assertEqual(first, run_demo(context, transcript="Поехали туда"))
        self.assertEqual(first["state"]["demand"]["district"], "Аэропорт")

    def test_voice_opens_event_at_its_forecast_time(self):
        self.turn("Когда и где выгоднее работать?")
        reply = self.turn("Какие мероприятия скоро закончатся и где будет больше заказов?")
        self.assertEqual(reply["state"]["demand"], dict(action="demand_events", sequence=2,
                         district="Центр", period=30, event_id="concert"))
        self.assertIn("18:35", reply["answer"])
        self.assertIn("у главного входа", reply["answer"])
        self.assertEqual(reply["state"]["stage"], "offer")
        route = self.turn("Поехали туда")
        self.assertEqual(route["state"]["demand"], dict(action="demand_depart", sequence=3,
                         district="Центр", period=30, event_id="concert"))
        self.assertIn("главный вход на концерт", route["answer"])

    def test_depart_uses_open_card_even_when_two_events_share_a_district(self):
        self.turn("Покажи мероприятия")
        route = self.turn("Поехали туда", map_district="Центр", map_event_id="basketball")
        self.assertEqual(route["state"]["demand"]["event_id"], "basketball")
        self.assertIn("выход из спорткомплекса", route["answer"])

    def test_closed_card_or_explicit_district_uses_district_route(self):
        for command, context in (
            (None, {"map_district": "Центр", "map_event_id": None}),
            (None, {"map_district": "Аэропорт"}),
            ({"action": "demand_depart", "district": "Центр"}, {"map_district": "Центр", "map_event_id": "concert"}),
        ):
            with self.subTest(context=context):
                self.turn("Покажи мероприятия")
                route = self.turn(None if command else "Поехали туда", cmd=command, **context)["state"]["demand"]
                self.assertEqual(route["district"], context["map_district"])
                self.assertNotIn("event_id", route)

    def test_event_window_moves_with_demo_clock_and_keeps_map_if_empty(self):
        with patch.dict("voice.demand.EVENT_SCHEDULE", shiftStart=19 * 60 + 30):
            match = self.turn("Покажи мероприятия на карте")["state"]["demand"]
            self.assertEqual((match["event_id"], match["period"]), ("basketball", 0))
        with patch.dict("voice.demand.EVENT_SCHEDULE", shiftStart=20 * 60):
            empty = self.turn("Покажи мероприятия")
            self.assertEqual(empty["state"]["demand"], match)
            self.assertIn("нет мероприятий", empty["answer"])

    def test_plan_selects_weekly_best_then_uses_named_day_and_hour(self):
        plan = self.turn("Когда и где выгоднее работать?")
        self.assertEqual(plan["state"]["demand"], dict(sequence=1, action="demand_plan", period=0,
                         district="Центр", weekday=5, hour=18))
        self.assertIn("910 рублей в час", plan["answer"])
        self.assertFalse(plan["state"]["earnings"]["enabled"])
        friday = self.turn("А в пятницу?")["state"]["demand"]
        self.assertEqual((friday["weekday"], friday["hour"]), (4, 18))
        afternoon = self.turn("А в 14:00?")
        selection = afternoon["state"]["demand"]
        self.assertEqual((selection["district"], selection["weekday"], selection["hour"]), ("Аэропорт", 4, 14))
        self.assertIn("830 рублей в час", afternoon["answer"])
        self.assertEqual(self.turn("Поехали туда")["state"]["demand"]["district"], "Аэропорт")

    def test_unavailable_hour_or_active_route_does_not_replace_map(self):
        state = self.turn("Покажи Сайсары")["state"]["demand"]
        early = self.turn("Где выгоднее работать в пятницу в 8?")
        self.assertIn("нет истории", early["answer"])
        self.assertEqual(early["state"]["demand"], state)
        route = self.turn("Поехали туда")["state"]["demand"]
        busy = self.turn("Когда и где выгоднее работать?", district_drive=True)
        self.assertEqual(busy["state"]["demand"], route)

    def test_no_destination_or_occupied_driver(self):
        self.assertNotIn("demand", self.turn("Поехали туда")["state"])
        self.assertNotIn("demand", self.turn("Покажи Сайсары", district_drive=True)["state"])
        self.turn(cmd={"action": "accept", "order": "market"})
        self.assertNotIn("demand", self.turn("Поехали туда", map_district="Центр")["state"])
        self.assertIn("Площадь Ленина", self.turn("Куда ехать?")["answer"])

    def test_skip_on_way_targets_visible_notification_and_preserves_route(self):
        self.turn("Покажи Сайсары")
        route = self.turn("Поехали туда")["state"]["demand"]
        self.turn("Пропусти", district_drive=True)
        result = self.turn("Пропусти", district_drive=True, enroute_order="theatre")
        self.assertEqual(result["state"]["visible"], ["market"])
        self.assertEqual(result["state"]["demand"], route)
        self.assertIsNone(result["state"]["earnings"]["offer"])
        self.assertIn("Едем дальше", result["answer"])
        cancelled = self.turn("Отмени маршрут в район", district_drive=True)["state"]
        self.assertEqual(cancelled["demand"]["action"], "demand_cancel_route")
        self.assertEqual(cancelled["visible"], ["market"])

    def test_voice_accept_then_passenger_confirmation(self):
        self.turn(cmd={"action": "demand_depart", "district": "Губинский"})
        state = self.turn("Откликнись на заявку", district_drive=True, enroute_order="market")["state"]
        self.assertEqual(state["stage"], "offer")
        self.assertEqual(state["earnings"]["offer"], {"order": "market", "price": 500})
        self.assertEqual(state["demand"]["action"], "demand_depart")
        confirmed = self.turn(cmd={"action": "earnings_step"})["state"]
        self.assertEqual((confirmed["stage"], confirmed["order"], confirmed["price"]), ("pickup", "market", 500))
        self.assertNotIn("demand", confirmed)
        self.assertEqual(self.turn("Отмени маршрут")["state"]["stage"], "pickup")

    def test_cancel_after_bid_preserves_submitted_price(self):
        self.turn(cmd={"action": "demand_depart", "district": "Центр"})
        self.turn("Ставь 700", district_drive=True, enroute_order="theatre")
        state = self.turn("Отмени маршрут", district_drive=True)["state"]
        self.assertEqual(state["demand"]["action"], "demand_cancel_route")
        confirmed = self.turn(cmd={"action": "earnings_step"})["state"]
        self.assertEqual((confirmed["stage"], confirmed["order"], confirmed["price"]), ("pickup", "theatre", 700))

from pathlib import Path
from datetime import datetime
from tempfile import TemporaryDirectory
from unittest.mock import patch
from uuid import uuid4

from django.test import TestCase


def write_replay_files(folder):
    root = Path(folder)
    sources = {
        "sample.json": '{"shift_id":70736,"start":"2025-12-01 07:00:00","end":"2025-12-01 07:10:00"}',
        "orders.csv": (
            "order_id,created_ts,from_zone,to_zone,passenger_price,recommended_price,trip_duration_s\n"
            "101,2025-12-01 06:59:00,20,29,450,450,300\n"
            "102,2025-12-01 06:59:30,21,28,550,600,300\n"
            "103,2025-12-01 07:01:00,22,26,500,500,300\n"
        ),
        "feed_snapshots.csv": (
            "ts,order_ids,pickup_m\n"
            "2025-12-01 07:00:00,101,500\n"
            "2025-12-01 07:00:05,101,450\n"
            "2025-12-01 07:00:22,,\n"
            "2025-12-01 07:00:23,101,500\n"
            "2025-12-01 07:01:00,103,600\n"
        ),
        "smart_notifications.csv": (
            "sent_ts,order_id,pickup_m,price\n"
            "2025-12-01 07:00:00,102,100,525\n"
            "2025-12-01 07:00:16,101,500,450\n"
            "2025-12-01 07:00:16,102,100,525\n"
        ),
    }
    for filename, contents in sources.items():
        (root / filename).write_text(contents, encoding="utf-8")


class ReplayTests(TestCase):
    def test_daily_events_question_in_main_demo_and_csv_shift(self):
        from voice.demo_api import run_demo
        from voice.rag.service import RagFact, YAKUTSK

        for shift in (0, 70736):
            session = str(uuid4())
            if shift:
                state = self.client.post("/api/demo/replay/", {"session": session, "shift_id": shift},
                                         content_type="application/json").json()["state"]
            else:
                state = self.client.put(f"/api/demo/feed/{session}/").json()["state"]
            context = {"session": session, "request_id": uuid4(), "revision": state["revision"]}
            for facts in (None, [], [RagFact(None, "Спектакль", "Театр", "", "", None, None, None, 1)]):
                with self.subTest(shift=shift, facts=facts), patch("voice.demo_api.rag_service.retrieve", return_value=facts) as search, patch("voice.demo_api.datetime") as clock:
                    clock.now.return_value = datetime(2026, 12, 1, 12, tzinfo=YAKUTSK)
                    reply = run_demo(context, transcript="Какие события сегодня")
                    if facts:
                        self.assertEqual(reply["answer"], "Спектакль — Театр")
                    elif shift:
                        self.assertIn("Пример из демо", reply["answer"])
                    else:
                        self.assertIn("ЯСИА на 01.12.2026", reply["answer"])
                        self.assertIn("440Гц", reply["answer"])
                    if shift:
                        self.assertEqual(search.call_args.kwargs["event_clock"].date().isoformat(), state["replay"]["start"][:10])
                    self.assertEqual(reply["state"]["revision"], state["revision"])

    def test_catalog_starts_and_restores_the_selected_real_shift(self):
        catalog = self.client.get("/api/demo/replay/").json()
        self.assertTrue({70736, 65266, 34176}.issubset(row["shift_id"] for row in catalog))
        for row in catalog:
            payload = {"shift_id": row["shift_id"], "session": str(uuid4())}
            start = self.client.post("/api/demo/replay/", payload, content_type="application/json")
            self.assertEqual(start.status_code, 201)
            state = start.json()["state"]
            self.assertEqual(state["replay"]["shift_id"], row["shift_id"])
            self.assertTrue(state["visible"])
            self.assertTrue(all(key.isdecimal() for key in state["visible"]))
            again = self.client.post("/api/demo/replay/", payload, content_type="application/json")
            self.assertEqual(again.json()["state"]["replay"], state["replay"])
        with patch("voice.replay.archive_shift", return_value=None):
            self.assertEqual(self.client.post("/api/demo/replay/", {"shift_id": 9999999}).status_code, 404)

    def test_lookup_and_open_shift_outside_curated_catalog(self):
        meta = dict(shift_id=1, driver_id=592, start="2025-12-05 18:06:26", end="2025-12-05 23:51:46",
                    preview_end="2025-12-05 18:16:26", rides=8, earnings=3230)
        with patch("voice.replay.archive_shift", return_value=meta) as lookup:
            response = self.client.get("/api/demo/replay/", {"shift_id": "1"})
            self.assertEqual(response.json(), {**meta, "preview_start": meta["start"]})
            lookup.assert_called_once_with(1)
            with patch("voice.replay.archive_slice", return_value=({**meta, "end": meta["preview_end"]}, {}, [], [], [])):
                opened = self.client.post("/api/demo/replay/", {"shift_id": 1})
                self.assertEqual(opened.status_code, 201)
                shift = opened.json()["state"]["replay"]
                self.assertEqual((shift["shift_id"], shift["end"]), (1, meta["preview_end"]))
                self.assertEqual(self.client.get(f'/api/demo/replay/{opened.json()["session"]}/').status_code, 200)

    def test_shift_lookup_reports_missing_unavailable_and_invalid_separately(self):
        from voice.replay import ArchiveUnavailable

        url = "/api/demo/replay/"
        self.assertEqual(self.client.get(url, {"shift_id": "abc"}).status_code, 400)
        with patch("voice.replay.archive_shift", return_value=None):
            self.assertEqual(self.client.get(url, {"shift_id": 999999}).status_code, 404)
        with patch("voice.replay.archive_shift", side_effect=ArchiveUnavailable):
            self.assertEqual(self.client.get(url, {"shift_id": 999999}).status_code, 503)
            self.assertEqual(self.client.get(url, {"shift_id": 70736}).status_code, 200)

    def test_main_demo_preserves_named_orders_with_timers_and_counteroffers(self):
        session = str(uuid4())
        feed = f"/api/demo/feed/{session}/"
        snapshot = f"/api/demo/replay/{session}/"
        with patch("voice.demo_api.time") as clock, patch("voice.replay.time") as ticks:
            clock.time.return_value = ticks.time.return_value = 10000
            state = self.client.put(feed).json()["state"]
            self.assertEqual(state["visible"], ["market", "theatre"])
            self.assertEqual([(i["passenger"], i["fare"]) for i in state["orders"].values()], [("Анна", 500), ("Иван", 620)])
            clock.time.return_value = ticks.time.return_value = 10003
            timer = {"order": "theatre", "deadline": 10015000, "paused": True, "revision": 0}
            state = self.client.post(snapshot, timer, content_type="application/json").json()["state"]
            clock.time.return_value = ticks.time.return_value = 10016
            self.assertEqual(self.client.get(snapshot).json()["state"]["visible"], ["theatre"])
            def command(action, **extra):
                nonlocal state
                reply = self.client.post("/api/demo/command/", {"session": session, "revision": state["revision"],
                    "request_id": str(uuid4()), "action": action, **extra}, content_type="application/json").json()
                state = reply["state"]
                return reply["answer"]
            command("bid", order="theatre", value=1000)
            self.assertIn("отказался", command("earnings_step"))
            clock.time.return_value = ticks.time.return_value = 10026
            self.assertEqual(self.client.put(feed).json()["state"]["visible"], ["market"])
            command("bid", order="market", value=550)
            self.assertIn("подтвердил", command("earnings_step"))
            self.assertEqual((state["stage"], state["order"], state["price"]), ("pickup", "market", 550))

    def test_voice_and_feed_share_the_current_snapshot_and_notice_expiry(self):
        with TemporaryDirectory() as folder:
            write_replay_files(folder)
            with (patch.dict("os.environ", {"DRIVEE_REPLAY_DIR": folder}),
                  patch("voice.demo_api.time") as api_clock,
                  patch("voice.replay.time") as replay_clock,
                  patch("voice.demo_intent.get_openai_client") as model):
                api_clock.time.return_value = replay_clock.time.return_value = 10000
                reserved = self.client.post("/api/demo/replay/").json()
                timer_url = f"/api/demo/replay/{reserved['session']}/"
                timer = {"order": "102", "deadline": 10015000, "paused": True, "revision": 0}
                api_clock.time.return_value = replay_clock.time.return_value = 10002
                paused = self.client.post(timer_url, timer, content_type="application/json").json()["state"]
                self.assertEqual(paused["orders"]["102"]["fare_paused_at_ms"], 10002000)
                api_clock.time.return_value = replay_clock.time.return_value = 10015.5
                held = self.client.get(timer_url).json()["state"]
                self.assertEqual(held["visible"], ["102"])
                resumed = self.client.post(timer_url, {**timer, "paused": False, "revision": paused["revision"]},
                                           content_type="application/json").json()["state"]
                self.assertEqual(resumed["orders"]["102"]["notification_expires_at_ms"], 10028500)
                api_clock.time.return_value = replay_clock.time.return_value = 10000
                opened = self.client.post("/api/demo/replay/")
                self.assertEqual(opened.status_code, 201)
                initial = opened.json()
                self.assertEqual(initial["state"]["visible"], ["102", "101"])
                self.assertEqual(initial["state"]["notification_ids"], ["102", "101"])
                self.assertEqual(initial["state"]["orders"]["101"]["notification_expires_at_ms"], 10015000)
                self.assertEqual(initial["state"]["orders"]["102"]["fare"], 525)
                self.assertEqual(initial["state"]["orders"]["102"]["notification_expires_at_ms"], 10015000)
                session = initial["session"]
                context = {"session": session, "revision": 0, "request_id": str(uuid4())}

                replay_clock.time.return_value = 10014.999
                active = self.client.get(f"/api/demo/replay/{session}/").json()["state"]
                self.assertEqual(active["orders"]["102"]["notification_expires_at_ms"], 10015000)
                replay_clock.time.return_value = 10015
                snapshot = self.client.get(f"/api/demo/replay/{session}/").json()["state"]
                self.assertEqual(snapshot["visible"], [])
                self.assertEqual(snapshot["notification_ids"], [])
                self.assertEqual(snapshot["revision"], 0)

                unavailable = self.client.post("/api/demo/command/", {
                    **context, "action": "accept", "order": "102", "expected_fare": 525,
                }, content_type="application/json").json()
                self.assertEqual(unavailable["state"]["stage"], "offer")
                self.assertEqual(unavailable["answer"], "Пока нет доступных заказов.")

                # The same order and price are still in the feed after its notice expires.
                replay_clock.time.return_value = 10016
                simultaneous = self.client.get(f"/api/demo/replay/{session}/").json()["state"]
                self.assertCountEqual(simultaneous["notification_ids"], ["101", "102"])
                for key in simultaneous["notification_ids"]:
                    self.assertEqual(simultaneous["orders"][key]["notification_expires_at_ms"], 10031000)
                replay_clock.time.return_value = 10031
                late_click = self.client.post("/api/demo/command/", {
                    **context, "request_id": str(uuid4()), "revision": unavailable["state"]["revision"],
                    "action": "accept", "order": "101", "notification_expires_at_ms": 10031000,
                }, content_type="application/json").json()
                self.assertEqual(late_click["state"]["visible"], ["101"])
                self.assertEqual(late_click["state"]["orders"]["101"]["feed_started_at_ms"], 10023000)
                self.assertEqual(late_click["state"]["orders"]["101"]["feed_expires_at_ms"], 10038000)
                self.assertEqual(late_click["state"]["stage"], "offer")
                self.assertEqual(late_click["answer"], "Время отклика на уведомление истекло.")

                replay_clock.time.return_value = 10061
                context.update(revision=unavailable["state"]["revision"], request_id=str(uuid4()))
                recommendation = self.client.post("/api/voice/answer/", {
                    "demo": context, "transcript": "Найди выгодный заказ",
                }, content_type="application/json").json()
                self.assertEqual(recommendation["state"]["visible"], ["103"])
                self.assertEqual(recommendation["log_details"]["order_id"], "103")
                self.assertIn("500 рублей", recommendation["answer"])
                context.update(revision=recommendation["state"]["revision"], request_id=str(uuid4()))
                setup = self.client.post("/api/voice/answer/", {
                    "demo": context, "transcript": "Включи режим заработка",
                }, content_type="application/json").json()
                self.assertEqual(setup["state"]["earnings"]["suggested_fare"], 500)
                model.assert_not_called()


class ReplayVoiceCommandsTests(TestCase):
    def setUp(self):
        folder = self.enterContext(TemporaryDirectory())
        write_replay_files(folder)
        self.enterContext(patch.dict("os.environ", {"DRIVEE_REPLAY_DIR": folder}))
        self.enterContext(patch("voice.demo_api.time")).time.return_value = 10000
        self.enterContext(patch("voice.replay.time")).time.return_value = 10000
        opened = self.client.post("/api/demo/replay/").json()
        self.session, self.state = opened["session"], opened["state"]

    def turn(self, phrase=None, **context):
        demo = {"session": self.session, "revision": self.state["revision"], "request_id": str(uuid4()), **context}
        if phrase is None:
            response = self.client.post("/api/demo/command/", {**demo, "action": "earnings_step"}, content_type="application/json")
        else:
            response = self.client.post("/api/voice/answer/", {"demo": demo, "transcript": phrase}, content_type="application/json")
        self.assertEqual(response.status_code, 200)
        result = response.json()
        self.state = result["state"]
        return result["answer"]

    def test_positions_follow_displayed_ids_and_never_substitute_another_order(self):
        self.assertEqual(self.state["visible"], ["102", "101"])
        self.turn("Пропусти второй заказ")
        self.assertEqual(self.state["visible"], ["102"])
        self.assertIn("недоступен", self.turn("Возьми первый", feed_order_ids=["101", "102"]))
        self.assertIn("нет", self.turn("Прими второй", feed_order_ids=["102"]))
        self.assertIsNone(self.state["earnings"]["offer"])
        self.turn("Возьми первый", feed_order_ids=["102"])
        self.assertEqual(self.state["earnings"]["offer"]["order"], "102")

    def test_position_in_bid_clarification(self):
        self.assertIn("номер", self.turn("Предложи 500"))
        self.turn("Вторую заявку", feed_order_ids=["101", "102"])
        self.assertEqual(self.state["earnings"]["offer"], {"order": "102", "price": 500})

    def test_only_enroute_card_counts_on_district_route(self):
        route = {"district_drive": True, "enroute_order": "101"}
        self.assertIn("нет", self.turn("Возьми вторую заявку", **route))
        self.turn("Возьми первый", **route)
        self.assertEqual(self.state["earnings"]["offer"]["order"], "101")

    def test_route_without_coordinates_vs_empty_feed(self):
        self.assertIn("координат", self.turn("Найди выгодный заказ по пути в Сайсары"))
        self.assertIn("Заказ ", self.turn("Найди выгодный заказ"))
        self.turn("Пропусти первый")
        self.turn("Пропусти первый")
        self.assertEqual(self.turn("Найди выгодный заказ по пути в Сайсары"), "Подходящих заказов пока нет.")

    def test_income_sums_agreed_fares_only_after_finishing(self):
        self.assertIn(" 0 ₽", self.turn("Сколько я заработал?"))
        self.turn("Ставь 550")
        self.turn("Первый")
        self.turn()
        self.turn("Я на месте")
        self.turn("Поехали")
        self.assertIn(" 0 ₽", self.turn("Какой мой заработок за смену?"))
        self.turn("Заверши поездку")
        self.turn("Заверши поездку")
        self.assertIn(" 550 ₽", self.turn("Сколько я заработала?"))
        self.turn("Пять звёзд")
        self.turn("Возьми первый")
        self.turn()
        self.turn("Я на месте")
        self.turn("Поехали")
        self.turn("Заверши поездку")
        self.turn("Пропусти оценку")
        self.assertIn(" 1000 ₽", self.turn("Сколько я заработал за смену?"))

    def test_existing_shift_uses_its_archive_total_including_zero(self):
        with patch("voice.replay.archive_shift", return_value={"earnings": 0}) as lookup, patch("voice.demo_api.reply_for_driver") as driver_history:
            self.assertEqual(self.turn("Сколько я заработал?", driver_id=141), "За всю смену №70736 заработок составил 0 ₽.")
            self.assertEqual(self.turn("Покажи мой заработок за выбранную смену"), "За всю смену №70736 заработок составил 0 ₽.")
            lookup.assert_called_once_with(70736)
            driver_history.assert_not_called()

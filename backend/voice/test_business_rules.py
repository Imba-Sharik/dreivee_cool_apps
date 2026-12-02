from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import SimpleTestCase, TestCase

from . import order_scoring, work_area
from .demo_ride import initial_state, recommendation_options
from .models import DemoRide, FinalReplay


class ScoringBoundaryTests(SimpleTestCase):
    def test_invalid_candidate_is_excluded_without_inflating_gross(self):
        order = {"fare": 450, "counter_limit": 517, "pickup_minutes": 2, "trip_minutes": 5, "pickup_m": 500}
        for invalid in (
            {"fare": 0}, {"fare": -1}, {"fare": None}, {"fare": "450"}, {"fare": True},
            {"trip_minutes": 0}, {"trip_minutes": -1}, {"trip_minutes": None},
            {"pickup_minutes": -1}, {"pickup_m": -1}, {"pickup_m": float("nan")},
        ):
            with self.subTest(invalid=invalid):
                self.assertIsNone(order_scoring.offer_terms({**order, **invalid}, {}, work_area.DRIVER_START))
        minimum = {"min_fare": 500}
        gross = 450 * 60 / 7
        self.assertEqual(order_scoring.offer_terms(order, minimum, work_area.DRIVER_START), (gross, 500))
        self.assertIsNone(order_scoring.offer_terms(order, {"min_fare": 525}, work_area.DRIVER_START))
        self.assertEqual(order_scoring.ranked_offers(["1", "1"], {"1": order}, minimum, work_area.DRIVER_START),
                         [("1", gross, 500)])

    def test_numeric_replay_has_explanation_when_named_district_cannot_be_mapped(self):
        state = initial_state()
        state.update(visible=["101"], orders={"101": {"pickup_area": "20", "dropoff_area": "29"}})
        state["earnings"]["work_area"] = "Центр"
        choices, message = recommendation_options(state, {}, work_area.DRIVER_START, False, None)
        self.assertFalse(choices)
        self.assertIn("числовыми зонами", message)
        self.assertEqual(state["visible"], ["101"])


class FinalImportValidationTests(TestCase):
    def test_bad_fragment_does_not_create_session_or_timeline(self):
        files = {
            "feed_snapshots": b"ts,order_ids,pickup_m\n2025-12-01 07:00:00,401,500\n",
            "orders": (b"order_id,created_ts,from_zone,to_zone,passenger_price,recommended_price,trip_duration_s\n"
                       b"401,2025-12-01 06:59:00,20,29,500,550,300\n"),
            "smart_notifications": b"sent_ts,order_id,pickup_m,price\n",
        }
        cases = [
            {"orders": None},
            {"orders": b"invalid\n"},
            {"orders": files["orders"].replace(b",300", b",0")},
            {"orders": files["orders"].replace(b",500,", b",0,")},
            {"orders": files["orders"].replace(b",29,", b",0,")},
            {"orders": files["orders"] + files["orders"].splitlines(keepends=True)[1]},
            {"orders": files["orders"].replace(b"401,", b"402,")},
            {"feed_snapshots": files["feed_snapshots"].replace(b"401,500", b"401;401,500;500")},
            {"feed_snapshots": files["feed_snapshots"].replace(b",500", b",-500")},
            {"feed_snapshots": files["feed_snapshots"].replace(b"07:00:00", b"bad")},
            {"feed_snapshots": b""},
        ]
        for changes in cases:
            with self.subTest(fields=changes.keys()):
                uploads = {key: SimpleUploadedFile(f"{key}.csv", data)
                           for key, data in (files | changes).items() if data is not None}
                self.assertEqual(self.client.post("/api/demo/replay/final/", uploads).status_code, 400)
                self.assertFalse(DemoRide.objects.exists())
                self.assertFalse(FinalReplay.objects.exists())

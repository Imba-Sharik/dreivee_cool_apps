from datetime import datetime
from unittest.mock import patch

from django.test import SimpleTestCase

from . import zone_relocation


class ZoneRelocationTests(SimpleTestCase):
    shift = {"start": "2025-12-01 08:30:03", "started_at": 1000, "shift_id": 65266}

    def test_travel_must_make_the_total_strictly_faster(self):
        with patch.object(zone_relocation, "archive_estimates", return_value={8: (15, 0), 12: (5, 4)}) as load:
            advice = zone_relocation.after_dropoff(self.shift, "8", 1020)
        self.assertEqual(advice["zone"], 12)
        load.assert_called_once_with(8, datetime(2025, 12, 1, 8, 30, 23))
        with patch.object(zone_relocation, "archive_estimates", return_value={8: (9, 0), 12: (5, 4)}):
            self.assertIn("остаться", zone_relocation.after_dropoff(self.shift, "8", 1020)["title"])

    def test_fragment_uses_only_visible_unique_orders_and_observed_direction(self):
        orders = {str(i): (5, {"pickup_area": z, "dropoff_area": 12, "trip_minutes": 2})
                  for i, z in enumerate([8] * 3 + [12] * 6 + [8] * 10)}
        early = [(str(i), 300) for i in range(9)]
        later = [(str(i), 300) for i in range(9, 19)]
        data = ({}, orders, [(10, early), (20, early), (700, later)], [], [(30, "1", 300, 200)])
        self.assertEqual(zone_relocation.fragment_estimates(data, 8, 600), {8: (4, 0), 12: (2, 2)})
        self.assertNotIn(8, zone_relocation.fragment_estimates(data, 12, 600))
        self.assertEqual(zone_relocation.fragment_estimates(data, 8, 9), {})
        self.assertNotIn("zone", zone_relocation.after_dropoff(self.shift, "other", 1020))

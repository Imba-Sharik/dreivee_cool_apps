from uuid import uuid4
from unittest.mock import patch
from time import time

from django.db import DatabaseError
from django.test import Client, TestCase

from .demo_ride import initial_state
from .models import DemoDriverPreferences, DemoRide
from .session_access import browser_owner, preference_key


class SessionAccessTests(TestCase):
    def test_browser_can_resume_its_own_replay_but_cannot_access_another(self):
        first = Client()
        second = Client()
        replay = "/api/demo/replay/"
        first_id = first.post(replay, {"shift_id": 70736}, content_type="application/json").json()["session"]
        second_id = second.post(replay, {"shift_id": 70736}, content_type="application/json").json()["session"]
        self.assertEqual(first.get(f"{replay}{first_id}/").status_code, 200)
        self.assertEqual(second.get(f"{replay}{second_id}/").status_code, 200)
        self.assertEqual(first.get(f"{replay}{second_id}/").status_code, 404)
        self.assertEqual(Client().get(f"{replay}{first_id}/").status_code, 404)
        command = {"session": first_id, "revision": 0, "request_id": str(uuid4()), "action": "finish"}
        self.assertEqual(second.post("/api/demo/command/", command, content_type="application/json").status_code, 404)
        self.assertEqual(first.get(f"{replay}{first_id}/").json()["state"]["revision"], 0)

    def test_driver_override_and_cross_origin_write_are_denied(self):
        created = self.client.post("/api/demo/replay/", {"shift_id": 70736}, content_type="application/json").json()
        command = {"session": created["session"], "revision": 0, "request_id": str(uuid4()), "action": "finish"}
        endpoint = "/api/demo/command/"
        self.assertEqual(self.client.post(endpoint, {**command, "driver_id": 42}, content_type="application/json").status_code, 403)
        self.assertEqual(self.client.post(endpoint, command, content_type="application/json",
                                          HTTP_ORIGIN="https://other.invalid").status_code, 403)

    def test_request_id_cannot_be_reused_for_another_command(self):
        created = self.client.post("/api/demo/replay/", {"shift_id": 70736}, content_type="application/json").json()
        command = {"session": created["session"], "revision": 0, "request_id": str(uuid4()), "action": "resume"}
        endpoint = "/api/demo/command/"
        original = self.client.post(endpoint, command, content_type="application/json").json()
        repeated = self.client.post(endpoint, command, content_type="application/json").json()
        self.assertEqual(repeated["state"]["revision"], original["state"]["revision"])
        conflict = self.client.post(endpoint, {**command, "action": "finish", "revision": 1},
                                    content_type="application/json").json()
        self.assertEqual(conflict["status"], "partial")
        self.assertEqual(conflict["state"]["revision"], original["state"]["revision"])

    def test_legacy_session_is_not_claimed_and_unlisted_archive_is_not_read(self):
        legacy = DemoRide.objects.create(pk=uuid4(), state=initial_state())
        with patch("voice.replay.archive_shift") as archive:
            response = self.client.post("/api/demo/replay/", {"shift_id": 991}, content_type="application/json")
            self.assertEqual(response.status_code, 404)
            archive.assert_not_called()
        self.assertEqual(self.client.put(f"/api/demo/feed/{legacy.pk}/").status_code, 404)
        legacy.refresh_from_db()
        self.assertIsNone(legacy.owner)

    def test_voice_duplicate_does_not_route_to_model_again(self):
        opened = self.client.post("/api/demo/replay/", {"shift_id": 70736}, content_type="application/json").json()
        payload = {"transcript": "Неопознанная фраза", "demo": {
            "session": opened["session"], "revision": 0, "request_id": str(uuid4()),
        }}
        url = "/api/voice/answer/"
        def interpret(*args):
            in_flight = self.client.post(url, payload, content_type="application/json").json()
            self.assertEqual(in_flight["status"], "partial")
            yield "working", {}
            return None, {"text": "Результат", "tts_text": "Результат"}

        with patch("voice.demo_api.interpret", side_effect=interpret) as route:
            first = self.client.post(url, payload, content_type="application/json").json()
            repeated = self.client.post(url, payload, content_type="application/json").json()
        self.assertEqual(first, repeated)
        route.assert_called_once()

    def test_model_cannot_accept_without_explicit_driver_action(self):
        opened = self.client.post("/api/demo/replay/", {"shift_id": 70736}, content_type="application/json").json()
        payload = {"transcript": "Неопознанная фраза", "demo": {
            "session": opened["session"], "revision": 0, "request_id": str(uuid4()),
        }}

        def interpret(*args):
            yield "speech", {"text": "Приняла заказ."}
            return {"action": "accept", "order": "101"}, None

        with patch("voice.demo_api.interpret", side_effect=interpret):
            response = self.client.post("/api/voice/answer/", payload, content_type="application/json").json()
        self.assertIn("подтверди", response["answer"])
        self.assertEqual(response["state"]["stage"], "offer")
        self.assertIsNone(response["state"]["order"])

    def test_expired_voice_lease_can_be_reacquired_and_cancelled(self):
        from .demo_api import interpret_owned_turn

        opened = self.client.post("/api/demo/replay/", {"shift_id": 70736}, content_type="application/json").json()
        ride = DemoRide.objects.get(pk=opened["session"])
        context = {"session": ride.pk, "revision": ride.revision, "request_id": uuid4()}
        ride.state["voice_turn"] = {"token": "expired", "expires": time() - 1}
        ride.save(update_fields=["state"])

        def working_turn(*args):
            yield "working", {}
            return None, {"text": "Готово", "tts_text": "Готово"}

        with patch("voice.demo_api.interpret", side_effect=working_turn):
            stream = interpret_owned_turn(ride, context, "Что сейчас доступно?", [], True)
            self.assertEqual(next(stream), ("working", {}))
            ride.refresh_from_db()
            self.assertNotEqual(ride.state["voice_turn"]["token"], "expired")
            stream.close()
            ride.refresh_from_db()
            self.assertNotIn("voice_turn", ride.state)
            self.assertEqual(next(interpret_owned_turn(ride, context, "Что сейчас доступно?", [], True)),
                             ("working", {}))

    def test_profile_id_does_not_share_preferences_between_browsers(self):
        first, second = Client(), Client()
        profile = uuid4()
        opened = first.put(f"/api/demo/feed/{uuid4()}/")
        key = preference_key(browser_owner(opened.wsgi_request), profile)
        DemoDriverPreferences.objects.create(pk=key, conditions={"city_only": True})

        def mode(client):
            return client.put(f"/api/demo/feed/{uuid4()}/?preference_profile={profile}").json()["state"]["earnings"]

        self.assertTrue(mode(first)["city_only"])
        self.assertFalse(mode(second)["city_only"])

    def test_rejected_voice_does_not_enter_rag_or_interpreter(self):
        opened = self.client.post("/api/demo/replay/", {"shift_id": 70736}, content_type="application/json").json()
        payload = {"transcript": "Какие события сегодня", "demo": {
            "session": opened["session"], "revision": 0, "request_id": str(uuid4()),
        }}
        with patch("voice.demo_api.rag_service.retrieve") as retrieve, patch("voice.demo_api.interpret") as interpret:
            response = Client().post("/api/voice/answer/", payload, content_type="application/json",
                                     HTTP_ACCEPT="application/json, text/event-stream")
        self.assertEqual(response.status_code, 404)
        retrieve.assert_not_called()
        interpret.assert_not_called()

    def test_database_write_failure_does_not_change_revision(self):
        client = Client(raise_request_exception=False)
        opened = client.post("/api/demo/replay/", {"shift_id": 70736}, content_type="application/json").json()
        session = opened["session"]
        command = {"session": session, "revision": 0, "request_id": str(uuid4()), "action": "resume"}
        with patch.object(DemoRide, "save", side_effect=DatabaseError):
            result = client.post("/api/demo/command/", command, content_type="application/json")
        self.assertEqual(result.status_code, 500)
        self.assertEqual(DemoRide.objects.get(pk=session).revision, 0)

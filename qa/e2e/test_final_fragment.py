from pathlib import Path
import json
from unittest.mock import patch
from uuid import uuid4

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase


class FinalFragment(TestCase):
    def test_import_recommendation_and_end(self):
        fixtures = Path(__file__).parent / "fixtures"
        uploads = {p.stem: SimpleUploadedFile(p.name, p.read_bytes()) for p in fixtures.glob("*.csv")}
        with patch("voice.demo_api.time.time", return_value=10000) as clock:
            upload = self.client.post("/api/demo/replay/final/", uploads)
            self.assertEqual(upload.status_code, 201, upload.content)
            session = upload.json()["session"]
            state = upload.json()["state"]
            print("OBS " + json.dumps(dict(step="import",session=session,status=201,state=state),ensure_ascii=False))
            self.assertEqual(state["feed_ids"], ["401","402","403"])
            context = dict(session=session, revision=state["revision"],request_id=str(uuid4()))
            advice = self.client.post("/api/demo/recommendation/",context,content_type="application/json")
            self.assertEqual(advice.status_code,200,advice.content)
            print("OBS " + json.dumps(dict(step="recommend",session=session,status=200,result=advice.json()),ensure_ascii=False))
            self.assertEqual(advice.json()["order"],"401")
            for offset, expected in [(10,["401","402","403"]),(22,["402","403"]),(616,[])]:
                clock.return_value = 10000 + offset
                tick = self.client.get(f"/api/demo/replay/{session}/")
                self.assertEqual(tick.status_code,200,tick.content)
                state = tick.json()["state"]
                print("OBS " + json.dumps(dict(step="snapshot",session=session,offset=offset,state=state),ensure_ascii=False))
                self.assertEqual(state["feed_ids"],expected)
                if offset == 10:
                    self.assertIn("404",state["smart_order_ids"])
                if offset == 616:
                    self.assertTrue(state["replay_ended"])

from datetime import datetime, timezone
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4

from django.test import TestCase

from .service import RagFact, _filters_for, answer, is_rag_question, retrieve


class FakeCache:
    def __init__(self):
        self.value = None
        self.keys = []

    def get_json(self, kind, key):
        self.keys.append((kind, key))
        return self.value

    def set_json(self, kind, key, value):
        self.value = value
        return True


class FakeRepository:
    def candidates(self, **kwargs):
        source = SimpleNamespace(last_success_at=datetime.now(timezone.utc), revision=3)
        item = SimpleNamespace(id=1, title="Концерт", venue="Театр", district="Центр",
                               source_url="https://example.test/event", starts_at=None, ends_at=None,
                               source=source, source_id=1, event_id=None, content_hash="test")
        return [item]

    def semantic(self, vector, **kwargs):
        document = SimpleNamespace(id="1")
        return [SimpleNamespace(document=document, score=0.9)]


class FakeEmbedding:
    def embed_documents(self, documents):
        return [SimpleNamespace(vector=(1.0, 0.0))]


class ServiceTests(TestCase):
    def test_daily_question_uses_calendar_day_in_yakutsk(self):
        filters = _filters_for("Какие события сегодня?", datetime(2025, 12, 1, 18, tzinfo=timezone.utc))
        self.assertEqual(filters["starts_after"].isoformat(), "2025-12-02T00:00:00+09:00")
        self.assertEqual(filters["starts_before"].isoformat(), "2025-12-03T00:00:00+09:00")

    def test_only_event_questions_are_routed(self):
        self.assertTrue(is_rag_question("Что будет в театре сегодня?"))
        self.assertFalse(is_rag_question("Ставь 500"))

    @patch.dict("os.environ", {"DRIVEE_RAG_ENABLED": "1", "DRIVEE_RAG_EMBEDDING_DIMENSIONS": "256"})
    def test_public_retrieval_is_cached_without_personal_scope(self):
        cache = FakeCache(); session = uuid4()
        first = retrieve("Что будет в театре?", session_id=session, repository=FakeRepository(),
                         embedding_client=FakeEmbedding(), cache=cache)
        second = retrieve("Что будет в театре?", session_id=session, repository=FakeRepository(),
                          embedding_client=FakeEmbedding(), cache=cache)
        self.assertEqual(first[0].title, "Концерт")
        self.assertEqual(second[0].title, "Концерт")
        self.assertEqual(len(cache.keys), 2)
        self.assertIn(":public", cache.keys[0][1])
        self.assertNotIn(f"session:{session}", cache.keys[0][1])

    def test_disabled_service_returns_none_without_context_access(self):
        with patch.dict("os.environ", {"DRIVEE_RAG_ENABLED": "0"}):
            with patch("voice.rag.service.get_context") as get_context:
                self.assertIsNone(retrieve("Что будет в театре?", session_id=uuid4()))
                get_context.assert_not_called()

    def test_answer_exposes_only_bounded_provenance(self):
        fact = RagFact(1, "Концерт", "Театр", "Центр", "https://example.test", None, None, 5, 0.8)
        payload = answer([fact])
        self.assertEqual(len(payload["facts"]), 1)
        self.assertEqual(payload["facts"][0]["source_url"], "https://example.test")

    def test_explicit_december_date_is_sql_filter(self):
        now = datetime(2026, 12, 1, tzinfo=timezone.utc)
        filters = _filters_for("Какие события 5 декабря?", now)
        self.assertEqual(filters["starts_after"].isoformat(), "2026-12-05T00:00:00+09:00")

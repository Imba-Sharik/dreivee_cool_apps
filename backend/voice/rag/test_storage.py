from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import Mock, patch
from uuid import uuid4

from django.test import TestCase
from django.utils import timezone as django_timezone

from voice.models import Event
from voice.rag.codec import VectorCodecError, decode_float16, encode_float16
from voice.rag.context import get_context, resolve_reference, update_context
from voice.rag.embeddings import EMBEDDING_MODEL
from voice.rag.indexer import index_documents
from voice.rag.models import RagDocument, RagEmbedding, RagSource
from voice.rag.repository import RetrievalRepository
from voice.rag.service import retrieve
from voice.rag.sakha_theatre import SakhaTheatreAdapter
from voice.rag.ysia_winter import YsiaWinter2026Adapter
from voice.rag.sources import FetchResponse


class StorageTests(TestCase):
    def source(self):
        return RagSource.objects.create(name="test-source", base_url="https://example.test/")

    def document(self, source=None, identifier="one", district="Центр"):
        return RagDocument.objects.create(source=source or self.source(), source_document_id=identifier,
            source_url="https://example.test/event", title="Концерт", body="После концерта выход", venue="Зал",
            district=district, content_hash="a" * 64, starts_at=datetime(2026, 12, 1, tzinfo=timezone.utc))

    def test_float16_codec_is_little_endian_and_rejects_bad_data(self):
        encoded = encode_float16((1.0, -2.0, 0.5))
        self.assertEqual(encoded[:2], b"\x00<")
        self.assertEqual(decode_float16(encoded, 3), (1.0, -2.0, 0.5))
        with self.assertRaises(VectorCodecError): decode_float16(encoded[:-1], 3)
        with self.assertRaises(VectorCodecError): encode_float16((0.0, 0.0))

    def test_repository_filters_before_vector_decode(self):
        source = self.source(); kept = self.document(source, "kept", "Центр"); self.document(source, "other", "Сайсары")
        RagEmbedding.objects.create(document=kept, model=EMBEDDING_MODEL, dimensions=2, content_hash=kept.content_hash,
                                    vector=encode_float16((1, 0)))
        results = RetrievalRepository().semantic((1, 0), filters={"district": "Центр"}, dimensions=2)
        self.assertEqual([result.document.id for result in results], [str(kept.id)])

    def test_replay_can_see_a_known_planned_event_but_not_a_later_revision(self):
        source = self.source()
        known = self.document(source, "known")
        future = self.document(source, "future")
        cutoff = datetime(2026, 11, 30, tzinfo=timezone.utc)
        RagDocument.objects.filter(pk=known.pk).update(updated_at=cutoff - timedelta(hours=1))
        RagDocument.objects.filter(pk=future.pk).update(updated_at=cutoff + timedelta(hours=1))
        candidates = RetrievalRepository().candidates(filters={"known_at": cutoff})
        self.assertEqual([item.pk for item in candidates], [known.pk])

    @patch.dict("os.environ", {"DRIVEE_RAG_ENABLED": "1", "OPENAI_API_KEY": ""})
    def test_no_provider_uses_lexical_retrieval_over_known_documents(self):
        source = self.source()
        known = self.document(source, "known")
        future = self.document(source, "future")
        cutoff = datetime(2026, 11, 30, tzinfo=timezone.utc)
        RagDocument.objects.filter(pk=known.pk).update(updated_at=cutoff - timedelta(hours=1))
        RagDocument.objects.filter(pk=future.pk).update(updated_at=cutoff + timedelta(hours=1), title="Секрет будущего")
        cache = Mock()
        cache.get_json.return_value = None
        facts = retrieve("Концерт?", session_id=uuid4(), event_clock=cutoff, cache=cache)
        self.assertEqual([fact.title for fact in facts], ["Концерт"])
        cache.set_json.assert_not_called()

    def test_candidate_order_keeps_nearest_relevant_event_before_limit(self):
        source = self.source()
        later = self.document(source, "later")
        now = django_timezone.now()
        later.starts_at = now + timedelta(days=4); later.save()
        near = self.document(source, "near")
        near.starts_at = now + timedelta(minutes=1); near.save()
        candidates = RetrievalRepository().candidates(limit=1)
        self.assertEqual(candidates[0].id, near.id)

    def test_indexer_is_incremental(self):
        document = self.document(); client = Mock()
        client.embed_documents.return_value = [SimpleNamespace(document_id=str(document.id), content_hash=document.content_hash,
                                                               vector=(1.0, 0.0))]
        self.assertEqual(index_documents([document], dimensions=2, client=client)["indexed"], 1)
        self.assertEqual(index_documents([document], dimensions=2, client=client)["selected"], 0)
        self.assertEqual(RagEmbedding.objects.count(), 1)

    def test_context_isolated_and_reference_resolution_is_deterministic(self):
        first, second = uuid4(), uuid4(); event = Event.objects.create(source="manual", source_event_id="event", source_url="https://example.test/e", title="Event", venue="Venue", starts_at=datetime(2026, 12, 1, tzinfo=timezone.utc))
        one = get_context("driver-1", first); get_context("driver-2", second)
        updated = update_context("driver-1", first, expected_revision=one.revision, selected_district="Центр", selected_event=event, messages=[{"text": str(i)} for i in range(8)])
        self.assertEqual(len(updated.messages), 6)
        self.assertEqual(resolve_reference(updated, "Поехали туда"), {"kind": "event", "event_id": event.id})
        self.assertIsNone(resolve_reference(get_context("driver-2", second), "Поехали туда"))

    def test_sakha_adapter_accepts_only_explicit_json_ld_event(self):
        html = b'<script type="application/ld+json">{"@type":"Event","@id":"show-1","name":"Show","startDate":"2026-12-01T19:00:00+09:00","url":"/show"}</script>'
        rows = SakhaTheatreAdapter().normalize(FetchResponse("https://sakhatheatre.ru/", 200, html, None, None, "x"))
        self.assertEqual(rows[0]["source_event_id"], "show-1")
        self.assertIsNone(rows[0]["ends_at"])
        self.assertEqual(rows[0]["venue"], "Саха театр")

    def test_ysia_adapter_requires_explicit_programme_fields(self):
        body = ("С 23 ноября по 6 декабря 2026 года 25 ноября 17:00 презентация уникального якутского национального украшения XIX века в ювелирном доме «Киэргэ». "
                "25 ноября 18:00 День Олонхо: открытие и спектакль «Хардааччы Бэргэн» в Саха академическом театре им. П. А. Ойунского. "
                "26 ноября 18:30 Балет «Спартак» в Государственном театре оперы и балета РС (Я) им. Д. К. Сивцева — Суоруна Омоллоона. "
                "28 ноября 17:00 Опера-олонхо «Ньургун Боотур» в Государственном театре оперы и балета РС (Я). "
                "29 ноября 12:00 Праздник «Строганина-2026» на площади ЦКиСИ им. Ю. А. Гагарина. "
                "30 ноября 18:00 Празднование Дня хомуса в Государственном цирке РС (Я). "
                "1 декабря 18:30 Концерт симфонического оркестра и хора «440Гц в Якутске» в Культурном центре «Сергеляхские огни». "
                "4 декабря 19:00 Спектакль «Проклятое стойбище» в Театре народов Севера. "
                "5 декабря 18:00 Спектакль «Проклятое стойбище» в Театре народов Севера. "
                "6 декабря 18:30 Премьера «Алампа. Төрөөбүт дойду» в Саха академическом театре им. П. А. Ойунского.").encode()
        rows = YsiaWinter2026Adapter().normalize(FetchResponse("https://ysia.ru/", 200, body, None, None, "x"))
        self.assertGreaterEqual(len(rows), 2)
        self.assertIn("2026-11-25T18:00:00+09:00", {row["starts_at"].isoformat() for row in rows})

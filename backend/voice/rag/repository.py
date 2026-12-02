"""Django access layer; bounded DB candidates only, no full embedding table scan."""
from __future__ import annotations

from datetime import timedelta
from typing import Mapping, Sequence

from django.db.models import Case, IntegerField, Q, Value, When
from django.utils import timezone

from .codec import VectorCodecError, decode_float16
from .core import Document, RetrievalResult, lexical_search, semantic_search
from .embeddings import EMBEDDING_MODEL
from .models import RagDocument, RagEmbedding


class RetrievalRepository:
    def candidates(self, *, filters: Mapping[str, object] | None = None, limit: int = 200):
        filters = filters or {}
        query = RagDocument.objects.filter(status=RagDocument.Status.ACTIVE, source__enabled=True).only(
            "id", "source_id", "event_id", "title", "body", "venue", "district", "category", "starts_at", "ends_at", "status", "source_url", "content_hash", "updated_at"
        )
        now = filters.get("known_at") or timezone.now()
        if filters.get("known_at"):
            query = query.filter(updated_at__lte=now)
        if filters.get("district"):
            query = query.filter(district=filters["district"])
        if filters.get("starts_before"):
            query = query.filter(starts_at__lt=filters["starts_before"])
        if filters.get("starts_after"):
            query = query.filter(starts_at__gte=filters["starts_after"])
        if filters.get("ends_after"):
            query = query.filter(Q(ends_at__isnull=True) | Q(ends_at__gte=filters["ends_after"]))
        if filters.get("fresh_only"):
            query = query.filter(source__last_success_at__gte=now - timedelta(seconds=filters.get("freshness_seconds", 21600)))
        # Candidate order is deterministic and business-relevant, never an arbitrary
        # primary-key prefix: ongoing/upcoming events, then fresh source, then ID.
        query = query.annotate(
            _time_rank=Case(
                When(starts_at__lte=now, ends_at__gte=now, then=Value(0)),
                When(starts_at__gte=now, then=Value(1)),
                default=Value(2), output_field=IntegerField(),
            )
        )
        return list(query.select_related("source").order_by("_time_rank", "starts_at", "-source__last_success_at", "id")[:limit])

    def semantic(self, query_vector: Sequence[float], *, filters=None, dimensions: int = 512,
                 candidate_limit: int = 200, result_limit: int = 5, candidates=None) -> list[RetrievalResult]:
        if candidates is None:
            candidates = self.candidates(filters=filters, limit=candidate_limit)
        ids = [item.id for item in candidates]
        vectors = {item.document_id: item for item in RagEmbedding.objects.filter(
            document_id__in=ids, model=EMBEDDING_MODEL, dimensions=dimensions, serialization_format="f16le",
            content_hash__in=[item.content_hash for item in candidates],
        ).only("document_id", "vector", "dimensions", "content_hash")}
        documents = []
        for item in candidates:
            record = vectors.get(item.id)
            if record is None or record.content_hash != item.content_hash:
                continue
            try:
                vector = decode_float16(bytes(record.vector), record.dimensions)
            except VectorCodecError:
                continue
            documents.append(Document(str(item.id), item.title, item.body, {
                "venue": item.venue, "district": item.district, "category": item.category,
                "starts_at": item.starts_at, "ends_at": item.ends_at, "source_url": item.source_url,
            }, vector, item.updated_at))
        return semantic_search(query_vector, documents, limit=result_limit)

    def lexical(self, text, candidates, limit=5):
        return lexical_search(text, [Document(str(item.id), item.title, item.body) for item in candidates], limit=limit)

"""Incremental embedding persistence; intended for management commands only."""
from __future__ import annotations

import time

from django.db import transaction

from .codec import encode_float16
from .core import Document
from .embeddings import EMBEDDING_MODEL, EmbeddingClient, EmbeddingUnavailable
from .models import RagDocument, RagEmbedding


def index_documents(documents, *, dimensions=512, client=None, retries=2):
    pending = []
    source_documents = {}
    for item in documents:
        current = RagEmbedding.objects.filter(document=item, model=EMBEDDING_MODEL, dimensions=dimensions,
                                               content_hash=item.content_hash).exists()
        if current:
            RagEmbedding.objects.filter(document=item, model=EMBEDDING_MODEL, dimensions=dimensions).exclude(
                content_hash=item.content_hash
            ).delete()
            continue
        document = Document(str(item.id), item.title, item.body, {"venue": item.venue, "district": item.district, "category": item.category})
        pending.append(document)
        source_documents[document.id] = item
    if not pending:
        return {"selected": 0, "indexed": 0, "skipped": 0}
    client = client or EmbeddingClient(dimensions=dimensions)
    for attempt in range(retries + 1):
        try:
            records = client.embed_documents(pending)
            break
        except EmbeddingUnavailable:
            if attempt == retries:
                raise
            time.sleep(2 ** attempt)
    with transaction.atomic():
        for record in records:
            item = source_documents[record.document_id]
            RagEmbedding.objects.update_or_create(
                document_id=int(record.document_id), model=EMBEDDING_MODEL, dimensions=dimensions,
                content_hash=item.content_hash,
                defaults={"vector": encode_float16(record.vector), "serialization_format": "f16le", "version": item.version},
            )
            RagEmbedding.objects.filter(document=item, model=EMBEDDING_MODEL, dimensions=dimensions).exclude(
                content_hash=item.content_hash
            ).delete()
    return {"selected": len(pending), "indexed": len(records), "skipped": 0}
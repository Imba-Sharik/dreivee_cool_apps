"""Isolated, read-only Hybrid RAG primitives.

This package intentionally has no Django model, URL, Harness, or migration
imports. Integration is an explicit later step.
"""

from .core import Document, RetrievalResult, hybrid_search
from .embeddings import EMBEDDING_DIMENSIONS, EmbeddingClient, EmbeddingRecord

__all__ = (
    "Document", "RetrievalResult", "hybrid_search", "EMBEDDING_DIMENSIONS",
    "EmbeddingClient", "EmbeddingRecord",
)
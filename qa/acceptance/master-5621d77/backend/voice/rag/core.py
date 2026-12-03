"""Small, deterministic retrieval primitives with bounded candidate scans."""
from __future__ import annotations

import hashlib
import math
import re
import struct
import unicodedata
from collections import defaultdict
from dataclasses import dataclass, field
from datetime import datetime
from typing import Any, Iterable, Mapping, Sequence


TOKEN_RE = re.compile(r"[а-яёa-z0-9]+", re.IGNORECASE)


def normalize_text(value: str) -> str:
    """Normalize text for stable hashes and lexical matching, not display."""
    if not isinstance(value, str):
        raise TypeError("text must be a string")
    value = unicodedata.normalize("NFKC", value).lower().replace("ё", "е")
    return " ".join(TOKEN_RE.findall(value))


def content_hash(search_text: str) -> str:
    return hashlib.sha256(normalize_text(search_text).encode("utf-8")).hexdigest()


def search_text(title: str, body: str, metadata: Mapping[str, Any] | None = None) -> str:
    """Stable text representation; metadata is allow-listed to avoid IDs/PII."""
    metadata = metadata or {}
    facts = [str(metadata[key]) for key in ("venue", "district", "category") if metadata.get(key)]
    return "\n".join(part.strip() for part in (title, *facts, body) if part and part.strip())


@dataclass(frozen=True)
class Document:
    id: str
    title: str
    body: str
    metadata: Mapping[str, Any] = field(default_factory=dict)
    embedding: Sequence[float] | None = None
    updated_at: datetime | None = None

    @property
    def text(self) -> str:
        return search_text(self.title, self.body, self.metadata)

    @property
    def hash(self) -> str:
        return content_hash(self.text)


@dataclass(frozen=True)
class RetrievalResult:
    document: Document
    score: float
    lexical_rank: int | None = None
    semantic_rank: int | None = None


def filter_documents(documents: Iterable[Document], filters: Mapping[str, Any] | None, *, limit: int) -> list[Document]:
    """Return at most limit documents; all filters use equality or membership."""
    if limit < 1:
        return []
    filters = filters or {}
    selected = []
    for document in documents:
        if all(
            document.metadata.get(key) in expected if isinstance(expected, (set, frozenset, tuple, list))
            else document.metadata.get(key) == expected
            for key, expected in filters.items()
        ):
            selected.append(document)
            if len(selected) == limit:
                break
    return selected


def lexical_search(query: str, documents: Sequence[Document], *, limit: int) -> list[RetrievalResult]:
    """Dependency-free lexical baseline using BM25-like IDF-weighted overlap."""
    terms = set(normalize_text(query).split())
    if not terms or limit < 1:
        return []
    tokenized = [(document, normalize_text(document.text).split()) for document in documents]
    frequencies = defaultdict(int)
    for _, tokens in tokenized:
        for term in set(tokens):
            frequencies[term] += 1
    count = len(tokenized)
    ranked = []
    for document, tokens in tokenized:
        if not tokens:
            continue
        score = sum(math.log((count + 1) / (frequencies[term] + 0.5)) for term in terms if term in tokens)
        if score:
            ranked.append((score, document.id, document))
    return [RetrievalResult(document, score, lexical_rank=index)
            for index, (score, _, document) in enumerate(sorted(ranked, reverse=True)[:limit], 1)]


def cosine_similarity(left: Sequence[float], right: Sequence[float]) -> float:
    if len(left) != len(right) or not left:
        raise ValueError("vectors must be non-empty and have equal dimensions")
    dot = left_norm = right_norm = 0.0
    for x, y in zip(left, right):
        dot += x * y
        left_norm += x * x
        right_norm += y * y
    return dot / math.sqrt(left_norm * right_norm) if left_norm and right_norm else 0.0


def float16_vector(vector: Sequence[float]) -> tuple[float, ...]:
    """Round-trip IEEE-754 binary16 for compact-storage quality evaluation."""
    return tuple(struct.unpack("e", struct.pack("e", value))[0] for value in vector)


def semantic_search(query_embedding: Sequence[float], documents: Sequence[Document], *, limit: int) -> list[RetrievalResult]:
    if limit < 1:
        return []
    ranked = [(cosine_similarity(query_embedding, doc.embedding), doc.id, doc)
              for doc in documents if doc.embedding is not None]
    return [RetrievalResult(document, score, semantic_rank=index)
            for index, (score, _, document) in enumerate(sorted(ranked, reverse=True)[:limit], 1)]


def reciprocal_rank_fusion(*rankings: Sequence[RetrievalResult], limit: int, constant: int = 60) -> list[RetrievalResult]:
    """Deduplicate by document ID and deterministically combine ranked lists."""
    scores: dict[str, float] = defaultdict(float)
    documents: dict[str, Document] = {}
    ranks: dict[str, dict[str, int]] = defaultdict(dict)
    for kind, ranking in zip(("lexical", "semantic"), rankings):
        for rank, result in enumerate(ranking, 1):
            scores[result.document.id] += 1 / (constant + rank)
            documents[result.document.id] = result.document
            ranks[result.document.id][kind] = rank
    ordered = sorted(scores, key=lambda identifier: (-scores[identifier], identifier))[:limit]
    return [RetrievalResult(documents[item], scores[item], ranks[item].get("lexical"), ranks[item].get("semantic"))
            for item in ordered]


def hybrid_search(query: str, documents: Iterable[Document], *, filters: Mapping[str, Any] | None = None,
                  query_embedding: Sequence[float] | None = None, candidate_limit: int = 200,
                  lexical_limit: int = 20, semantic_limit: int = 20, result_limit: int = 5) -> list[RetrievalResult]:
    """Bounded retrieval: caller must provide SQL-filtered iterable in production."""
    candidates = filter_documents(documents, filters, limit=candidate_limit)
    lexical = lexical_search(query, candidates, limit=lexical_limit)
    semantic = semantic_search(query_embedding, candidates, limit=semantic_limit) if query_embedding else []
    if not semantic:
        return lexical[:result_limit]
    if not lexical:
        return semantic[:result_limit]
    return reciprocal_rank_fusion(lexical, semantic, limit=result_limit)
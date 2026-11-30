"""Reproducible isolated Hybrid RAG benchmark; no production tables are modified.

Run from the backend container so psycopg/openai dependencies are available:
  docker compose exec -T backend python - < data/experiments/rag_benchmark.py
The script uses a PostgreSQL TEMP table only, and writes one JSON result under
data/experiments/out/rag/. Pass --embeddings only after confirming API budget.
"""
from __future__ import annotations

import json
import math
import os
import resource
import sys
import time
from pathlib import Path

import psycopg

ROOT = Path("/app") if Path("/app").exists() else Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT))
from voice.rag.core import Document, RetrievalResult, float16_vector, hybrid_search, lexical_search, semantic_search
from voice.rag.embeddings import EmbeddingClient

OUT = Path(__file__).resolve().parents[3] / "data" / "experiments" / "out" / "rag"

TOPICS = [
    ("concert", "Концерт", "после концерта спрос у главного входа", "Центр"),
    ("match", "Матч", "после матча пассажиры выходят из спорткомплекса", "Губинский"),
    ("theatre", "Спектакль", "театр публикует афишу и время начала", "Центр"),
    ("cinema", "Киносеанс", "кинотеатр заканчивает вечерний сеанс", "Центр"),
    ("airport", "Прилёт", "самолёт прибывает в аэропорт вечером", "Аэропорт"),
    ("weather", "Снегопад", "снег и ветер увеличивают время подачи", "Сайсары"),
    ("road", "Перекрытие", "на улице ограничено движение и нужен объезд", "Центр"),
    ("demand_now", "Спрос сейчас", "сейчас больше заказов в центральном округе", "Центр"),
    ("demand_later", "Спрос через полчаса", "через тридцать минут спрос в губинском округе", "Губинский"),
    ("earning", "Заработок", "в субботу вечером высокий доход рублей в час", "Центр"),
    ("home", "По пути домой", "поездка приближает водителя к району Сайсары", "Сайсары"),
    ("area", "Рабочий район", "подача и высадка только внутри выбранного района", "Центр"),
]

QUERIES = [
    ("Где ждать пассажиров после концерта", "concert"), ("будут заказы когда шоу закончится", "concert"),
    ("когда закончится игра", "match"), ("заказы у спортивной арены после матча", "match"),
    ("что сегодня в театре", "theatre"), ("афиша спектаклей", "theatre"),
    ("когда кончится фильм", "cinema"), ("люди выйдут из кино", "cinema"),
    ("рейс прилетает вечером", "airport"), ("стоит ехать к аэропорту", "airport"),
    ("снег ветер подача", "weather"), ("плохая погода задержит машину", "weather"),
    ("где дорога закрыта", "road"), ("объезд перекрытия", "road"),
    ("куда ехать сейчас", "demand_now"), ("где спрос прям щас", "demand_now"),
    ("а через полчаса", "demand_later"), ("через 30 минут где заказы", "demand_later"),
    ("где выгодно в субботу вечером", "earning"), ("доход за час вечером", "earning"),
    ("возьми заказ в сторону Сайсар", "home"), ("еду домой по пути", "home"),
    ("работаю ток в центре", "area"), ("только заказы внутри района", "area"),
]

def corpus():
    documents = []
    for topic, title, fact, district in TOPICS:
        for variant in range(10):
            documents.append(Document(f"{topic}-{variant}", f"{title} {variant + 1}",
                                      f"{fact}. Обновление {variant + 1}.", {"topic": topic, "district": district}))
    queries = QUERIES + [(f"{text} вариант {number}", topic) for number in range(1, 3) for text, topic in QUERIES]
    return documents, queries[:60]

def percentile(values, ratio):
    values = sorted(values); return values[math.ceil(len(values) * ratio) - 1]

def metrics(rankings, expected):
    hits = [bool(ranking) and ranking[0].document.id.startswith(topic)
            for ranking, topic in zip(rankings, expected)]
    return {"recall_at_1": round(sum(hits) / len(hits), 4), "queries": len(hits)}

def fts(documents, queries, configuration):
    timings, rankings = [], []
    with psycopg.connect(host=os.environ["POSTGRES_HOST"], dbname=os.environ["POSTGRES_DB"],
                         user=os.environ["POSTGRES_USER"], password=os.environ["POSTGRES_PASSWORD"]) as conn:
        with conn.cursor() as cur:
            cur.execute("CREATE TEMP TABLE rag_benchmark (id text primary key, body text not null, topic text not null)")
            cur.executemany("INSERT INTO rag_benchmark VALUES (%s,%s,%s)", [(d.id, d.text, d.metadata["topic"]) for d in documents])
            cur.execute(f"CREATE INDEX ON rag_benchmark USING GIN (to_tsvector('{configuration}', body))")
            for query, _ in queries:
                start = time.perf_counter(); cur.execute(f"SELECT id FROM rag_benchmark WHERE to_tsvector('{configuration}', body) @@ plainto_tsquery('{configuration}', %s) ORDER BY ts_rank(to_tsvector('{configuration}', body), plainto_tsquery('{configuration}', %s)) DESC, id LIMIT 1", (query, query)); row = cur.fetchone(); timings.append((time.perf_counter() - start) * 1000)
                rankings.append([RetrievalResult(Document(row[0], "", "", {"topic": row[0].rsplit("-", 1)[0]}), 1)] if row else [])
    return timings, rankings

def sql_metadata(documents, queries):
    timings, rankings = [], []
    with psycopg.connect(host=os.environ["POSTGRES_HOST"], dbname=os.environ["POSTGRES_DB"],
                         user=os.environ["POSTGRES_USER"], password=os.environ["POSTGRES_PASSWORD"]) as conn:
        with conn.cursor() as cur:
            cur.execute("CREATE TEMP TABLE rag_sql_benchmark (id text primary key, topic text not null)")
            cur.executemany("INSERT INTO rag_sql_benchmark VALUES (%s,%s)", [(d.id, d.metadata["topic"]) for d in documents])
            cur.execute("CREATE INDEX ON rag_sql_benchmark (topic)")
            for _, topic in queries:
                start = time.perf_counter(); cur.execute("SELECT id FROM rag_sql_benchmark WHERE topic = %s ORDER BY id LIMIT 1", (topic,)); row = cur.fetchone(); timings.append((time.perf_counter() - start) * 1000)
                rankings.append([RetrievalResult(Document(row[0], "", "", {"topic": topic}), 1)] if row else [])
    return timings, rankings

def main():
    documents, queries = corpus(); expected = [topic for _, topic in queries]
    if len(documents) < 100 or len(queries) < 50: raise SystemExit("benchmark corpus too small")
    lexical_times = []; lexical = []
    for query, _ in queries:
        start = time.perf_counter(); lexical.append(lexical_search(query, documents, limit=1)); lexical_times.append((time.perf_counter() - start) * 1000)
    simple_times, simple_rankings = fts(documents, queries, "simple")
    russian_times, russian_rankings = fts(documents, queries, "russian")
    sql_times, sql_rankings = sql_metadata(documents, queries)
    result = {"documents": len(documents), "queries": len(queries), "sql_metadata": {**metrics(sql_rankings, expected), "p50_ms": round(percentile(sql_times,.5), 4), "p95_ms": round(percentile(sql_times,.95), 4)}, "lexical": {**metrics(lexical, expected), "p50_ms": round(percentile(lexical_times,.5), 4), "p95_ms": round(percentile(lexical_times,.95),4)}, "fts_simple": {**metrics(simple_rankings, expected), "p50_ms": round(percentile(simple_times,.5),4), "p95_ms": round(percentile(simple_times,.95),4)}, "fts_russian": {**metrics(russian_rankings, expected), "p50_ms": round(percentile(russian_times,.5),4), "p95_ms": round(percentile(russian_times,.95),4)}, "peak_rss_kb": resource.getrusage(resource.RUSAGE_SELF).ru_maxrss}
    if "--embeddings" in sys.argv:
        for dimensions in (256, 512, 1536):
            client = EmbeddingClient(dimensions=dimensions)
            start = time.perf_counter(); document_records = client.embed_documents(documents); documents_ms = (time.perf_counter() - start) * 1000
            doc_vectors = {record.document_id: record.vector for record in document_records}
            query_docs = [Document(f"q-{index}", query, "") for index, (query, _) in enumerate(queries)]
            start = time.perf_counter(); query_vectors = client.embed_documents(query_docs); queries_ms = (time.perf_counter() - start) * 1000
            vector_docs = [Document(d.id, d.title, d.body, d.metadata, doc_vectors[d.id]) for d in documents]
            half_docs = [Document(d.id, d.title, d.body, d.metadata, float16_vector(doc_vectors[d.id])) for d in documents]
            semantic = [semantic_search(vector.vector, vector_docs, limit=1) for vector in query_vectors]
            half = [semantic_search(float16_vector(vector.vector), half_docs, limit=1) for vector in query_vectors]
            hybrid = [hybrid_search(query, vector_docs, query_embedding=vector.vector, result_limit=1) for (query, _), vector in zip(queries, query_vectors)]
            result[f"embedding_{dimensions}"] = {"bytes_per_vector_f32": dimensions * 4, "bytes_per_vector_f16": dimensions * 2, "document_request_ms": round(documents_ms, 2), "query_request_ms": round(queries_ms, 2), "input_tokens": client.usage_tokens, "semantic_f32": metrics(semantic, expected), "semantic_f16": metrics(half, expected), "hybrid": metrics(hybrid, expected)}
    OUT.mkdir(parents=True, exist_ok=True)
    name = "latest_embeddings.json" if "--embeddings" in sys.argv else "latest_offline.json"
    (OUT / name).write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps(result, ensure_ascii=False))

if __name__ == "__main__": main()

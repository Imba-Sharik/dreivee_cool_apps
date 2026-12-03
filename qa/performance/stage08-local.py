"""Compact probes for the isolated drivee-qa-103 backend process."""
import json
import os
from collections import Counter
from pathlib import Path
from time import perf_counter_ns, process_time_ns
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4

import django
from django.db import connection
from django.test import Client
from django.test.utils import CaptureQueriesContext
from redis import Redis

django.setup()

from voice.demo_intent import interpret, local_intent
from voice.demo_ride import initial_state, order_book
from voice.models import DemoRide
from voice.rag.cache import RagCache


def report(name, samples, cpu_ns, sql=0, redis=0, **extra):
    samples = sorted(samples)
    print(json.dumps(dict(scenario=name, n=len(samples), wall_ms=sum(samples)/1e6,
                          p50_ms=samples[(len(samples)-1)//2]/1e6,
                          p95_ms=samples[(len(samples)*95+99)//100-1]/1e6,
                          p99_ms=samples[(len(samples)*99+99)//100-1]/1e6,
                          cpu_ms=cpu_ns/1e6, sql=sql, redis=redis, external_http=0, **extra)))


def sample(name, operation, count, **extra):
    wall = []
    results = []
    cpu = process_time_ns()
    with CaptureQueriesContext(connection) as queries:
        for i in range(count):
            start = perf_counter_ns()
            results.append(operation(i))
            wall.append(perf_counter_ns()-start)
    statements = Counter(query["sql"].split(None, 1)[0].upper() for query in queries)
    report(name, wall, process_time_ns()-cpu, sql=len(queries), sql_verbs=dict(statements), **extra)
    return results


def json_bytes(value):
    return len(json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode())


class CountedRedis(Redis):
    requests = 0

    def execute_command(self, *args, **kwargs):
        self.requests += 1
        return super().execute_command(*args, **kwargs)


assert os.getenv("POSTGRES_DB") == "drivee_qa"
assert not any(os.getenv(key) for key in ("GROQ_API_KEY", "OPENAI_API_KEY", "FISH_AUDIO_API_KEY"))
client = Client()
opened = client.put(f"/api/demo/feed/{uuid4()}/")
opened_json = opened.json()
assert opened.status_code == 200 and opened_json["state"]["stage"] == "offer"
session = opened_json["session"]
snapshot_url = f"/api/demo/replay/{session}/"
revision = opened_json["state"]["revision"]
def snapshot(_):
    response = client.get(snapshot_url)
    assert response.status_code == 200
    return len(response.content)

sizes = sample("snapshot_warm", snapshot, 10, internal_requests=10)
print(json.dumps({"snapshot_response_bytes": sizes}))


def answer(_):
    global revision
    response = client.post("/api/voice/answer/", dict(transcript="Найди выгодный заказ", demo=dict(
        session=session, request_id=str(uuid4()), revision=revision)), content_type="application/json")
    answer_json = response.json()
    assert response.status_code == 200 and answer_json["status"] == "ok" and answer_json["state"]["stage"] == "offer"
    revision = answer_json["state"]["revision"]
    return len(response.content)

reply_sizes = sample("owned_fast_path_text", answer, 40, internal_requests=40)
ride = DemoRide.objects.get(pk=session)
receipts = ride.state["command_receipts"]
print(json.dumps({"state_bytes": json_bytes(ride.state), "receipts": len(receipts),
                  "receipt_bytes_min": min(map(json_bytes, receipts)), "receipt_bytes_max": max(map(json_bytes, receipts)),
                  "receipt_total_bytes": json_bytes(receipts), "answer_response_bytes_min": min(reply_sizes),
                  "answer_response_bytes_max": max(reply_sizes)}))

with connection.cursor() as cursor:
    cursor.execute("EXPLAIN (FORMAT JSON) SELECT state FROM voice_demoride WHERE id = %s AND owner = %s",
                   [ride.pk, ride.owner])
    print(json.dumps({"snapshot_plan": cursor.fetchone()[0]}))

durations = []
routes = 0
cpu = process_time_ns()
with Path("/tmp/drivee-stage08-golden.jsonl").open(encoding="utf-8-sig") as source:
    for line in source:
        case = json.loads(line)
        given = case["initial_state"]
        state = initial_state()
        state.update(stage=given.get("stage", "offer"), visible=given.get("visible_order_ids", state["visible"]),
                     focus=given.get("focus_order_id"), order=given.get("order_id"), price=given.get("price", 0),
                     pending=given.get("pending"), draft=given.get("draft"))
        state["earnings"].update(given.get("earnings") or {})
        orders = dict(order_book(state))
        for key, order in (given.get("orders") or {}).items():
            orders[key] = {**orders.get(key, {}), **order, "fare": order.get("fare_rub", 0),
                           "counter_limit": order.get("counter_limit_rub", 0)}
        state["orders"] = orders
        start = perf_counter_ns()
        cmd = local_intent(case["utterance"], state)
        durations.append(perf_counter_ns()-start)
        routes += cmd is not None
report("golden_local_routing", durations, process_time_ns()-cpu, routed=routes,
       internal_requests=0, correctness="Route coverage only; no simulated action or accuracy score")

def mock_model(**options):
    payloads.append({"bytes": json_bytes(options), "messages": len(options["input"]), "tools": len(options["tools"])})
    return SimpleNamespace(status="completed", output=[],
                           output_text='{"text":"Уточни запрос.","tts_text":"Уточни запрос."}')


history = [{"role": "user", "content": "Где спрос?"}, {"role": "assistant", "content": "Сравниваем зоны."}]
with (patch.dict(os.environ, {"OPENAI_MODEL": "gpt-4o-mini", "OPENAI_API_KEY": "mock-only"}),
      patch("voice.demo_intent.get_openai_client", return_value=SimpleNamespace(
          responses=SimpleNamespace(create=mock_model)))):
    for query in ("Почему дальняя подача невыгодна?", "Что по заказам вокруг?"):
        payloads = []
        sample("mock_llm_context", lambda _: list(interpret(query, ride.state, history, False, uuid4())), 10,
               internal_requests=0)
        assert payloads
        print(json.dumps({"mock_context": payloads[0], "requests": len(payloads)}))

with CountedRedis.from_url(os.environ["REDIS_URL"]) as connection_redis:
    cache = RagCache(connection_redis)
    key = str(uuid4())
    try:
        sample("redis_cold_miss", lambda _: cache.get_json("stage08", key), 1)
        assert cache.set_json("stage08", key, {"zone": "29", "samples": [4, 8]})
        before = connection_redis.requests
        hits = sample("redis_warm_hit", lambda _: cache.get_json("stage08", key), 10, redis=10)
        assert all(hits) and connection_redis.requests - before == 10
        storage_key = cache._key("cache", f"stage08:{key}")
        print(json.dumps({"redis_counted_commands": connection_redis.requests,
                          "cache_budget_bytes": cache.limits.budget_bytes,
                          "key_bytes": len(storage_key.encode()), "value_bytes": connection_redis.strlen(storage_key),
                          "memory_usage_bytes": connection_redis.memory_usage(storage_key),
                          "ttl_seconds": connection_redis.ttl(storage_key)}))
    finally:
        cache.invalidate("stage08", key)

import test from "node:test";
import assert from "node:assert/strict";
import { assertTargetPolicy } from "../environment-guard.mjs";

test("local runners allow named QA suites with one worker", () => {
  assert.deepEqual(assertTargetPolicy({ environment: "local", suite: "backtesting" }),
    { environment: "local", suite: "backtesting", workers: 1 });
});

test("production permits only a single minimal smoke session", () => {
  assert.deepEqual(assertTargetPolicy({ environment: "production", suite: "smoke", sessions: 1, requests: 10 }),
    { environment: "production", suite: "smoke", workers: 1, sessions: 1, requests: 10, max_requests: 10 });
});

test("production rejects backtesting, AI evaluation, and unknown suites", () => {
  for (const suite of ["backtesting", "ai_evaluation", "stress", "anything"]) {
    assert.throws(() => assertTargetPolicy({ environment: "production", suite }), /smoke suite/i);
  }
});

test("production rejects extra sessions, parallelism, or request count beyond the cap", () => {
  assert.throws(() => assertTargetPolicy({ environment: "production", suite: "smoke", sessions: 2 }), /one session/i);
  assert.throws(() => assertTargetPolicy({ environment: "production", suite: "smoke", workers: 2 }), /one worker/i);
  assert.throws(() => assertTargetPolicy({ environment: "production", suite: "smoke", requests: 11 }), /at most 10/i);
});

test("production rejects historical, destructive, provider, fault, and stress work", () => {
  for (const flag of ["historicalData", "destructive", "externalProviderCalls", "faultInjection", "stressTesting"]) {
    assert.throws(() => assertTargetPolicy({ environment: "production", suite: "smoke", [flag]: true }), /forbids/i);
  }
});

test("invalid environment and worker values fail closed", () => {
  assert.throws(() => assertTargetPolicy({ environment: "staging", suite: "smoke" }), /environment/i);
  assert.throws(() => assertTargetPolicy({ environment: "local", suite: "smoke", workers: 0 }), /one worker/i);
});

const LOCAL_SUITES = new Set(["smoke", "functional", "ai_evaluation", "backtesting", "fault_injection", "dataset_scan", "stress"]);
const PRODUCTION_REQUEST_LIMIT = 10;

export function assertTargetPolicy({
  environment = "local", suite, workers = 1, sessions = 1, requests = 0,
  historicalData = false, faultInjection = false, stressTesting = false,
  externalProviderCalls = false, destructive = false,
} = {}) {
  if (!new Set(["local", "production"]).has(environment)) throw new Error("environment must be local or production");
  if (!Number.isInteger(workers) || workers !== 1) throw new Error("QA policy requires exactly one worker");
  if (environment === "local") {
    if (!LOCAL_SUITES.has(suite)) throw new Error(`Unknown local QA suite: ${suite}`);
    return { environment, suite, workers };
  }
  if (suite !== "smoke") throw new Error("Production only permits the minimal smoke suite");
  if (sessions !== 1) throw new Error("Production smoke requires exactly one session");
  if (!Number.isInteger(requests) || requests < 0 || requests > PRODUCTION_REQUEST_LIMIT) {
    throw new Error(`Production smoke permits at most ${PRODUCTION_REQUEST_LIMIT} sequential requests`);
  }
  if (historicalData || faultInjection || stressTesting || externalProviderCalls || destructive) {
    throw new Error("Production smoke forbids historical scans, fault/stress tests, provider calls, and destructive operations");
  }
  return { environment, suite, workers, sessions, requests, max_requests: PRODUCTION_REQUEST_LIMIT };
}

export type LogDetails = { action: "announce" | "recommend" | "info"; order_id?: string; bid?: number };

type Event = {
  speaker: "driver" | "assistant";
  action: "command" | LogDetails["action"];
  order_id?: string;
  bid?: number;
  text: string;
  real: number;
};

export type LogEntry = {
  id: string;
  driver?: Event;
  assistant?: Event;
  completedChunks?: string[];
  revision?: number;
  playback?: { outcome: "completed" | "interrupted" | "failed"; ended_at: string;
    tts_ms?: Partial<Record<"request" | "headers" | "first_bytes", number>> };
  freshness?: { source: "browser_snapshot"; available: boolean; at: string };
  timing?: {
    outcome: string;
    capture_ms: number;
    speech_to_stop_ms?: number;
    audio_prepare_ms?: number;
    audio_bytes?: number;
    upload_kind?: "early" | "final";
    elapsed_ms: number;
    stt_ms?: number;
    provider_stt_ms?: number;
    answer_ms?: number;
    audio_start_ms?: number;
    audio_source?: string;
  };
};

type DemoLog = { start: number; entries: LogEntry[]; shiftStart?: string; shiftEnd?: string; sessionId?: string };
const storageKey = "drive-demo-log";
const activeKey = "drive-active-log";
const diagnosticOnlyLimit = 256;
let homeGeneration = 0;

function logKey() {
  try { return sessionStorage.getItem(activeKey) ?? storageKey; } catch { return storageKey; }
}

export function readDemoLog(key = logKey()): DemoLog | undefined {
  try {
    const value = sessionStorage.getItem(key);
    return value ? JSON.parse(value) : undefined;
  } catch {
    return undefined;
  }
}

export function startDemoLog(replay?: { session: string; start: string; end?: string; started_at: number }, homeSession?: string) {
  const key = replay ? `${storageKey}-${replay.session}` : storageKey;
  try { sessionStorage.setItem(activeKey, key); } catch { /* Storage may be disabled. */ }
  const existing = readDemoLog(key);
  if (existing) {
    if (!replay && homeSession && existing.sessionId && existing.sessionId !== homeSession) {
      resetHomeDemoLog(existing.sessionId);
    } else {
      const sessionId = replay?.session ?? homeSession;
      if (sessionId && !existing.sessionId || replay?.end && !existing.shiftEnd) {
        saveDemoLog(key, { ...existing, sessionId, shiftEnd: replay?.end ?? existing.shiftEnd });
      }
      return;
    }
  }
  saveDemoLog(key, { start: replay ? replay.started_at * 1000 : Date.now(), entries: [],
    shiftStart: replay?.start, shiftEnd: replay?.end, sessionId: replay?.session ?? homeSession });
}

export function resetHomeDemoLog(session: string | null) {
  homeGeneration++;
  const log = readDemoLog(storageKey);
  if (session && log?.entries.length) saveDemoLog(`${storageKey}-${session}`, log);
  sessionStorage.removeItem(storageKey);
}

function saveDemoLog(key: string, log: DemoLog) {
  try { sessionStorage.setItem(key, JSON.stringify(log)); } catch { /* Storage may be disabled. */ }
}

export function createLogEntry(id: string, speechEnd?: number, details: LogDetails = { action: "info" }) {
  const key = logKey();
  const generation = homeGeneration;
  const entry: LogEntry = readDemoLog(key)?.entries.find(item => item.id === id) ?? { id };
  function save() {
    if (key === storageKey && generation !== homeGeneration) return;
    const log = readDemoLog(key) ?? { start: speechEnd ?? Date.now(), entries: [] };
    log.entries = [...log.entries.filter(item => item.id !== id), entry];
    let excess = log.entries.filter(item => !item.driver && !item.assistant).length - diagnosticOnlyLimit;
    if (excess > 0) log.entries = log.entries.filter(item => item.driver || item.assistant || excess-- <= 0);
    saveDemoLog(key, log);
  }
  return {
    command(text: string) {
      if (entry.driver || speechEnd === undefined || !text.trim()) return;
      entry.driver = { speaker: "driver", action: "command", text, real: speechEnd };
      save();
    },
    details(value: LogDetails) {
      details = value;
      if (entry.driver) Object.assign(entry.driver, { order_id: value.order_id, bid: value.action === "info" ? value.bid : undefined });
      if (entry.assistant) Object.assign(entry.assistant, value);
      if (entry.driver || entry.assistant) save();
    },
    committedRevision(revision: number) {
      entry.revision = revision;
      save();
    },
    spoken(text: string, at = performance.timeOrigin + performance.now(), chunkId?: string) {
      if (chunkId !== undefined) {
        entry.completedChunks ??= [];
        if (entry.completedChunks.includes(chunkId)) return;
        entry.completedChunks.push(chunkId);
      }
      if (entry.assistant) entry.assistant.text += " " + text;
      else entry.assistant = { speaker: "assistant", ...details, text, real: at };
      save();
    },
    timing(value: LogEntry["timing"]) {
      entry.timing = value;
      save();
    },
    playback(outcome: NonNullable<LogEntry["playback"]>["outcome"],
      tts_ms?: NonNullable<LogEntry["playback"]>["tts_ms"]) {
      entry.playback = { outcome, ended_at: new Date().toISOString(), tts_ms };
      save();
    },
    recommendationOrder() {
      return details.action === "recommend" ? details.order_id : undefined;
    },
    freshness(available: boolean) {
      entry.freshness = { source: "browser_snapshot", available, at: new Date().toISOString() };
      save();
    },
  };
}

export type DemoLogEntryWriter = ReturnType<typeof createLogEntry>;

const shiftDate = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Yakutsk", year: "numeric", month: "2-digit", day: "2-digit" });
const columns = ["ts", "speaker", "order_id", "action", "bid", "text", "real_ts"];

export function logRows(log: DemoLog) {
  const replayTime = (value: string) => Date.parse(value.replace(" ", "T") + "Z");
  const shiftStart = log.shiftStart ? replayTime(log.shiftStart) : Date.parse(shiftDate.format(log.start) + "T18:00:00Z");
  const shiftEnd = log.shiftEnd ? replayTime(log.shiftEnd) : Infinity;
  return log.entries.flatMap(({ id, driver, assistant }) =>
    [driver, assistant].filter((event): event is Event => event !== undefined)
      .map(event => ({ ...event, entryId: id })))
    .sort((a, b) => a.real - b.real)
    .map(event => ({
      ...event,
      ts: new Date(Math.min(shiftEnd, shiftStart + Math.max(0, event.real - log.start)))
        .toISOString().slice(0, 19).replace("T", " "),
      real_ts: new Date(event.real).toISOString(),
    }));
}

export function logCsv(log: DemoLog) {
  const escape = (value?: string | number) => {
    const text = String(value ?? "");
    return /[",\r\n]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
  };
  const rows = logRows(log).map(({ ts, speaker, order_id, action, bid, text, real_ts }) =>
    [ts, speaker, order_id, action, bid, text, real_ts].map(escape).join(","));
  return [columns.join(","), ...rows].join("\r\n") + "\r\n";
}

export function logDiagnostics(log: DemoLog) {
  const rows = logRows(log);
  return {
    session_id: log.sessionId,
    acoustic: "NOT_MEASURED",
    clock: "browser_media_and_speech_markers",
    rows: rows.map(({ entryId, speaker }, i) => ({ row: i + 1, turn_id: entryId, speaker })),
    turns: log.entries.map(({ id, revision, timing, playback, freshness }) =>
      ({ turn_id: id, revision, timing, playback, freshness })),
  };
}

export function responseLatency({ driver, assistant }: LogEntry) {
  if (driver && assistant && assistant.real >= driver.real) {
    return Math.trunc(assistant.real) - Math.trunc(driver.real);
  }
}

export function medianLatency(values: number[]) {
  if (!values.length) return undefined;
  const sorted = values.slice().sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function baseSpeedScore(ms?: number) {
  if (ms === undefined) return undefined;
  if (ms <= 1000) return 20;
  if (ms <= 1500) return 16;
  if (ms <= 2000) return 12;
  if (ms <= 3000) return 6;
  return 0;
}

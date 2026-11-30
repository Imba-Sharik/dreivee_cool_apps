"use client";

import Link from "next/link";
import { AudioLines, List, RotateCcw } from "lucide-react";
import { useEffect, useState } from "react";
import { replaySessionKey, type ReplaySession } from "../demo-order";
import { VoiceRecorder } from "../voice-recorder";

function ShiftClock({ state }: { state: ReplaySession["state"] }) {
  const replay = state.replay;
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  if (!replay) return null;
  const asUtc = (value: string) => Date.parse(value.replace(" ", "T") + "Z");
  const stamp = Math.min(asUtc(replay.end), asUtc(replay.start) + Math.max(0, now - replay.started_at * 1000));
  return <span className="case-clock">Время смены <strong>{new Date(stamp).toISOString().slice(11, 19)}</strong></span>;
}

export default function ReplayDemo({ apiOrigin }: { apiOrigin: string }) {
  const [replay, setReplay] = useState<ReplaySession>();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  useEffect(() => {
    const controller = new AbortController();
    async function restore() {
      try {
        const id = sessionStorage.getItem(replaySessionKey);
        if (!id) return;
        const response = await fetch(`${apiOrigin}/api/demo/replay/${id}/`, { signal: controller.signal });
        if (response.ok) setReplay(await response.json());
      } catch {
        if (!controller.signal.aborted) setError("Не удалось восстановить смену.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void restore();
    return () => controller.abort();
  }, [apiOrigin]);

  async function start() {
    setLoading(true);
    setError("");
    try {
      const response = await fetch(`${apiOrigin}/api/demo/replay/`, { method: "POST" });
      if (!response.ok) {
        const body = await response.json().catch(() => undefined);
        setError(body?.detail ?? "Не удалось открыть смену.");
        return;
      }
      const result: ReplaySession = await response.json();
      try { sessionStorage.setItem(replaySessionKey, result.session); } catch { /* Can still play in this tab. */ }
      setReplay(result);
    } catch {
      setError("Сервер смены недоступен.");
    } finally {
      setLoading(false);
    }
  }

  return <div className="drive-shell case-shell">
      <header className="case-playbar">
        <Link className="drive-brand" href="/" aria-label="Drive Assistant, основное демо"><AudioLines aria-hidden="true" /> Drive Assistant</Link>
        <div className="case-shift"><h1>Смена №70736</h1>{replay ? <ShiftClock state={replay.state} /> :
          <p>1 декабря 2025 · 07:08:54–07:18:54</p>}</div>
        <div className="case-actions">
          {replay && <Link className="docs-link case-mobile-logs" href="/logs" aria-label="Логи ответов"><List size={16} /></Link>}
          <button className={replay ? "docs-link case-restart" : "case-start"} type="button" disabled={loading} onClick={start}>
            {replay && <RotateCcw size={15} aria-hidden="true" />}
            {replay ? "Начать заново" : "Начать смену"}
          </button>
        </div>
      </header>
    <main className="case-replay">
      {error && <p role="alert">{error}</p>}
      {replay && <VoiceRecorder key={replay.session} apiOrigin={apiOrigin} replaySession={replay} />}
    </main>
    {replay && <footer className="drive-footer"><Link className="docs-link" href="/logs"><List size={16} /> Логи ответов</Link></footer>}
  </div>;
}

"use client";

import Link from "next/link";
import { List, RotateCcw, Workflow } from "lucide-react";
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

type Shift = Pick<NonNullable<ReplaySession["state"]["replay"]>, "shift_id" | "start" | "end">;

function shiftTime({ start, end }: Shift) {
  const date = new Intl.DateTimeFormat("ru-RU", { dateStyle: "long", timeZone: "UTC" });
  return `${date.format(new Date(start.slice(0, 10) + "T00:00:00Z"))} · ${start.slice(11, 19)}–${end.slice(11, 19)}`;
}

type ArchiveShift = Shift & { driver_id?: number; rides?: number; earnings?: number; preview_start: string; preview_end: string };

function ShiftSearch({ apiOrigin }: { apiOrigin: string }) {
  const [value, setValue] = useState("");
  const [query, setQuery] = useState<{ id: string }>();
  const [match, setMatch] = useState<ArchiveShift>();
  const [status, setStatus] = useState("");
  useEffect(() => {
    if (!query) return;
    const controller = new AbortController();
    async function find(id: string) {
      try {
        const response = await fetch(`${apiOrigin}/api/demo/replay/?shift_id=${encodeURIComponent(id)}`,
          { signal: controller.signal, cache: "no-store" });
        if (!response.ok) throw new Error(response.status === 404 ? "Смена с таким номером не найдена." :
          response.status === 400 ? "Введите корректный номер смены." : "Архив смен временно недоступен.");
        const data: ArchiveShift = await response.json();
        if (!controller.signal.aborted) { setMatch(data); setStatus(""); }
      } catch (error) {
        if (!controller.signal.aborted) setStatus(error instanceof TypeError ? "Нет связи с архивом." :
          error instanceof Error ? error.message : "Не удалось найти смену.");
      }
    }
    void find(query.id);
    return () => controller.abort();
  }, [query, apiOrigin]);
  return <section className="shift-search" aria-label="Поиск по архиву смен">
    <form onSubmit={event => {
      event.preventDefault();
      setMatch(undefined);
      setStatus("Ищем смену…");
      setQuery({ id: value.trim() });
    }}>
      <label htmlFor="shift-number">Номер смены</label>
      <div><input id="shift-number" type="text" inputMode="numeric" pattern="[1-9][0-9]{0,9}" required
        placeholder="Например, 1" value={value} onChange={event => {
          setValue(event.target.value); setQuery(undefined); setMatch(undefined); setStatus("");
        }} />
        <button type="submit" className="case-start">Найти</button></div>
    </form>
    <div aria-live="polite">
      {status && <p>{status}</p>}
      {match && <article>
        <h2>Смена №{match.shift_id}</h2>
        <p>{shiftTime(match)}</p>
        {match.driver_id !== undefined && <p>Водитель №{match.driver_id} · Поездок за смену: {match.rides} · Заработок: {match.earnings?.toLocaleString("ru-RU")} ₽</p>}
        <Link className="docs-link" href={`/replay/?shift=${match.shift_id}`}>Открыть фрагмент {match.preview_start.slice(11, 19)}–{match.preview_end.slice(11, 19)}</Link>
      </article>}
    </div>
  </section>;
}

export default function ReplayDemo({ apiOrigin, shift }: { apiOrigin: string; shift?: string }) {
  const [replay, setReplay] = useState<ReplaySession>();
  const [catalog, setCatalog] = useState<Shift[]>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [loading, setLoading] = useState(true);
  const key = shift === "70736" ? replaySessionKey : `${replaySessionKey}-${shift}`;

  useEffect(() => {
    const controller = new AbortController();
    async function open() {
      setLoading(true);
      setError("");
      try {
        const url = `${apiOrigin}/api/demo/replay/`;
        if (shift === undefined) {
          const response = await fetch(url, { signal: controller.signal, cache: "no-store" });
          if (!response.ok) throw new Error("Не удалось загрузить смены.");
          const rows: Shift[] = await response.json();
          if (!controller.signal.aborted) setCatalog(rows);
          return;
        }
        if (!/^[1-9]\d*$/.test(shift)) throw new Error("Смена не найдена.");
        let session = crypto.randomUUID().toString();
        try {
          session = sessionStorage.getItem(key) || session;
          sessionStorage.setItem(key, session);
        } catch { /* Session can still run without browser storage. */ }
        const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" },
          signal: controller.signal, body: JSON.stringify({ shift_id: shift, session }) });
        if (!response.ok) throw new Error(response.status === 404 ? "Смена не найдена." : "Не удалось открыть смену.");
        const result: ReplaySession = await response.json();
        if (!controller.signal.aborted) setReplay(result);
      } catch (cause) {
        if (!controller.signal.aborted) setError(cause instanceof TypeError ? "Сервер смен недоступен." :
          cause instanceof Error ? cause.message : "Не удалось открыть смену.");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }
    void open();
    return () => controller.abort();
  }, [apiOrigin, shift, key, attempt]);

  function restart() {
    try { sessionStorage.removeItem(key); } catch { /* Storage may be disabled. */ }
    setReplay(undefined);
    setAttempt(value => value + 1);
  }

  return <div className="drive-shell case-shell">
    <header className="case-playbar">
      <Link className="docs-link" href={shift === undefined ? "/" : "/replay/"}>{shift === undefined ? "К демо" : "Все смены"}</Link>
      <div className="case-shift"><h1>{shift === undefined ? "Смены" : `Смена №${shift}`}</h1>
        {replay && <ShiftClock state={replay.state} />}</div>
      {replay && <div className="case-actions">
        <Link className="docs-link case-mobile-logs" href="/logs" aria-label="Логи ответов"><List size={16} /></Link>
        <button className="docs-link case-restart" type="button" disabled={loading} onClick={restart}><RotateCcw size={15} /> Начать заново</button>
      </div>}
    </header>
    <main className="case-replay">
      {shift === undefined && <ShiftSearch apiOrigin={apiOrigin} />}
      {error && <div role="alert">{error} <button type="button" className="docs-link" onClick={restart}>Повторить</button></div>}
      {loading && <p role="status">Загрузка…</p>}
      {shift === undefined && catalog && <nav className="shift-catalog" aria-label="Выбор смены">
        <h2>Подготовленные фрагменты</h2>
        {catalog.map(row => <Link key={row.shift_id} href={`/replay/?shift=${row.shift_id}`}>
          <strong>Смена №{row.shift_id}</strong><span>{shiftTime(row)}</span>
        </Link>)}
        {!catalog.length && <p>Доступных смен пока нет.</p>}
      </nav>}
      {replay && <VoiceRecorder key={replay.session} apiOrigin={apiOrigin} replaySession={replay} />}
    </main>
    {replay && <footer className="drive-footer"><Link className="docs-link" href="/logs"><List size={16} /> Логи ответов</Link>
      <Link className="docs-link" href="/architecture/"><Workflow size={16} /> Архитектура</Link></footer>}
  </div>;
}

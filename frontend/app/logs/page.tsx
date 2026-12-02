"use client";

import { ArrowLeft, ChevronDown, Download } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { logCsv, logDiagnostics, logRows, medianLatency, readDemoLog, responseLatency, type LogEntry } from "../demo-log";
import styles from "./logs.module.css";

const time = new Intl.DateTimeFormat("ru-RU", {
  timeZone: "Asia/Yakutsk", hour: "2-digit", minute: "2-digit", second: "2-digit", fractionalSecondDigits: 3,
});
const actions = { command: "Команда", announce: "Уведомление", recommend: "Рекомендация", info: "Ответ" };
const outcomes: Record<string, string> = {
  playing: "Началось воспроизведение", stt_error: "Ошибка распознавания", answer_error: "Ответ не получен",
  audio_error: "Ошибка озвучки", audio_blocked: "Звук заблокирован", cancelled: "Отменено",
};
const seconds = new Intl.NumberFormat("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const duration = (ms?: number) => ms === undefined ? "—" : `${seconds.format(ms / 1000)} с`;
const money = new Intl.NumberFormat("ru-RU", { style: "currency", currency: "RUB", maximumFractionDigits: 0 });

function TurnRow({ entry, events }: { entry: LogEntry; events: ReturnType<typeof logRows> }) {
  const { driver, assistant, timing } = entry;
  const latency = responseLatency(entry);
  const orderId = assistant?.order_id ?? driver?.order_id;
  const bid = assistant?.bid ?? driver?.bid;
  const stages = [
    ["До отправки записи", timing?.capture_ms],
    ["Распознавание", timing?.stt_ms],
    ["Из них Groq", timing?.provider_stt_ms],
    ["Подготовка ответа", timing?.answer_ms],
    ["От ответа до звука", timing?.audio_start_ms],
    ["До остановки", assistant ? undefined : timing?.elapsed_ms],
  ] as const;

  return <tr>
    <td className={styles.numeric}>{events[0]?.ts.slice(11) ?? "—"}</td>
    <td>{driver?.text ?? (assistant ? "—" : "Текст команды недоступен")}</td>
    <td>
      {assistant && assistant.action !== "info" && <span className={styles.kind}>{actions[assistant.action]}</span>}
      <p className={styles.utterance}>{assistant?.text ?? (timing ? outcomes[timing.outcome] : "Ожидаем ответ")}</p>
      {entry.playback && entry.playback.outcome !== "completed" &&
        <p>Воспроизведение прервано. В CSV сохранены завершённые фрагменты.</p>}
      {entry.freshness?.available === false && <p>Заказ больше недоступен.</p>}
      <details className={styles.details}>
        <summary><ChevronDown size={14} aria-hidden="true" /> Время и этапы</summary>
      {events.length > 0 && <dl className={styles.times}>
        {events.map(event => <div key={event.speaker}>
          <dt>{event.speaker === "driver" ? "Метка конца записи" : "Начало воспроизведения"}</dt>
          <dd><time dateTime={event.real_ts}>{time.format(event.real)}</time> <span>· {event.ts.slice(11)} в смене</span></dd>
        </div>)}
      </dl>}
      {timing && <dl className={styles.stages}>
        {stages.map(([label, value]) => value === undefined ? null : <div key={label}>
          <dt>{label}</dt><dd>{duration(value)}</dd>
        </div>)}
      </dl>}
      </details>
    </td>
    <td className={styles.numeric}><strong>{duration(latency)}</strong></td>
    <td className={styles.order}>
      {orderId ?? (bid === undefined ? "—" : null)}
      {bid !== undefined && <strong>{money.format(bid)}</strong>}
    </td>
  </tr>;
}

export default function LogsPage() {
  const [log, setLog] = useState<ReturnType<typeof readDemoLog>>();
  useEffect(() => { setLog(readDemoLog()); }, []);
  const rows = log ? logRows(log) : [];
  const eventsByEntry = new Map<string, typeof rows>();
  for (const row of rows) {
    const events = eventsByEntry.get(row.entryId);
    if (events) events.push(row);
    else eventsByEntry.set(row.entryId, [row]);
  }
  const entries = (log?.entries ?? []).slice().sort((a, b) =>
    (a.driver?.real ?? a.assistant?.real ?? Infinity) - (b.driver?.real ?? b.assistant?.real ?? Infinity));
  const latencies = entries.map(responseLatency).filter(value => value !== undefined);
  const median = medianLatency(latencies);
  function download(diagnostics = false) {
    if (!log) return;
    const url = URL.createObjectURL(new Blob([diagnostics ? JSON.stringify(logDiagnostics(log), null, 2) : logCsv(log)],
      { type: diagnostics ? "application/json" : "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = diagnostics ? "voice-diagnostics.json" : "log.csv";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return <main className={styles.page}>
    <Link className={styles.back} href={log?.shiftStart ? "/replay" : "/"}><ArrowLeft size={16} aria-hidden="true" /> К демо</Link>
    <header className={styles.header}>
      <h1>Логи ответов</h1>
      <div>
        <button className={styles.download} onClick={() => download()} disabled={!rows.length}>
          <Download size={17} aria-hidden="true" /> Скачать log.csv
        </button>
        <button className={styles.download} onClick={() => download(true)} disabled={!entries.length}>Скачать диагностику</button>
      </div>
    </header>
    <dl className={styles.metrics}>
      <div><dt>Голосовые команды</dt><dd>{rows.filter(row => row.speaker === "driver").length}</dd></div>
      <div><dt>Диагностические пары</dt><dd>{latencies.length}</dd></div>
      <div><dt>Медиана по меткам браузера</dt><dd>{duration(median)}</dd></div>
      <div><dt>Акустическая задержка</dt><dd>Не измерена</dd></div>
    </dl>
    {entries.length ? <section aria-labelledby="journal-title">
      <h2 id="journal-title" className={styles.journalTitle}>Журнал демо</h2>
      <div className={styles.tableScroll} role="region" aria-labelledby="journal-title" tabIndex={0}>
        <table className={styles.table}>
          <thead><tr>
            <th scope="col">Время смены</th><th scope="col">Команда</th><th scope="col">Ответ помощника</th>
            <th scope="col">До начала звука</th><th scope="col">Заказ и ставка</th>
          </tr></thead>
          <tbody>{entries.map(entry =>
            <TurnRow key={entry.id} entry={entry} events={eventsByEntry.get(entry.id) ?? []} />)}
          </tbody>
        </table>
      </div>
    </section> : <p className={styles.empty}>Откройте демо в этой вкладке и произнесите голосовую команду. Реплики появятся здесь.</p>}
  </main>;
}

import { BookOpen, CalendarDays, ClipboardList, List, Workflow } from "lucide-react";
import Link from "next/link";

export function DemoLinks({ apiOrigin }: { apiOrigin: string }) {
  return <>
    <Link className="docs-link shift-picker-link" href="/replay/"><CalendarDays size={16} aria-hidden="true" /> Смены</Link>
    <Link className="docs-link scenarios-link" href="/scenarios/"><ClipboardList size={16} aria-hidden="true" /> Что решаем</Link>
    <Link className="docs-link architecture-link" href="/architecture/"><Workflow size={16} aria-hidden="true" /> Архитектура</Link>
    <Link className="docs-link" href="/logs"><List size={16} aria-hidden="true" /> Логи ответов</Link>
    <a className="docs-link" href={`${apiOrigin}/api/docs/`}><BookOpen size={16} aria-hidden="true" /> Документация API</a>
  </>;
}

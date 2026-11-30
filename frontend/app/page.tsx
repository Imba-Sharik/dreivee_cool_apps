import { AudioLines, BookOpen, List } from "lucide-react";
import Link from "next/link";
import { BackendStatus } from "./backend-status";
import { VoiceRecorder } from "./voice-recorder";

export default function Home() {
  const apiOrigin = process.env.NEXT_PUBLIC_API_ORIGIN ?? "";

  return (
    <div className="drive-shell">
      <header className="drive-header">
        <div className="drive-brand"><AudioLines aria-hidden="true" /> Drive Assistant</div>
      </header>
      <main><VoiceRecorder apiOrigin={apiOrigin} /></main>
      <footer className="drive-footer">
        <BackendStatus />
        <Link className="docs-link" href="/logs"><List size={16} aria-hidden="true" /> Логи ответов</Link>
        <a className="docs-link" href={`${apiOrigin}/api/docs/`}>
          <BookOpen size={16} aria-hidden="true" /> Документация API
        </a>
      </footer>
    </div>
  );
}

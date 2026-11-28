import { ArrowUpRight, AudioLines, BookOpen } from "lucide-react";
import { BackendStatus } from "./backend-status";
import { VoiceRecorder } from "./voice-recorder";

export default function Home() {
  const apiOrigin = process.env.NEXT_PUBLIC_API_ORIGIN ?? "";

  return (
    <main className="drive-shell">
      <header className="drive-header">
        <div className="drive-brand"><AudioLines aria-hidden="true" /> Drive Assistant</div>
        <a className="docs-link" href={`${apiOrigin}/api/docs/`}>
          <BookOpen size={16} aria-hidden="true" /> Swagger UI <ArrowUpRight size={14} aria-hidden="true" />
        </a>
      </header>
      <section className="drive-panel" aria-labelledby="drive-title">
        <div className="drive-hero">
          <div className="hero-copy">
            <p>Стенд голосового помощника водителя</p>
            <h1 id="drive-title">Drive<br /><span>Assistant</span></h1>
          </div>
          <div className="sound-art" aria-hidden="true">
            <div className="sound-core"><AudioLines /></div>
          </div>
        </div>
        <BackendStatus />
        <VoiceRecorder apiOrigin={apiOrigin} />
      </section>
    </main>
  );
}

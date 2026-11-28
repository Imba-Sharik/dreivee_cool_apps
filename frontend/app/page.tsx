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
      <VoiceRecorder apiOrigin={apiOrigin}>
        <BackendStatus />
      </VoiceRecorder>
    </main>
  );
}

import { BookOpen } from "lucide-react";
import { BackendStatus } from "./backend-status";
import { VoiceRecorder } from "./voice-recorder";

export default function Home() {
  const apiOrigin = process.env.NEXT_PUBLIC_API_ORIGIN ?? "";

  return (
    <div className="drive-shell">
      <VoiceRecorder apiOrigin={apiOrigin} />
      <footer className="drive-footer">
        <BackendStatus />
        <a className="docs-link" href={`${apiOrigin}/api/docs/`}>
          <BookOpen size={16} aria-hidden="true" /> Документация API
        </a>
      </footer>
    </div>
  );
}

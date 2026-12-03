import { AudioLines } from "lucide-react";
import { BackendStatus } from "./backend-status";
import { DemoLinks } from "./demo-links";
import { VoiceRecorder } from "./voice-recorder";
import { HomeDemoReset } from "./home-demo-reset";

export default function Home() {
  const apiOrigin = process.env.NEXT_PUBLIC_API_ORIGIN ?? "";

  return (
    <div className="drive-shell">
      <header className="drive-header">
        <div className="drive-brand"><AudioLines aria-hidden="true" /> Drive Assistant</div>
        <HomeDemoReset />
      </header>
      <main><VoiceRecorder apiOrigin={apiOrigin} settingsLinks={<DemoLinks apiOrigin={apiOrigin} />} /></main>
      <footer className="drive-footer demo-footer">
        <BackendStatus />
        <DemoLinks apiOrigin={apiOrigin} />
        <HomeDemoReset mobile />
      </footer>
    </div>
  );
}

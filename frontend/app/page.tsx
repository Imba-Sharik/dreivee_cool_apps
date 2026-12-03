import { AudioLines, GitBranch } from "lucide-react";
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
      <main><VoiceRecorder apiOrigin={apiOrigin} settingsLinks={<><DemoLinks apiOrigin={apiOrigin} /><HomeDemoReset mobile /></>} /></main>
      <footer className="drive-footer demo-footer">
        <BackendStatus />
        <DemoLinks apiOrigin={apiOrigin} />
        <a className="docs-link" href="https://github.com/NocarDvanSiegfried/dreivee_cool_apps">
          <GitBranch size={16} aria-hidden="true" /> GitHub проекта
        </a>
      </footer>
    </div>
  );
}

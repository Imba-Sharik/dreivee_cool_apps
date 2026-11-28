import { Activity } from "lucide-react";
import { Button } from "@/shared/ui/button";

export default function Home() {
  const apiOrigin = process.env.NEXT_PUBLIC_API_ORIGIN ?? "";

  return (
    <main className="mx-auto max-w-xl space-y-4 px-6 py-12">
      <h1 className="text-3xl font-semibold">Drive Assistant</h1>
      <p>Стенд голосового помощника водителя</p>
      <Button asChild>
        <a href={`${apiOrigin}/api/health/`}>
          <Activity aria-hidden="true" size={16} />
          Проверить доступность API
        </a>
      </Button>
    </main>
  );
}

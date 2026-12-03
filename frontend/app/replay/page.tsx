import ReplayDemo from "./replay-demo";

export default async function ReplayPage({ searchParams }: { searchParams: Promise<{ shift?: string; final?: string; full?: string }> }) {
  const { shift, final, full } = await searchParams;
  return <ReplayDemo key={final ?? (shift ? `${shift}-${full ?? ""}` : "list")} shift={shift}
    fullArchive={full === "1"} finalSession={final} apiOrigin={process.env.NEXT_PUBLIC_API_ORIGIN ?? ""} />;
}

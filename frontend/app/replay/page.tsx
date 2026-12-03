import ReplayDemo from "./replay-demo";

export default async function ReplayPage({ searchParams }: { searchParams: Promise<{ shift?: string; final?: string }> }) {
  const { shift, final } = await searchParams;
  return <ReplayDemo key={final ?? shift ?? "list"} shift={shift} finalSession={final} apiOrigin={process.env.NEXT_PUBLIC_API_ORIGIN ?? ""} />;
}

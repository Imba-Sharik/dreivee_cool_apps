import ReplayDemo from "./replay-demo";

export default function ReplayPage() {
  return <ReplayDemo apiOrigin={process.env.NEXT_PUBLIC_API_ORIGIN ?? ""} />;
}

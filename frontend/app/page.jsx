export default function Home() {
  const apiOrigin = process.env.NEXT_PUBLIC_API_ORIGIN ?? "";

  return (
    <main>
      <h1>Drivee Copilot</h1>
      <p>Стенд голосового помощника водителя</p>
      <a href={`${apiOrigin}/api/health/`}>Проверить доступность API</a>
    </main>
  );
}

export const dynamic = 'force-dynamic';
export default async function Home() {
  let status = 'Unavailable';
  try {
    const response = await fetch(`${process.env.CORE_API_URL ?? 'http://localhost:4000'}/v1/health`, { cache: 'no-store', signal: AbortSignal.timeout(3000) });
    if (response.ok) status = 'Operational';
  } catch { /* A failed probe is shown as unavailable. */ }
  return <main><p>LYRIQ / CORE</p><h1>Infrastructure Console</h1><p>API and database: {status}</p><p>Alpha foundation � 0.1.0</p></main>;
}

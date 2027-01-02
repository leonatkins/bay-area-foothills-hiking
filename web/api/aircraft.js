// Vercel Serverless Function proxying live Bay Area ADS-B aircraft traffic from airplanes.live.
export default async function handler(req, res) {
  const lat = Number(req.query?.lat ?? 37.4085);
  const lon = Number(req.query?.lon ?? -122.1795);
  const safeLat = Number.isFinite(lat) ? lat.toFixed(4) : '37.4085';
  const safeLon = Number.isFinite(lon) ? lon.toFixed(4) : '-122.1795';

  res.setHeader('Cache-Control', 's-maxage=10, stale-while-revalidate=15');
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3500);
    const up = await fetch(`https://api.airplanes.live/v2/point/${safeLat}/${safeLon}/20`, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    clearTimeout(timer);
    if (!up.ok) {
      return res.status(200).json({ aircraft: [] });
    }
    const json = await up.json();
    const raw = Array.isArray(json?.ac) ? json.ac : [];
    const aircraft = raw
      .filter((a) => Number.isFinite(a?.lat) && Number.isFinite(a?.lon) && Number.isFinite(a?.alt_baro))
      .slice(0, 12)
      .map((a) => ({
        hex: String(a.hex ?? ''),
        flight: String(a.flight ?? '').trim(),
        lat: Number(a.lat),
        lon: Number(a.lon),
        altM: Number(a.alt_baro) * 0.3048,
        gsMps: Number(a.gs ?? 120) * 0.514444,
        trackDeg: Number(a.track ?? 0),
        category: String(a.category ?? ''),
      }));
    return res.status(200).json({ aircraft });
  } catch {
    return res.status(200).json({ aircraft: [] });
  }
}

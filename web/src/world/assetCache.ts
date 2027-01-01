export const ASSET_CACHE_NAME = 'baf-shared-assets-v1';

function isCacheableUrl(url: string): boolean {
  if (url.startsWith('data:') || url.startsWith('file:') || url.startsWith('blob:')) return false;
  if (url.startsWith('/')) return typeof window !== 'undefined' && window.location.protocol.startsWith('http');
  return url.startsWith('http://') || url.startsWith('https://');
}

function resolveStorage(cacheStorage?: CacheStorage): CacheStorage | null {
  if (cacheStorage) return cacheStorage;
  return typeof caches !== 'undefined' ? caches : null;
}

/** Fetches a shared asset through the versioned browser Cache API when available. */
export async function cachedFetch(
  url: string,
  cacheStorage?: CacheStorage,
  fetchFn: typeof fetch = fetch
): Promise<Response> {
  const storage = resolveStorage(cacheStorage);
  if (!storage || !isCacheableUrl(url)) {
    return fetchFn(url);
  }
  try {
    const cache = await storage.open(ASSET_CACHE_NAME);
    const hit = await cache.match(url);
    if (hit) return hit;
    const res = await fetchFn(url);
    if (res.ok) {
      void cache.put(url, res.clone());
    }
    return res;
  } catch {
    return fetchFn(url);
  }
}

/** Progressively warms a tier of asset URLs in the background cache. */
export async function prefetchAssetTier(
  urls: string[],
  cacheStorage?: CacheStorage,
  fetchFn: typeof fetch = fetch
): Promise<{ cached: number; skipped: number }> {
  const storage = resolveStorage(cacheStorage);
  if (!storage) return { cached: 0, skipped: urls.length };
  let cached = 0;
  let skipped = 0;
  const cache = await storage.open(ASSET_CACHE_NAME);
  for (const url of urls) {
    if (!isCacheableUrl(url)) {
      skipped++;
      continue;
    }
    try {
      const existing = await cache.match(url);
      if (existing) {
        skipped++;
        continue;
      }
      const res = await fetchFn(url);
      if (res.ok) {
        await cache.put(url, res.clone());
        cached++;
      } else {
        skipped++;
      }
    } catch {
      skipped++;
    }
  }
  return { cached, skipped };
}

export async function clearAssetCache(cacheStorage?: CacheStorage): Promise<boolean> {
  const storage = resolveStorage(cacheStorage);
  if (!storage) return false;
  return storage.delete(ASSET_CACHE_NAME);
}

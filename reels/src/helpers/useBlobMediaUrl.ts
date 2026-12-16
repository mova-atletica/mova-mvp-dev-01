import { useEffect, useState } from "react";

type CacheEntry = {
  refs: number;
  url: string | null;
  error: string | null;
  promise: Promise<void>;
  revokeTimer: ReturnType<typeof setTimeout> | null;
};

/** Shared across CoverVideo / ProductInUse so we don't revoke a live blob. */
const cache = new Map<string, CacheEntry>();

function isPassthrough(src: string): boolean {
  // Same-origin / already-local: skip fetch→blob (54MB plates hang Remotion CLI).
  if (
    src.startsWith("blob:") ||
    src.startsWith("/") ||
    src.startsWith("data:") ||
    src.startsWith("sequence:") ||
    src.startsWith(window.location.origin + "/")
  ) {
    return true;
  }
  try {
    const u = new URL(src, window.location.href);
    if (u.origin === window.location.origin) return true;
    // Offline CLI static servers (CORS-enabled) — let <Video> fetch directly.
    if (u.hostname === "localhost" || u.hostname === "127.0.0.1") return true;
    return false;
  } catch {
    return false;
  }
}

function retainRemote(src: string): CacheEntry {
  const existing = cache.get(src);
  if (existing) {
    existing.refs += 1;
    if (existing.revokeTimer) {
      clearTimeout(existing.revokeTimer);
      existing.revokeTimer = null;
    }
    return existing;
  }

  const entry: CacheEntry = {
    refs: 1,
    url: null,
    error: null,
    revokeTimer: null,
    promise: Promise.resolve(),
  };

  entry.promise = (async () => {
    try {
      const res = await fetch(src, { mode: "cors", credentials: "omit" });
      if (!res.ok) throw new Error(`fetch ${res.status}`);
      const blob = await res.blob();
      // Another retain/release cycle may have replaced this entry.
      if (cache.get(src) !== entry) return;
      entry.url = URL.createObjectURL(blob);
    } catch (e) {
      if (cache.get(src) !== entry) return;
      entry.error = e instanceof Error ? e.message : "media fetch failed";
      // Fall back to original URL (Player may work; canvas draw may taint).
      entry.url = src;
    }
  })();

  cache.set(src, entry);
  return entry;
}

function releaseRemote(src: string) {
  const entry = cache.get(src);
  if (!entry) return;
  entry.refs = Math.max(0, entry.refs - 1);
  if (entry.refs > 0) return;

  // Delay revoke: Mediabunny / <video> may still be reading the blob after unmount
  // (Strict Mode, export scaffold swap). Immediate revoke → ERR_FILE_NOT_FOUND.
  if (entry.revokeTimer) clearTimeout(entry.revokeTimer);
  entry.revokeTimer = setTimeout(() => {
    const current = cache.get(src);
    if (!current || current.refs > 0) return;
    if (current.url && current.url.startsWith("blob:")) {
      URL.revokeObjectURL(current.url);
    }
    cache.delete(src);
  }, 60_000);
}

/**
 * Fetch a remote media URL into a same-origin blob: URL so HTMLVideoElement
 * can drawImage onto canvas without CORS taint (needed for web-renderer export).
 *
 * Uses a ref-counted module cache so multiple consumers of the same plate
 * share one blob and do not revoke it out from under Audio / Mediabunny.
 */
export function useBlobMediaUrl(src: string | null | undefined): {
  blobUrl: string | null;
  error: string | null;
  loading: boolean;
} {
  const [blobUrl, setBlobUrl] = useState<string | null>(() =>
    src && isPassthrough(src) ? src : null
  );
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(() =>
    Boolean(src && !isPassthrough(src))
  );

  useEffect(() => {
    if (!src) {
      setBlobUrl(null);
      setError(null);
      setLoading(false);
      return;
    }

    if (isPassthrough(src)) {
      setBlobUrl(src);
      setError(null);
      setLoading(false);
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError(null);

    const entry = retainRemote(src);
    void entry.promise.then(() => {
      if (cancelled) return;
      setBlobUrl(entry.url);
      setError(entry.error);
      setLoading(false);
    });

    return () => {
      cancelled = true;
      releaseRemote(src);
    };
  }, [src]);

  return { blobUrl, error, loading };
}

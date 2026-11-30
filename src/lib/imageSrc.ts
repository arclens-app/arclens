// Our own static logos (public/logos) load directly, which costs no server time.
// Everything else still goes through our proxy: browsers block some icon.horse
// responses when they are loaded directly, and imgbb needs its own Referer.
const DIRECT = /^(https:\/\/arclenz\.xyz\/logos\/|\/logos\/)/i

// The Blob store is locked until the files are moved out (due 9 Dec 2026), and
// every request to it still counts against the free plan's Blob operations,
// even when it is refused. Treat those URLs as missing so pages show their
// usual fallback. The stored URLs are left untouched for the move.
const LOCKED_BLOB = /\.blob\.vercel-storage\.com\//i
export const isLockedBlob = (url?: string | null): boolean => !!url && LOCKED_BLOB.test(url)

// An empty src makes the browser fire onError without sending any request.
// Our own logos load by path, so they also show on localhost and preview
// deployments (the files are served with Cross-Origin-Resource-Policy: same-site).
export function imageSrc(url: string): string {
  if (isLockedBlob(url)) return ""
  if (/^https:\/\/arclenz\.xyz\/logos\//i.test(url)) return url.slice("https://arclenz.xyz".length)
  return DIRECT.test(url) ? url : `/api/image-proxy?url=${encodeURIComponent(url)}`
}

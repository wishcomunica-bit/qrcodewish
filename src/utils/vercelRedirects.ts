import fs from 'node:fs';
import path from 'node:path';
import { normalizeSafeHttpTargetUrl } from './redirectHandler.ts';

export interface VercelRedirectRule {
  source: string;
  destination: string;
  permanent: boolean;
}

export type StaticRedirectResolution =
  | { status: 307 | 308; location: string; permanent: boolean }
  | { status: 404; location: null; permanent: false };

const QR_SLUG_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;

/**
 * Loads the static "redirects" list from vercel.json so local dev (server.ts)
 * mirrors Vercel Edge routing without querying any database.
 */
export function loadVercelRedirects(vercelJsonPath?: string): VercelRedirectRule[] {
  const candidates = vercelJsonPath
    ? [vercelJsonPath]
    : [path.resolve(process.cwd(), 'vercel.json')];

  for (const filePath of candidates) {
    try {
      if (!fs.existsSync(filePath)) continue;
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as {
        redirects?: unknown[];
      };
      if (!Array.isArray(parsed.redirects)) return [];
      return parsed.redirects
        .filter(
          (item): item is VercelRedirectRule =>
            typeof item === 'object' &&
            item !== null &&
            typeof (item as { source?: unknown }).source === 'string' &&
            typeof (item as { destination?: unknown }).destination === 'string'
        )
        .map((item) => ({
          source: item.source.trim(),
          destination: item.destination.trim(),
          permanent: Boolean(item.permanent),
        }));
    } catch {
      return [];
    }
  }
  return [];
}

/**
 * Resolves a QR Code slug strictly against the static vercel.json redirects list.
 * Returns HTTP 307 (permanent: false) when matched with a safe HTTP/HTTPS destination,
 * or HTTP 404 when the code is not listed or invalid.
 */
export function resolveVercelQrRedirect(
  slugRaw: string,
  redirects: VercelRedirectRule[]
): StaticRedirectResolution {
  const slug = String(slugRaw || '').trim();
  if (!QR_SLUG_REGEX.test(slug)) {
    return { status: 404, location: null, permanent: false };
  }

  const normalizedPath = `/q/${slug}`;
  const matched = redirects.find((rule) => {
    const cleanSource = rule.source.replace(/\/+$/, '');
    return cleanSource === normalizedPath;
  });

  if (!matched) {
    return { status: 404, location: null, permanent: false };
  }

  const safeDestination = normalizeSafeHttpTargetUrl(matched.destination);
  if (!safeDestination) {
    return { status: 404, location: null, permanent: false };
  }

  return {
    status: matched.permanent ? 308 : 307,
    location: safeDestination,
    permanent: matched.permanent,
  };
}

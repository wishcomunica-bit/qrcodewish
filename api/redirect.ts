import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

interface VercelRequest {
  method?: string;
  url?: string;
  query?: Record<string, string | string[] | undefined>;
  headers: Record<string, string | string[] | undefined>;
}

interface VercelResponse {
  status: (code: number) => VercelResponse;
  setHeader: (name: string, value: string) => void;
  send?: (body: string) => unknown;
  end: (body?: string) => unknown;
}

interface StaticRedirectRule {
  source: string;
  destination: string;
  permanent: boolean;
}

const SLUG_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;

function loadStaticRedirects(): StaticRedirectRule[] {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.join(process.cwd(), 'vercel.json'),
    path.resolve(currentDir, '..', 'vercel.json'),
    path.resolve(currentDir, '..', '..', 'vercel.json'),
  ];

  for (const candidate of candidates) {
    try {
      if (!fs.existsSync(candidate)) continue;
      const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8')) as {
        redirects?: unknown[];
      };
      if (!Array.isArray(parsed.redirects)) return [];
      return parsed.redirects
        .filter(
          (item): item is StaticRedirectRule =>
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
      // Try next candidate path
    }
  }
  return [];
}

function normalizeSafeHttpTargetUrl(raw: string): string | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed || trimmed.length > 2048 || /[\r\n\s]/.test(trimmed)) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname) return null;
    return trimmed;
  } catch {
    return null;
  }
}

function extractSlug(req: VercelRequest): string {
  const querySlug = req.query?.slug;
  const fromQuery = Array.isArray(querySlug) ? querySlug[0] : querySlug;
  if (typeof fromQuery === 'string' && fromQuery.trim()) {
    return fromQuery.trim();
  }
  const rawUrl = String(req.url || '');
  try {
    const parsed = new URL(rawUrl, 'https://localhost');
    const qsSlug = parsed.searchParams.get('slug');
    if (qsSlug && qsSlug.trim()) return qsSlug.trim();
    const match = parsed.pathname.match(/^\/(?:q|api\/q)\/([a-zA-Z0-9_-]+)\/?$/);
    if (match?.[1]) return match[1];
  } catch {
    const match = rawUrl.match(/\/(?:q|api\/q)\/([a-zA-Z0-9_-]+)/);
    if (match?.[1]) return match[1];
  }
  return '';
}

function sendPlain(res: VercelResponse, code: number, text: string, isHead: boolean): void {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  const target = res.status(code);
  if (isHead) {
    target.end();
    return;
  }
  if (typeof target.send === 'function') {
    target.send(text);
    return;
  }
  target.end(text);
}

/**
 * Fallback redirect handler (not invoked for /q/* on Vercel, since vercel.json handles /q/*
 * natively at the Edge). Resolves strictly from vercel.json with ZERO database/Firebase calls.
 */
export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  const method = String(req.method || 'GET').toUpperCase();
  const isHead = method === 'HEAD';

  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer-when-downgrade');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');

  if (method !== 'GET' && method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    sendPlain(res, 405, '405 Method Not Allowed', false);
    return;
  }

  const slug = extractSlug(req);
  if (!SLUG_REGEX.test(slug)) {
    sendPlain(res, 404, '404 Not Found', isHead);
    return;
  }

  const redirects = loadStaticRedirects();
  const targetPath = `/q/${slug}`;
  const matched = redirects.find((r) => r.source.replace(/\/+$/, '') === targetPath);

  if (!matched) {
    sendPlain(res, 404, '404 Not Found', isHead);
    return;
  }

  const destination = normalizeSafeHttpTargetUrl(matched.destination);
  if (!destination) {
    sendPlain(res, 404, '404 Not Found', isHead);
    return;
  }

  res.setHeader('Location', destination);
  res.status(matched.permanent ? 308 : 307).end();
}

export interface PublicRedirectRecord {
  slug: string;
  qrId: string;
  ownerId: string;
  productName?: string;
  targetUrl?: string;
  status?: string;
}

export type RedirectDecision =
  | { status: 307; location: string }
  | { status: 404; location: null };

const SLUG_REGEX = /^[a-zA-Z0-9]{3,32}$/;

/**
 * Validates permanent QR Code slug syntax (3..32 alphanumeric characters).
 * Supports sequential Vercel slugs (e.g. "qr1".."qr10", "qr11"...) as well as legacy 5..32 char slugs.
 */
export function isValidRedirectSlug(slug: string): boolean {
  return SLUG_REGEX.test(slug);
}

/**
 * Normalizes and strictly validates that a redirect destination uses http: or https:,
 * contains no whitespace or CRLF characters (blocking header injection),
 * and parses cleanly with the WHATWG URL parser.
 * For legacy documents that stored a bare domain (e.g. "www.google.com"), safely prefixes https://.
 */
export function normalizeSafeHttpTargetUrl(raw: string): string | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed || trimmed.length > 2048 || /[\r\n\s]/.test(trimmed)) {
    return null;
  }

  let candidate = trimmed;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate)) {
    if (candidate.startsWith('//') || !candidate.includes('.')) {
      return null;
    }
    candidate = `https://${candidate}`;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (!parsed.hostname) {
      return null;
    }
    return candidate;
  } catch {
    return null;
  }
}

export function isSafeHttpTargetUrl(raw: string): boolean {
  const trimmed = String(raw || '').trim();
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) {
    return false;
  }
  return normalizeSafeHttpTargetUrl(trimmed) !== null;
}

/**
 * Pure redirect resolution rule:
 * - Active QR Code with valid HTTP/HTTPS destination -> single HTTP 307 redirect directly to targetUrl
 * - Non-existent, disabled, archived, or missing/invalid destination -> HTTP 404 Not Found with no Location header
 * Never renders interstitial pages, never leaks previous destinations, never chains redirects.
 */
export function resolveDirectQrRedirect(
  record: PublicRedirectRecord | null | undefined
): RedirectDecision {
  if (!record) {
    return { status: 404, location: null };
  }

  const normalizedStatus = String(record.status || '').trim().toLowerCase();
  if (normalizedStatus !== 'active') {
    return { status: 404, location: null };
  }

  const safeTarget = normalizeSafeHttpTargetUrl(String(record.targetUrl || ''));
  if (!safeTarget) {
    return { status: 404, location: null };
  }

  return { status: 307, location: safeTarget };
}

export interface MinimalHttpRequest {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
}

export interface MinimalHttpResponse {
  setHeader: (name: string, value: string) => void;
  status: (code: number) => MinimalHttpResponse;
  send?: (body: string) => unknown;
  end: (body?: string) => unknown;
}

export interface DirectRedirectDeps {
  lookupRedirect: (slug: string) => Promise<PublicRedirectRecord | null>;
  recordScan?: (record: PublicRedirectRecord, req: MinimalHttpRequest) => Promise<void>;
  scheduleBackground?: (task: Promise<unknown>) => void;
}

/**
 * Applies strict no-cache & security headers so destination and status updates
 * take effect immediately on the very next scan without stale browser/proxy caches.
 */
export function applyStrictNoCacheHeaders(res: MinimalHttpResponse): void {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer-when-downgrade');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
}

function sendPlainError(res: MinimalHttpResponse, statusCode: number, text: string, isHead: boolean): void {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  const target = res.status(statusCode);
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

const MAX_FALLBACK_CACHE_SIZE = 500;
const fallbackActiveRedirects = new Map<string, PublicRedirectRecord>();

export function clearRedirectFallbackCache(): void {
  fallbackActiveRedirects.clear();
}

function rememberFallbackRedirect(slug: string, record: PublicRedirectRecord): void {
  if (fallbackActiveRedirects.size >= MAX_FALLBACK_CACHE_SIZE) {
    const oldestKey = fallbackActiveRedirects.keys().next().value;
    if (oldestKey) fallbackActiveRedirects.delete(oldestKey);
  }
  fallbackActiveRedirects.set(slug, record);
}

function getErrorHttpStatus(err: unknown): number {
  if (typeof err === 'object' && err !== null && 'status' in err) {
    const n = Number((err as { status?: unknown }).status);
    if (Number.isFinite(n)) return n;
  }
  const msg = err instanceof Error ? err.message : String(err || '');
  const match = msg.match(/\bstatus\s+(\d{3})\b/i);
  return match ? Number(match[1]) : 0;
}

/**
 * Shared server-side HTTP handler for /q/:slug used by Express (server.ts).
 *
 * Guarantees:
 * - Active QR with valid destination: exactly ONE HTTP 307 Temporary Redirect directly to Location: <targetUrl>
 * - Disabled, archived, missing, or unconfigured QR: HTTP 404 Not Found with NO Location header
 * - Zero interstitial HTML, zero client-side JS redirects, zero chained hops, zero caching
 * - Zero synchronous analytics wait: HTTP 307 is flushed immediately; analytics runs asynchronously afterward
 * - Always queries Firestore fresh first; only falls back to last-known active record if Firestore errors (e.g. 429/5xx)
 */
export async function executeDirectQrRedirect(
  slugRaw: string,
  req: MinimalHttpRequest,
  res: MinimalHttpResponse,
  deps: DirectRedirectDeps
): Promise<void> {
  const method = String(req.method || 'GET').toUpperCase();
  const isHead = method === 'HEAD';

  applyStrictNoCacheHeaders(res);

  if (method !== 'GET' && method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    sendPlainError(res, 405, '405 Method Not Allowed', false);
    return;
  }

  const slug = String(slugRaw || '').trim();
  if (!isValidRedirectSlug(slug)) {
    sendPlainError(res, 404, '404 Not Found', isHead);
    return;
  }

  let record: PublicRedirectRecord | null = null;
  let servedFromFallback = false;

  try {
    record = await deps.lookupRedirect(slug);
    const decision = resolveDirectQrRedirect(record);

    if (decision.status === 404) {
      fallbackActiveRedirects.delete(slug);
      sendPlainError(res, 404, '404 Not Found', isHead);
      return;
    }

    if (record) {
      rememberFallbackRedirect(slug, { ...record, targetUrl: decision.location, status: 'active' });
    }

    // Flush single native HTTP 307 Temporary Redirect IMMEDIATELY — zero analytics blocking!
    res.setHeader('Location', decision.location);
    res.status(307).end();
  } catch (err) {
    const errStatus = getErrorHttpStatus(err);
    const cached = fallbackActiveRedirects.get(slug);
    const cachedDecision = resolveDirectQrRedirect(cached);

    if (cached && cachedDecision.status === 307) {
      servedFromFallback = true;
      record = cached;
      res.setHeader('Location', cachedDecision.location);
      res.status(307).end();
    } else {
      if (errStatus === 429) {
        res.setHeader('Retry-After', '60');
        console.error('Erro no redirecionamento /q/:slug: cota do Firestore excedida (429 RESOURCE_EXHAUSTED).');
      } else {
        console.error('Erro no redirecionamento /q/:slug:', err);
      }
      sendPlainError(res, 503, '503 Service Unavailable', isHead);
      return;
    }
  }

  // Schedule non-PII analytics strictly AFTER the redirect response is dispatched (GET only; skip during fallback/quota errors)
  if (!isHead && !servedFromFallback && record && deps.recordScan) {
    const analyticsTask = Promise.resolve()
      .then(() => deps.recordScan!(record!, req))
      .catch(() => {
        // Never fail or crash the process on background analytics errors
      });

    if (typeof deps.scheduleBackground === 'function') {
      deps.scheduleBackground(analyticsTask);
    } else {
      void analyticsTask;
    }
  }
}

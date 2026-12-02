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

const SLUG_REGEX = /^[a-zA-Z0-9]{5,32}$/;

/**
 * Validates permanent QR Code slug syntax (5..32 alphanumeric characters).
 * Preserves full compatibility with existing 6..32 char slugs while supporting new 5-char short slugs.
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

/**
 * Shared server-side HTTP handler for /q/:slug used by both Express (server.ts)
 * and Vercel Serverless (api/q/[slug].ts).
 *
 * Guarantees:
 * - Active QR with valid destination: exactly ONE HTTP 307 Temporary Redirect directly to Location: <targetUrl>
 * - Disabled, archived, missing, or unconfigured QR: HTTP 404 Not Found with NO Location header
 * - Zero interstitial HTML, zero client-side JS redirects, zero chained hops, zero caching
 * - Zero synchronous analytics wait: HTTP 307 is flushed immediately; analytics runs asynchronously afterward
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

  try {
    const lookupStarted = performance.now();
    const record = await deps.lookupRedirect(slug);
    const lookupDurationMs = (performance.now() - lookupStarted).toFixed(1);
    res.setHeader('Server-Timing', `firestore;dur=${lookupDurationMs}`);

    const decision = resolveDirectQrRedirect(record);

    if (decision.status === 404) {
      sendPlainError(res, 404, '404 Not Found', isHead);
      return;
    }

    // Flush single native HTTP 307 Temporary Redirect IMMEDIATELY — zero analytics blocking!
    res.setHeader('Location', decision.location);
    res.status(307).end();

    // Schedule non-PII analytics strictly AFTER the redirect response is dispatched (GET only)
    if (!isHead && record && deps.recordScan) {
      const analyticsTask = Promise.resolve()
        .then(() => deps.recordScan!(record, req))
        .catch(() => {
          // Never fail or crash the process on background analytics errors
        });

      if (typeof deps.scheduleBackground === 'function') {
        deps.scheduleBackground(analyticsTask);
      } else {
        void analyticsTask;
      }
    }
  } catch (err) {
    console.error('Erro no redirecionamento /q/:slug:', err);
    sendPlainError(res, 503, '503 Service Unavailable', isHead);
  }
}

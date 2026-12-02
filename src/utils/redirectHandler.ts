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

const SLUG_REGEX = /^[a-zA-Z0-9]{6,32}$/;

/**
 * Validates permanent QR Code slug syntax (6..32 alphanumeric characters).
 */
export function isValidRedirectSlug(slug: string): boolean {
  return SLUG_REGEX.test(slug);
}

/**
 * Strictly validates that a redirect destination uses http: or https:,
 * contains no whitespace or CRLF characters (blocking header injection),
 * and parses cleanly with the WHATWG URL parser.
 */
export function isSafeHttpTargetUrl(raw: string): boolean {
  const trimmed = String(raw || '').trim();
  if (!trimmed || trimmed.length > 2048 || /[\r\n\s]/.test(trimmed)) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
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

  if (record.status !== 'active') {
    return { status: 404, location: null };
  }

  const targetUrl = String(record.targetUrl || '').trim();
  if (!isSafeHttpTargetUrl(targetUrl)) {
    return { status: 404, location: null };
  }

  return { status: 307, location: targetUrl };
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
    const record = await deps.lookupRedirect(slug);
    const decision = resolveDirectQrRedirect(record);

    if (decision.status === 404) {
      sendPlainError(res, 404, '404 Not Found', isHead);
      return;
    }

    // Record non-PII analytics on GET scans only (never on HEAD probes like `curl -I`)
    if (!isHead && record && deps.recordScan) {
      try {
        await Promise.race([
          deps.recordScan(record, req),
          new Promise<void>((resolve) => setTimeout(resolve, 1200)),
        ]);
      } catch {
        // Never block or fail a valid redirect due to analytics write errors
      }
    }

    // Single native HTTP 307 Temporary Redirect directly to final destination URL
    res.setHeader('Location', decision.location);
    res.status(307).end();
  } catch (err) {
    console.error('Erro no redirecionamento /q/:slug:', err);
    sendPlainError(res, 503, '503 Service Unavailable', isHead);
  }
}

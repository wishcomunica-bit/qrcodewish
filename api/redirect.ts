import crypto from 'node:crypto';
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

interface FirestoreRestConfig {
  projectId: string;
  databaseId: string;
  apiKey: string;
}

interface FirestoreRestValue {
  stringValue?: string;
  booleanValue?: boolean;
}

interface FirestoreRestDocument {
  fields?: Record<string, FirestoreRestValue>;
}

interface PublicRedirectRecord {
  slug: string;
  qrId: string;
  ownerId: string;
  targetUrl: string;
  status: string;
}

const FIRESTORE_REST_ORIGIN = 'https://firestore.googleapis.com/v1';
const SLUG_REGEX = /^[a-zA-Z0-9]{5,32}$/;
const RATE_LIMIT_MAX = 180;
const RATE_LIMIT_WINDOW_MS = 60_000;
const redirectBuckets = new Map<string, number[]>();

function getClientIp(headers: Record<string, string | string[] | undefined>): string {
  const xff = Array.isArray(headers['x-forwarded-for'])
    ? headers['x-forwarded-for'][0]
    : headers['x-forwarded-for'];
  if (xff) {
    const first = xff.split(',')[0]?.trim();
    if (first) return first.slice(0, 64);
  }
  const realIp = Array.isArray(headers['x-real-ip']) ? headers['x-real-ip'][0] : headers['x-real-ip'];
  return (realIp || 'unknown').trim().slice(0, 64) || 'unknown';
}

function checkRedirectRateLimit(ip: string): { allowed: boolean; retryAfterSeconds: number } {
  const now = Date.now();
  const cutoff = now - RATE_LIMIT_WINDOW_MS;
  if (redirectBuckets.size > 4000) {
    for (const [k, list] of redirectBuckets) {
      const kept = list.filter((t) => t > cutoff);
      if (kept.length === 0) redirectBuckets.delete(k);
      else redirectBuckets.set(k, kept);
    }
  }
  const active = (redirectBuckets.get(ip) || []).filter((t) => t > cutoff);
  if (active.length >= RATE_LIMIT_MAX) {
    redirectBuckets.set(ip, active);
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil(((active[0] ?? now) + RATE_LIMIT_WINDOW_MS - now) / 1000)),
    };
  }
  active.push(now);
  redirectBuckets.set(ip, active);
  return { allowed: true, retryAfterSeconds: 0 };
}

function stripQuotes(raw: string | undefined): string {
  const trimmed = String(raw || '').trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function loadAppletConfig(): Partial<{
  projectId: string;
  firestoreDatabaseId: string;
  apiKey: string;
}> {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.join(process.cwd(), 'firebase-applet-config.json'),
    path.resolve(currentDir, '..', 'firebase-applet-config.json'),
    path.resolve(currentDir, '..', '..', 'firebase-applet-config.json'),
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        return JSON.parse(fs.readFileSync(candidate, 'utf8'));
      }
    } catch {
      // Try next path
    }
  }
  return {};
}

const cachedAppletConfig = loadAppletConfig();

function getFirestoreConfig(): FirestoreRestConfig {
  const projectId =
    stripQuotes(process.env.VITE_FIREBASE_PROJECT_ID) ||
    stripQuotes(cachedAppletConfig.projectId) ||
    'qrcode-15add';
  const databaseId =
    stripQuotes(process.env.VITE_FIREBASE_DATABASE_ID) ||
    stripQuotes(cachedAppletConfig.firestoreDatabaseId) ||
    '(default)';
  const apiKey =
    stripQuotes(process.env.VITE_FIREBASE_API_KEY) ||
    stripQuotes(cachedAppletConfig.apiKey);

  return {
    projectId,
    databaseId: databaseId || '(default)',
    apiKey,
  };
}

function appendApiKey(url: string, apiKey: string): string {
  if (!apiKey) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}key=${encodeURIComponent(apiKey)}`;
}

function readStringField(doc: FirestoreRestDocument, key: string): string {
  const val = doc.fields?.[key]?.stringValue;
  return typeof val === 'string' ? val.trim() : '';
}

function resolveTargetUrlField(doc: FirestoreRestDocument): string {
  const keys = ['targetUrl', 'destinationUrl', 'redirectUrl', 'url', 'destination'];
  for (const key of keys) {
    const val = readStringField(doc, key);
    if (val) return val;
  }
  return '';
}

function resolveStatusField(doc: FirestoreRestDocument): string {
  const raw = readStringField(doc, 'status');
  if (raw) return raw.toLowerCase();
  const activeBool = doc.fields?.active?.booleanValue;
  if (typeof activeBool === 'boolean') {
    return activeBool ? 'active' : 'disabled';
  }
  return '';
}

function normalizeSafeHttpTargetUrl(raw: string): string | null {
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
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname) return null;
    return candidate;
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
    const match = parsed.pathname.match(/^\/(?:q|api\/q)\/([a-zA-Z0-9]+)\/?$/);
    if (match?.[1]) return match[1];
  } catch {
    // Fallback regex without URL parser
    const match = rawUrl.match(/\/(?:q|api\/q)\/([a-zA-Z0-9]+)/);
    if (match?.[1]) return match[1];
  }
  return '';
}

function classifyDevice(ua: string): 'mobile' | 'tablet' | 'desktop' | 'unknown' {
  const s = ua.toLowerCase();
  if (!s) return 'unknown';
  if (/ipad|tablet|playbook|silk|(android(?!.*mobi))/i.test(s)) return 'tablet';
  if (/mobile|iphone|ipod|android|blackberry|iemobile|opera mini/i.test(s)) return 'mobile';
  if (/mozilla|chrome|safari|firefox|edg|windows|macintosh|linux/i.test(s)) return 'desktop';
  return 'unknown';
}

function scheduleBackgroundTask(task: Promise<unknown>): void {
  const safeTask = task.catch(() => {});
  try {
    const ctxSymbol = Symbol.for('@vercel/request-context');
    const holder = (globalThis as Record<symbol, unknown>)[ctxSymbol] as
      | { get?: () => { waitUntil?: (p: Promise<unknown>) => void } | undefined }
      | undefined;
    const waitUntil = holder?.get?.()?.waitUntil;
    if (typeof waitUntil === 'function') {
      waitUntil(safeTask);
      return;
    }
  } catch {
    // Fallback to standard microtask
  }
  void safeTask;
}

async function fetchPublicRedirect(
  config: FirestoreRestConfig,
  slug: string
): Promise<PublicRedirectRecord | null> {
  const dbPath = `projects/${encodeURIComponent(config.projectId)}/databases/${encodeURIComponent(config.databaseId)}`;
  const rawUrl = `${FIRESTORE_REST_ORIGIN}/${dbPath}/documents/publicRedirects/${encodeURIComponent(slug)}`;
  const url = appendApiKey(rawUrl, config.apiKey);

  const response = await fetch(url, {
    method: 'GET',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(5000),
  });

  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new Error(`Firestore REST GET failed with status ${response.status}`);
  }

  const payload = (await response.json()) as FirestoreRestDocument;
  return {
    slug: readStringField(payload, 'slug') || slug,
    qrId: readStringField(payload, 'qrId'),
    ownerId: readStringField(payload, 'ownerId'),
    targetUrl: resolveTargetUrlField(payload),
    status: resolveStatusField(payload),
  };
}

async function recordScanAsync(
  config: FirestoreRestConfig,
  record: PublicRedirectRecord,
  req: VercelRequest
): Promise<void> {
  if (!config.projectId || !record.ownerId || !record.qrId || !record.slug) return;

  const eventId = `scan_${crypto.randomBytes(10).toString('hex')}`;
  const ua = String(req.headers['user-agent'] || '');
  const country = String(
    req.headers['x-vercel-ip-country'] ||
      req.headers['cf-ipcountry'] ||
      'Não identificado'
  ).slice(0, 64);
  const region = String(
    req.headers['x-vercel-ip-country-region'] || 'Não identificado'
  ).slice(0, 80);
  const now = new Date();
  const dayKey = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-${String(now.getUTCDate()).padStart(2, '0')}`;

  const dbPath = `projects/${encodeURIComponent(config.projectId)}/databases/${encodeURIComponent(config.databaseId)}`;
  const docPrefix = `projects/${config.projectId}/databases/${config.databaseId}/documents`;
  const commitUrl = appendApiKey(`${FIRESTORE_REST_ORIGIN}/${dbPath}/documents:commit`, config.apiKey);

  await fetch(commitUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({
      writes: [
        {
          update: {
            name: `${docPrefix}/scanEvents/${eventId}`,
            fields: {
              id: { stringValue: eventId },
              ownerId: { stringValue: record.ownerId },
              qrId: { stringValue: record.qrId },
              slug: { stringValue: record.slug },
              deviceCategory: { stringValue: classifyDevice(ua) },
              country: { stringValue: country },
              region: { stringValue: region },
              dayKey: { stringValue: dayKey },
            },
          },
          updateTransforms: [{ fieldPath: 'scannedAt', setToServerValue: 'REQUEST_TIME' }],
          currentDocument: { exists: false },
        },
        {
          transform: {
            document: `${docPrefix}/qrScanCounters/${record.slug}`,
            fieldTransforms: [
              { fieldPath: 'totalScans', increment: { integerValue: '1' } },
              { fieldPath: 'lastScannedAt', setToServerValue: 'REQUEST_TIME' },
            ],
          },
        },
      ],
    }),
    signal: AbortSignal.timeout(4000),
  });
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

  const limit = checkRedirectRateLimit(getClientIp(req.headers));
  if (!limit.allowed) {
    res.setHeader('Retry-After', String(limit.retryAfterSeconds));
    sendPlain(res, 429, '429 Too Many Requests', isHead);
    return;
  }

  const slug = extractSlug(req);
  if (!SLUG_REGEX.test(slug)) {
    sendPlain(res, 404, '404 Not Found', isHead);
    return;
  }

  const config = getFirestoreConfig();

  try {
    const record = await fetchPublicRedirect(config, slug);

    if (!record || record.status !== 'active') {
      sendPlain(res, 404, '404 Not Found', isHead);
      return;
    }

    const destination = normalizeSafeHttpTargetUrl(record.targetUrl);
    if (!destination) {
      sendPlain(res, 404, '404 Not Found', isHead);
      return;
    }

    // Immediate single HTTP 307 redirect directly to the dynamic destination URL
    res.setHeader('Location', destination);
    res.status(307).end();

    if (!isHead) {
      scheduleBackgroundTask(recordScanAsync(config, record, req));
    }
  } catch (err) {
    console.error('Erro no redirecionamento /q/:slug:', err);
    sendPlain(res, 503, '503 Service Unavailable', isHead);
  }
}

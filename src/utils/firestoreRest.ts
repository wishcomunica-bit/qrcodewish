import type { PublicRedirectRecord } from './redirectHandler';

export interface FirestoreRestConfig {
  projectId: string;
  databaseId: string;
  apiKey: string;
}

export interface ScanAnalyticsPayload {
  eventId: string;
  ownerId: string;
  qrId: string;
  slug: string;
  deviceCategory: 'mobile' | 'tablet' | 'desktop' | 'unknown';
  country: string;
  region: string;
  dayKey: string;
}

const FIRESTORE_REST_ORIGIN = 'https://firestore.googleapis.com/v1';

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

/**
 * Resolves Firestore project/database config once at module load time (reused across warm invocations).
 */
export function resolveFirestoreRestConfig(
  fallback: Partial<{ projectId: string; firestoreDatabaseId: string; apiKey: string }> = {}
): FirestoreRestConfig {
  const projectId = stripQuotes(process.env.VITE_FIREBASE_PROJECT_ID) || stripQuotes(fallback.projectId);
  const databaseId =
    stripQuotes(process.env.VITE_FIREBASE_DATABASE_ID) ||
    stripQuotes(fallback.firestoreDatabaseId) ||
    '(default)';
  const apiKey = stripQuotes(process.env.VITE_FIREBASE_API_KEY) || stripQuotes(fallback.apiKey);

  return {
    projectId,
    databaseId: databaseId || '(default)',
    apiKey,
  };
}

function buildDatabasePath(config: FirestoreRestConfig): string {
  return `projects/${encodeURIComponent(config.projectId)}/databases/${encodeURIComponent(config.databaseId)}`;
}

function appendApiKey(url: string, apiKey: string): string {
  if (!apiKey) return url;
  const sep = url.includes('?') ? '&' : '?';
  return `${url}${sep}key=${encodeURIComponent(apiKey)}`;
}

interface FirestoreRestValue {
  stringValue?: string;
  booleanValue?: boolean;
}

interface FirestoreRestDocument {
  fields?: Record<string, FirestoreRestValue>;
}

function readStringField(doc: FirestoreRestDocument, key: string): string {
  const val = doc.fields?.[key]?.stringValue;
  return typeof val === 'string' ? val.trim() : '';
}

function resolveTargetUrlField(doc: FirestoreRestDocument): string {
  const keys = ['targetUrl', 'destinationUrl', 'redirectUrl', 'url', 'destination'];
  for (const key of keys) {
    const value = readStringField(doc, key);
    if (value) return value;
  }
  return '';
}

function resolveStatusField(doc: FirestoreRestDocument): string {
  const rawStatus = readStringField(doc, 'status');
  if (rawStatus) return rawStatus.toLowerCase();
  const activeBool = doc.fields?.active?.booleanValue;
  if (typeof activeBool === 'boolean') {
    return activeBool ? 'active' : 'disabled';
  }
  return '';
}

/**
 * Single direct document GET by ID (`publicRedirects/{slug}`) via Firestore REST API v1.
 * - Zero heavy SDK initialization, zero WebChannel handshake, zero collection scans.
 * - Supports primary schema fields (`targetUrl`, `status`) and legacy field fallbacks safely.
 * - Enforces `firestore.rules` identically (`allow get: if isValidSlug(slug)`, `allow list: if false`).
 */
export async function fetchPublicRedirectFast(
  config: FirestoreRestConfig,
  slug: string,
  timeoutMs = 4000
): Promise<PublicRedirectRecord | null> {
  if (!config.projectId) {
    throw new Error('Firebase projectId is not configured.');
  }

  const dbPath = buildDatabasePath(config);
  const rawUrl = `${FIRESTORE_REST_ORIGIN}/${dbPath}/documents/publicRedirects/${encodeURIComponent(slug)}`;
  const url = appendApiKey(rawUrl, config.apiKey);

  const response = await fetch(url, {
    method: 'GET',
    headers: {
      Accept: 'application/json',
    },
    signal: AbortSignal.timeout(timeoutMs),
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

/**
 * Persists non-PII scan analytics (scanEvents create + qrScanCounters atomic +1)
 * in a single Firestore REST `documents:commit` call.
 * Designed strictly for asynchronous background execution AFTER the HTTP 307 redirect is flushed.
 */
export async function recordScanViaRest(
  config: FirestoreRestConfig,
  payload: ScanAnalyticsPayload,
  timeoutMs = 4000
): Promise<void> {
  if (!config.projectId || !payload.ownerId || !payload.qrId || !payload.slug) {
    return;
  }

  const dbPath = buildDatabasePath(config);
  const docPrefix = `projects/${config.projectId}/databases/${config.databaseId}/documents`;
  const commitUrl = appendApiKey(`${FIRESTORE_REST_ORIGIN}/${dbPath}/documents:commit`, config.apiKey);

  const body = {
    writes: [
      {
        update: {
          name: `${docPrefix}/scanEvents/${payload.eventId}`,
          fields: {
            id: { stringValue: payload.eventId },
            ownerId: { stringValue: payload.ownerId },
            qrId: { stringValue: payload.qrId },
            slug: { stringValue: payload.slug },
            deviceCategory: { stringValue: payload.deviceCategory },
            country: { stringValue: payload.country.slice(0, 64) },
            region: { stringValue: payload.region.slice(0, 80) },
            dayKey: { stringValue: payload.dayKey.slice(0, 10) },
          },
        },
        updateTransforms: [
          {
            fieldPath: 'scannedAt',
            setToServerValue: 'REQUEST_TIME',
          },
        ],
        currentDocument: {
          exists: false,
        },
      },
      {
        transform: {
          document: `${docPrefix}/qrScanCounters/${payload.slug}`,
          fieldTransforms: [
            {
              fieldPath: 'totalScans',
              increment: { integerValue: '1' },
            },
            {
              fieldPath: 'lastScannedAt',
              setToServerValue: 'REQUEST_TIME',
            },
          ],
        },
      },
    ],
  };

  await fetch(commitUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
}

/**
 * Schedules a non-blocking background task that survives after an HTTP response finishes
 * on Vercel Serverless (via Vercel's native `@vercel/request-context` `waitUntil`),
 * while cleanly running fire-and-forget on Express / standard Node.js runtimes.
 */
export function scheduleBackgroundTask(task: Promise<unknown>): void {
  const safeTask = task.catch(() => {
    // Analytics failures must never bubble up or affect redirect availability
  });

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
    // Fallback to standard Node.js microtask completion
  }

  void safeTask;
}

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

export class FirestoreRestError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'FirestoreRestError';
    this.status = status;
  }
}

let analyticsQuotaCooldownUntil = 0;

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
    throw new FirestoreRestError('Firebase projectId is not configured.', 500);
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
    if (response.status === 429) {
      analyticsQuotaCooldownUntil = Date.now() + 60_000;
    }
    throw new FirestoreRestError(
      `Firestore REST GET failed with status ${response.status}`,
      response.status
    );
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
  if (Date.now() < analyticsQuotaCooldownUntil) {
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

  const res = await fetch(commitUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (res.status === 429) {
    analyticsQuotaCooldownUntil = Date.now() + 60_000;
  }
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

export interface VerifiedAuthorizedUser {
  uid: string;
  email: string;
}

export type BearerAuthResult =
  | { ok: true; user: VerifiedAuthorizedUser }
  | { ok: false; status: 401 | 403; error: string };

/**
 * Verifies a Firebase ID Token via Identity Toolkit and enforces the Firestore
 * `/authorizedUsers/{email}` allowlist using the caller's own verified Bearer token.
 * Fails closed on any missing token, unverified email, inactive/missing allowlist doc,
 * or Firestore permission/network error.
 */
export async function verifyAuthorizedBearerToken(
  config: FirestoreRestConfig,
  authHeader: string | undefined,
  options: {
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
  } = {}
): Promise<BearerAuthResult> {
  const fetchFn = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 5000;

  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'Autenticação necessária.' };
  }
  const idToken = authHeader.slice(7).trim();
  if (!idToken || idToken.length > 8192 || !config.apiKey || !config.projectId) {
    return { ok: false, status: 401, error: 'Autenticação necessária.' };
  }

  try {
    const lookupRes = await fetchFn(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(config.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
        signal: AbortSignal.timeout(timeoutMs),
      }
    );
    if (!lookupRes.ok) {
      return { ok: false, status: 401, error: 'Sessão inválida ou expirada.' };
    }

    const lookupData = (await lookupRes.json()) as {
      users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
    };
    const fbUser = lookupData.users?.[0];
    if (!fbUser?.localId || fbUser.emailVerified !== true || !fbUser.email) {
      return {
        ok: false,
        status: 403,
        error:
          'Este endereço de e-mail não possui autorização para acessar a plataforma. Entre em contato com o administrador.',
      };
    }

    const normalizedEmail = fbUser.email.trim().toLowerCase();

    const dbPath = buildDatabasePath(config);
    const rawDocUrl = `${FIRESTORE_REST_ORIGIN}/${dbPath}/documents/authorizedUsers/${encodeURIComponent(normalizedEmail)}`;
    const docUrl = appendApiKey(rawDocUrl, config.apiKey);

    const authDocRes = await fetchFn(docUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (authDocRes.status === 200) {
      const docPayload = (await authDocRes.json()) as FirestoreRestDocument;
      if (docPayload.fields?.active?.booleanValue === true) {
        return { ok: true, user: { uid: fbUser.localId, email: normalizedEmail } };
      }
      return {
        ok: false,
        status: 403,
        error:
          'Este endereço de e-mail não possui autorização para acessar a plataforma. Entre em contato com o administrador.',
      };
    }

    return {
      ok: false,
      status: 403,
      error:
        'Este endereço de e-mail não possui autorização para acessar a plataforma. Entre em contato com o administrador.',
    };
  } catch {
    return {
      ok: false,
      status: 403,
      error:
        'Não foi possível validar a autorização da conta no momento. Tente novamente.',
    };
  }
}


import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

interface VercelRequest {
  method?: string;
  headers: Record<string, string | string[] | undefined>;
}

interface VercelResponse {
  status: (code: number) => VercelResponse;
  setHeader?: (name: string, value: string) => void;
  json: (body: unknown) => void;
}

const UNAUTHORIZED_EMAIL_MESSAGE =
  'Este endereço de e-mail não possui autorização para acessar a plataforma. Entre em contato com o administrador.';
const OFFICIAL_PUBLIC_QR_BASE_URL = 'https://clique-aqui-agora.vercel.app';

const RATE_LIMIT_MAX = 60;
const RATE_LIMIT_WINDOW_MS = 60_000;
const rateBuckets = new Map<string, number[]>();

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

function checkRateLimit(key: string): { allowed: boolean; retryAfterSeconds: number } {
  const now = Date.now();
  const cutoff = now - RATE_LIMIT_WINDOW_MS;
  if (rateBuckets.size > 2000) {
    for (const [k, list] of rateBuckets) {
      const kept = list.filter((t) => t > cutoff);
      if (kept.length === 0) rateBuckets.delete(k);
      else rateBuckets.set(k, kept);
    }
  }
  const active = (rateBuckets.get(key) || []).filter((t) => t > cutoff);
  if (active.length >= RATE_LIMIT_MAX) {
    rateBuckets.set(key, active);
    return {
      allowed: false,
      retryAfterSeconds: Math.max(1, Math.ceil(((active[0] ?? now) + RATE_LIMIT_WINDOW_MS - now) / 1000)),
    };
  }
  active.push(now);
  rateBuckets.set(key, active);
  return { allowed: true, retryAfterSeconds: 0 };
}

function stripEnv(raw: string | undefined): string {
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

function normalizeOrigin(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}

function isAiStudioHost(raw: string): boolean {
  const value = String(raw || '').trim().toLowerCase();
  if (!value) return false;
  let host = value;
  try {
    host = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`).hostname.toLowerCase();
  } catch {
    host = value.replace(/^https?:\/\//i, '').split('/')[0].split(':')[0];
  }
  return (
    host === 'aistudio.google.com' ||
    host.endsWith('.aistudio.google.com') ||
    /^ais-(dev|pre)-[a-z0-9-]+\.(?:[a-z0-9-]+\.)*run\.app$/i.test(host)
  );
}

function loadAppletConfig(): Partial<{ apiKey: string; projectId: string; firestoreDatabaseId: string }> {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.join(process.cwd(), 'firebase-applet-config.json'),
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

const appletConfig = loadAppletConfig();

function isLegacyQrBaseHost(raw: string): boolean {
  const value = String(raw || '').trim().toLowerCase();
  if (!value) return false;
  let host = value;
  try {
    host = new URL(/^https?:\/\//i.test(value) ? value : `https://${value}`).hostname.toLowerCase();
  } catch {
    host = value.replace(/^https?:\/\//i, '').split('/')[0].split(':')[0];
  }
  return host === 'qrcodewish.vercel.app';
}

type AuthCheckResult =
  | { ok: true; uid: string; email: string }
  | { ok: false; status: 401 | 403; error: string };

async function verifyAuthorizedToken(
  authHeader: string | undefined,
  cfg: { apiKey: string; projectId: string; databaseId: string }
): Promise<AuthCheckResult> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'Autenticação necessária.' };
  }
  const idToken = authHeader.slice(7).trim();
  if (!idToken || idToken.length > 8192 || !cfg.apiKey || !cfg.projectId) {
    return { ok: false, status: 401, error: 'Autenticação necessária.' };
  }

  try {
    const r = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(cfg.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
        signal: AbortSignal.timeout(5000),
      }
    );
    if (!r.ok) {
      return { ok: false, status: 401, error: 'Sessão inválida ou expirada.' };
    }
    const data = (await r.json()) as {
      users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
    };
    const u = data.users?.[0];
    if (!u?.localId || u.emailVerified !== true || !u.email) {
      return { ok: false, status: 403, error: UNAUTHORIZED_EMAIL_MESSAGE };
    }

    const normalizedEmail = u.email.trim().toLowerCase();
    const docUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      cfg.projectId
    )}/databases/${encodeURIComponent(cfg.databaseId)}/documents/authorizedUsers/${encodeURIComponent(
      normalizedEmail
    )}?key=${encodeURIComponent(cfg.apiKey)}`;

    const authDocRes = await fetch(docUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      signal: AbortSignal.timeout(5000),
    });

    if (authDocRes.status === 200) {
      const payload = (await authDocRes.json()) as {
        fields?: { active?: { booleanValue?: boolean } };
      };
      if (payload.fields?.active?.booleanValue === true) {
        return { ok: true, uid: u.localId, email: normalizedEmail };
      }
    }

    return { ok: false, status: 403, error: UNAUTHORIZED_EMAIL_MESSAGE };
  } catch {
    return { ok: false, status: 403, error: UNAUTHORIZED_EMAIL_MESSAGE };
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse): Promise<void> {
  res.setHeader?.('Cache-Control', 'private, no-store');
  res.setHeader?.('X-Content-Type-Options', 'nosniff');
  res.setHeader?.('X-Robots-Tag', 'noindex, nofollow');

  if (req.method && req.method.toUpperCase() !== 'GET') {
    res.status(405).json({ error: 'Método não permitido.' });
    return;
  }

  const ip = getClientIp(req.headers);
  const limit = checkRateLimit(`cfg:${ip}`);
  if (!limit.allowed) {
    res.setHeader?.('Retry-After', String(limit.retryAfterSeconds));
    res.status(429).json({ error: 'Muitas solicitações. Tente novamente em instantes.' });
    return;
  }

  const firebaseProjectId =
    stripEnv(process.env.VITE_FIREBASE_PROJECT_ID) || appletConfig.projectId || 'qrcode-15add';
  const firestoreDatabaseId =
    stripEnv(process.env.VITE_FIREBASE_DATABASE_ID) || appletConfig.firestoreDatabaseId || '(default)';
  const firebaseApiKey =
    stripEnv(process.env.VITE_FIREBASE_API_KEY) || stripEnv(appletConfig.apiKey);

  const authHeader = Array.isArray(req.headers.authorization)
    ? req.headers.authorization[0]
    : req.headers.authorization;
  const authCheck = await verifyAuthorizedToken(authHeader, {
    apiKey: firebaseApiKey,
    projectId: firebaseProjectId,
    databaseId: firestoreDatabaseId,
  });
  if (!authCheck.ok) {
    res.status(authCheck.status).json({ error: authCheck.error });
    return;
  }

  const configuredBase = normalizeOrigin(stripEnv(process.env.PUBLIC_QR_BASE_URL));
  const vercelProdBase = normalizeOrigin(stripEnv(process.env.VERCEL_PROJECT_PRODUCTION_URL));

  let publicQrBaseUrl = OFFICIAL_PUBLIC_QR_BASE_URL;
  if (
    configuredBase &&
    !configuredBase.includes('seudominio.com') &&
    !isAiStudioHost(configuredBase) &&
    !isLegacyQrBaseHost(configuredBase)
  ) {
    publicQrBaseUrl = configuredBase;
  } else if (
    vercelProdBase &&
    !isAiStudioHost(vercelProdBase) &&
    !isLegacyQrBaseHost(vercelProdBase)
  ) {
    publicQrBaseUrl = vercelProdBase;
  }

  const cloudName = (process.env.CLOUDINARY_CLOUD_NAME || '').trim();
  const apiKey = (process.env.CLOUDINARY_API_KEY || '').trim();
  const apiSecret = (process.env.CLOUDINARY_API_SECRET || '').trim();
  const cloudinaryConfigured = Boolean(cloudName && apiKey && apiSecret);

  res.status(200).json({
    publicQrBaseUrl,
    cloudinaryConfigured,
    cloudinaryCloudName: cloudinaryConfigured ? cloudName : '',
    firebaseProjectId,
    firestoreDatabaseId,
  });
}

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

interface VercelRequest {
  method?: string;
  body?: { publicId?: string };
  headers: Record<string, string | string[] | undefined>;
}

interface VercelResponse {
  status: (code: number) => VercelResponse;
  setHeader?: (name: string, value: string) => void;
  json: (body: unknown) => void;
}

const UNAUTHORIZED_EMAIL_MESSAGE =
  'Este endereço de e-mail não possui autorização para acessar a plataforma. Entre em contato com o administrador.';

const RATE_LIMIT_MAX = 30;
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

interface FirebaseRuntimeConfig {
  apiKey: string;
  projectId: string;
  databaseId: string;
}

function stripQuotes(raw: string | undefined): string {
  return String(raw || '')
    .trim()
    .replace(/^(['"])(.*)\1$/, '$2')
    .trim();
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
        return JSON.parse(fs.readFileSync(candidate, 'utf8')) as Partial<{
          apiKey: string;
          projectId: string;
          firestoreDatabaseId: string;
        }>;
      }
    } catch {
      // Try next path
    }
  }
  return {};
}

const fallbackConfig = loadAppletConfig();

function resolveRuntimeConfig(): FirebaseRuntimeConfig {
  return {
    apiKey: stripQuotes(process.env.VITE_FIREBASE_API_KEY) || stripQuotes(fallbackConfig.apiKey),
    projectId: stripQuotes(process.env.VITE_FIREBASE_PROJECT_ID) || stripQuotes(fallbackConfig.projectId),
    databaseId:
      stripQuotes(process.env.VITE_FIREBASE_DATABASE_ID) ||
      stripQuotes(fallbackConfig.firestoreDatabaseId) ||
      '(default)',
  };
}

type AuthCheckResult =
  | { ok: true; uid: string; email: string }
  | { ok: false; status: 401 | 403; error: string };

async function verifyAuthorizedToken(authHeader: string | undefined): Promise<AuthCheckResult> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { ok: false, status: 401, error: 'Autenticação necessária.' };
  }
  const idToken = authHeader.slice(7).trim();
  const cfg = resolveRuntimeConfig();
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
      return { ok: false, status: 403, error: UNAUTHORIZED_EMAIL_MESSAGE };
    }

    return { ok: false, status: 403, error: UNAUTHORIZED_EMAIL_MESSAGE };
  } catch {
    return { ok: false, status: 403, error: UNAUTHORIZED_EMAIL_MESSAGE };
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader?.('Cache-Control', 'private, no-store');
  res.setHeader?.('X-Content-Type-Options', 'nosniff');
  res.setHeader?.('X-Robots-Tag', 'noindex, nofollow');

  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Método não permitido.' });
    return;
  }

  const limit = checkRateLimit(`cld:${getClientIp(req.headers)}`);
  if (!limit.allowed) {
    res.setHeader?.('Retry-After', String(limit.retryAfterSeconds));
    res.status(429).json({ error: 'Muitas solicitações. Tente novamente em instantes.' });
    return;
  }

  const authHeader = Array.isArray(req.headers.authorization)
    ? req.headers.authorization[0]
    : req.headers.authorization;
  const authCheck = await verifyAuthorizedToken(authHeader);
  if (!authCheck.ok) {
    res.status(authCheck.status).json({ error: authCheck.error });
    return;
  }

  const cloudName = (process.env.CLOUDINARY_CLOUD_NAME || '').trim();
  const apiKey = (process.env.CLOUDINARY_API_KEY || '').trim();
  const apiSecret = (process.env.CLOUDINARY_API_SECRET || '').trim();
  const baseFolder = (process.env.CLOUDINARY_UPLOAD_FOLDER || 'qr-code-dinamico/logos').trim();

  if (!cloudName || !apiKey || !apiSecret) {
    res.status(503).json({ error: 'Cloudinary não configurado.' });
    return;
  }

  const publicId = String(req.body?.publicId || '').trim();
  if (!publicId || !publicId.startsWith(`${baseFolder}/${authCheck.uid}/`)) {
    res.status(403).json({ error: 'Public ID inválido para esta conta.' });
    return;
  }

  const timestamp = Math.floor(Date.now() / 1000);
  const signature = crypto
    .createHash('sha1')
    .update(`public_id=${publicId}&timestamp=${timestamp}${apiSecret}`)
    .digest('hex');

  const form = new URLSearchParams();
  form.set('public_id', publicId);
  form.set('api_key', apiKey);
  form.set('timestamp', String(timestamp));
  form.set('signature', signature);

  const destroyRes = await fetch(
    `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/destroy`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    }
  );

  if (!destroyRes.ok) {
    res.status(502).json({ error: 'Falha ao excluir imagem no Cloudinary.' });
    return;
  }
  res.status(200).json({ ok: true });
}

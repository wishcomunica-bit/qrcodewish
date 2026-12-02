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
  json: (body: unknown) => void;
}

function loadAppletApiKey(): string {
  const currentDir = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.join(process.cwd(), 'firebase-applet-config.json'),
    path.resolve(currentDir, '..', '..', 'firebase-applet-config.json'),
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        const parsed = JSON.parse(fs.readFileSync(candidate, 'utf8')) as { apiKey?: string };
        if (parsed.apiKey) return String(parsed.apiKey).trim();
      }
    } catch {
      // Try next path
    }
  }
  return '';
}

const fallbackApiKey = loadAppletApiKey();

async function verifyToken(authHeader: string | undefined): Promise<{ uid: string } | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const idToken = authHeader.slice(7).trim();
  const envApiKey = String(process.env.VITE_FIREBASE_API_KEY || '')
    .trim()
    .replace(/^(['"])(.*)\1$/, '$2')
    .trim();
  const apiKey = envApiKey || fallbackApiKey;
  if (!idToken || !apiKey) return null;
  try {
    const r = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!r.ok) return null;
    const data = (await r.json()) as { users?: Array<{ localId?: string; emailVerified?: boolean }> };
    const u = data.users?.[0];
    return u?.localId && u.emailVerified ? { uid: u.localId } : null;
  } catch {
    return null;
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Método não permitido.' });
    return;
  }

  const authHeader = Array.isArray(req.headers.authorization)
    ? req.headers.authorization[0]
    : req.headers.authorization;
  const user = await verifyToken(authHeader);
  if (!user) {
    res.status(401).json({ error: 'Autenticação necessária.' });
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
  if (!publicId || !publicId.startsWith(`${baseFolder}/${user.uid}/`)) {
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

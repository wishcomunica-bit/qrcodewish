import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

interface VercelRequest {
  headers: Record<string, string | string[] | undefined>;
}

interface VercelResponse {
  status: (code: number) => VercelResponse;
  setHeader: (name: string, value: string) => void;
  json: (body: unknown) => void;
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

function loadAppletConfig(): Partial<{ projectId: string; firestoreDatabaseId: string }> {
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

const OFFICIAL_PUBLIC_QR_BASE_URL = 'https://clique-aqui-agora.vercel.app';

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

export default function handler(req: VercelRequest, res: VercelResponse) {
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

  res.setHeader('Cache-Control', 'no-store');
  res.status(200).json({
    publicQrBaseUrl,
    cloudinaryConfigured,
    cloudinaryCloudName: cloudinaryConfigured ? cloudName : '',
    firebaseProjectId:
      stripEnv(process.env.VITE_FIREBASE_PROJECT_ID) || appletConfig.projectId || 'qrcode-15add',
    firestoreDatabaseId:
      stripEnv(process.env.VITE_FIREBASE_DATABASE_ID) || appletConfig.firestoreDatabaseId || '(default)',
  });
}

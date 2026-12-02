import appletConfig from '../../firebase-applet-config.json';
import { isAiStudioHost } from '../../src/utils/validation';

interface VercelRequest {
  headers: Record<string, string | string[] | undefined>;
}

interface VercelResponse {
  status: (code: number) => VercelResponse;
  setHeader: (name: string, value: string) => void;
  json: (body: unknown) => void;
}

function normalizeOrigin(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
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

export default function handler(req: VercelRequest, res: VercelResponse) {
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
  const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();

  const configuredBase = normalizeOrigin(process.env.PUBLIC_QR_BASE_URL || '');
  const vercelProdBase = normalizeOrigin(process.env.VERCEL_PROJECT_PRODUCTION_URL || '');
  const requestOrigin = host ? `${proto}://${host}` : '';

  let publicQrBaseUrl = '';
  if (configuredBase && !configuredBase.includes('seudominio.com') && !isAiStudioHost(configuredBase)) {
    publicQrBaseUrl = configuredBase;
  } else if (vercelProdBase && !isAiStudioHost(vercelProdBase)) {
    // Official canonical Vercel production domain (never temporary preview deployment URLs)
    publicQrBaseUrl = vercelProdBase;
  } else if (requestOrigin && !isAiStudioHost(requestOrigin)) {
    publicQrBaseUrl = requestOrigin;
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
    firebaseProjectId: stripEnv(process.env.VITE_FIREBASE_PROJECT_ID) || appletConfig.projectId || '',
    firestoreDatabaseId:
      stripEnv(process.env.VITE_FIREBASE_DATABASE_ID) || appletConfig.firestoreDatabaseId || '(default)',
  });
}

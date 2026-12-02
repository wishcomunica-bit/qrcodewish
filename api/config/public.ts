import appletConfig from '../../firebase-applet-config.json';

interface VercelRequest {
  headers: Record<string, string | string[] | undefined>;
}

interface VercelResponse {
  status: (code: number) => VercelResponse;
  json: (body: unknown) => void;
}

export default function handler(req: VercelRequest, res: VercelResponse) {
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '');
  const proto = String(req.headers['x-forwarded-proto'] || 'https');
  const configuredBase = (process.env.PUBLIC_QR_BASE_URL || '').trim();
  const publicQrBaseUrl =
    configuredBase && !configuredBase.includes('seudominio.com')
      ? configuredBase.replace(/\/+$/, '')
      : host
        ? `${proto}://${host}`
        : '';

  const cloudName = (process.env.CLOUDINARY_CLOUD_NAME || '').trim();
  const apiKey = (process.env.CLOUDINARY_API_KEY || '').trim();
  const apiSecret = (process.env.CLOUDINARY_API_SECRET || '').trim();
  const cloudinaryConfigured = Boolean(cloudName && apiKey && apiSecret);

  res.status(200).json({
    publicQrBaseUrl,
    cloudinaryConfigured,
    cloudinaryCloudName: cloudinaryConfigured ? cloudName : '',
    firebaseProjectId: process.env.VITE_FIREBASE_PROJECT_ID || appletConfig.projectId || '',
    firestoreDatabaseId: process.env.VITE_FIREBASE_DATABASE_ID || appletConfig.firestoreDatabaseId || '(default)',
  });
}

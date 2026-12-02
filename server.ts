import 'dotenv/config';
import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isAiStudioHost, parseDeviceCategory, toDayKey } from './src/utils/validation.ts';
import { executeDirectQrRedirect } from './src/utils/redirectHandler.ts';
import {
  fetchPublicRedirectFast,
  recordScanViaRest,
  resolveFirestoreRestConfig,
  scheduleBackgroundTask,
} from './src/utils/firestoreRest.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load Firebase config once at startup (reused across all requests; zero heavy SDK boot overhead)
const appletConfigPath = path.resolve(__dirname, 'firebase-applet-config.json');
const appletConfig = fs.existsSync(appletConfigPath)
  ? JSON.parse(fs.readFileSync(appletConfigPath, 'utf8'))
  : {};

const firestoreConfig = resolveFirestoreRestConfig(appletConfig);

/**
 * Verifies a Firebase ID Token via Identity Toolkit lookup (requires no IAM / Admin SDK).
 */
async function verifyFirebaseBearerToken(authHeader: string | undefined): Promise<{ uid: string; email: string } | null> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  const idToken = authHeader.slice(7).trim();
  if (!idToken || idToken.length > 8192 || !firestoreConfig.apiKey) return null;

  try {
    const res = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firestoreConfig.apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
      }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
    };
    const user = data.users?.[0];
    if (!user?.localId || !user.emailVerified) return null;
    return { uid: user.localId, email: user.email || '' };
  } catch {
    return null;
  }
}

function getCloudinaryConfig() {
  const cloudName = (process.env.CLOUDINARY_CLOUD_NAME || '').trim();
  const apiKey = (process.env.CLOUDINARY_API_KEY || '').trim();
  const apiSecret = (process.env.CLOUDINARY_API_SECRET || '').trim();
  const folder = (process.env.CLOUDINARY_UPLOAD_FOLDER || 'qr-code-dinamico/logos').trim();
  return {
    configured: Boolean(cloudName && apiKey && apiSecret),
    cloudName,
    apiKey,
    apiSecret,
    folder,
  };
}

function signCloudinaryParams(params: Record<string, string | number>, apiSecret: string): string {
  const sorted = Object.keys(params)
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('&');
  return crypto.createHash('sha1').update(`${sorted}${apiSecret}`).digest('hex');
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', true);
  app.use(express.json({ limit: '1mb' }));

  // =========================================================================
  // 1. PUBLIC PERMANENT QR DIRECT REDIRECT ROUTE (SINGLE HTTP 307 / 404)
  // =========================================================================
  app.all('/q/:slug', async (req, res) => {
    await executeDirectQrRedirect(String(req.params.slug || ''), req, res, {
      lookupRedirect: (slug) => fetchPublicRedirectFast(firestoreConfig, slug),
      scheduleBackground: scheduleBackgroundTask,
      recordScan: async (record, request) => {
        const eventId = `scan_${crypto.randomBytes(10).toString('hex')}`;
        const ua = String(request.headers['user-agent'] || '');
        const deviceCategory = parseDeviceCategory(ua);
        const country = String(
          request.headers['x-vercel-ip-country'] ||
            request.headers['cf-ipcountry'] ||
            request.headers['x-appengine-country'] ||
            'Não identificado'
        ).slice(0, 64);
        const region = String(
          request.headers['x-vercel-ip-country-region'] ||
            request.headers['x-appengine-region'] ||
            'Não identificado'
        ).slice(0, 80);
        const dayKey = toDayKey(new Date());

        await recordScanViaRest(firestoreConfig, {
          eventId,
          ownerId: record.ownerId,
          qrId: record.qrId,
          slug: record.slug,
          deviceCategory,
          country,
          region,
          dayKey,
        });
      },
    });
  });

  // =========================================================================
  // 2. PUBLIC INFRASTRUCTURE CONFIG (NO SECRETS EXPOSED)
  // =========================================================================
  app.get('/api/config/public', (req, res) => {
    const proto = String(req.headers['x-forwarded-proto'] || req.protocol || 'http').split(',')[0].trim();
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'localhost:3000').split(',')[0].trim();
    const inferredOrigin = `${proto}://${host}`;
    const configuredBase = (process.env.PUBLIC_QR_BASE_URL || '').trim().replace(/\/+$/, '');
    const rawVercelProd = (process.env.VERCEL_PROJECT_PRODUCTION_URL || '').trim().replace(/\/+$/, '');
    const vercelProdBase = rawVercelProd
      ? /^https?:\/\//i.test(rawVercelProd)
        ? rawVercelProd
        : `https://${rawVercelProd}`
      : '';

    // Never promote Google AI Studio preview URLs (ais-dev / ais-pre) as a production QR base URL
    let publicQrBaseUrl = '';
    if (configuredBase && !configuredBase.includes('seudominio.com') && !isAiStudioHost(configuredBase)) {
      publicQrBaseUrl = configuredBase;
    } else if (vercelProdBase && !isAiStudioHost(vercelProdBase)) {
      publicQrBaseUrl = vercelProdBase;
    } else if (!isAiStudioHost(inferredOrigin)) {
      publicQrBaseUrl = inferredOrigin;
    }

    const cld = getCloudinaryConfig();
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      publicQrBaseUrl,
      cloudinaryConfigured: cld.configured,
      cloudinaryCloudName: cld.configured ? cld.cloudName : '',
      firebaseProjectId: firestoreConfig.projectId,
      firestoreDatabaseId: firestoreConfig.databaseId,
    });
  });

  // =========================================================================
  // 3. SECURE SERVER-SIGNED CLOUDINARY UPLOAD & DELETE ROUTES
  // =========================================================================
  app.post('/api/cloudinary/sign', async (req, res) => {
    const verifiedUser = await verifyFirebaseBearerToken(req.headers.authorization);
    if (!verifiedUser) {
      res.status(401).json({ error: 'Autenticação necessária para enviar logotipos.' });
      return;
    }

    const cld = getCloudinaryConfig();
    if (!cld.configured) {
      res.status(503).json({
        error:
          'Cloudinary ainda não configurado no servidor. Defina CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY e CLOUDINARY_API_SECRET nas variáveis de ambiente.',
      });
      return;
    }

    const timestamp = Math.floor(Date.now() / 1000);
    const userFolder = `${cld.folder}/${verifiedUser.uid}`;
    const signature = signCloudinaryParams({ folder: userFolder, timestamp }, cld.apiSecret);

    res.json({
      signature,
      timestamp,
      apiKey: cld.apiKey,
      cloudName: cld.cloudName,
      folder: userFolder,
    });
  });

  app.post('/api/cloudinary/delete', async (req, res) => {
    const verifiedUser = await verifyFirebaseBearerToken(req.headers.authorization);
    if (!verifiedUser) {
      res.status(401).json({ error: 'Autenticação necessária.' });
      return;
    }

    const cld = getCloudinaryConfig();
    if (!cld.configured) {
      res.status(503).json({ error: 'Cloudinary não está configurado no servidor.' });
      return;
    }

    const publicId = String(req.body?.publicId || '').trim();
    const expectedPrefix = `${cld.folder}/${verifiedUser.uid}/`;
    if (!publicId || !publicId.startsWith(expectedPrefix)) {
      res.status(403).json({ error: 'Public ID inválido ou não pertence à sua conta.' });
      return;
    }

    const timestamp = Math.floor(Date.now() / 1000);
    const signature = signCloudinaryParams({ public_id: publicId, timestamp }, cld.apiSecret);

    const form = new URLSearchParams();
    form.set('public_id', publicId);
    form.set('api_key', cld.apiKey);
    form.set('timestamp', String(timestamp));
    form.set('signature', signature);

    try {
      const destroyRes = await fetch(
        `https://api.cloudinary.com/v1_1/${encodeURIComponent(cld.cloudName)}/image/destroy`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: form.toString(),
        }
      );
      const result = (await destroyRes.json()) as { result?: string };
      if (!destroyRes.ok) {
        res.status(502).json({ error: 'Falha ao excluir imagem no Cloudinary.' });
        return;
      }
      res.json({ ok: true, result: result.result || 'ok' });
    } catch {
      res.status(502).json({ error: 'Erro de comunicação com o Cloudinary.' });
    }
  });

  // =========================================================================
  // 4. VITE DEV MIDDLEWARE OR PRODUCTION STATIC BUNDLE
  // =========================================================================
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const PORT = Number(process.env.PORT || 3000);
  app.listen(PORT, '0.0.0.0', () => {
    console.log(`QR CODE DINÂMICO server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();

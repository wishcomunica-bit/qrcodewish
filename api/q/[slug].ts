import crypto from 'node:crypto';
import appletConfig from '../../firebase-applet-config.json';
import { executeDirectQrRedirect } from '../../src/utils/redirectHandler';
import {
  fetchPublicRedirectFast,
  recordScanViaRest,
  resolveFirestoreRestConfig,
  scheduleBackgroundTask,
} from '../../src/utils/firestoreRest';

interface VercelRequest {
  method?: string;
  query: Record<string, string | string[] | undefined>;
  headers: Record<string, string | string[] | undefined>;
}

interface VercelResponse {
  status: (code: number) => VercelResponse;
  setHeader: (name: string, value: string) => void;
  send: (body: string) => void;
  end: (body?: string) => void;
}

// Resolved once per cold start and reused across all warm invocations
const firestoreConfig = resolveFirestoreRestConfig(appletConfig);

function classifyDevice(ua: string): 'mobile' | 'tablet' | 'desktop' | 'unknown' {
  const s = ua.toLowerCase();
  if (!s) return 'unknown';
  if (/ipad|tablet|playbook|silk|(android(?!.*mobi))/i.test(s)) return 'tablet';
  if (/mobile|iphone|ipod|android|blackberry|iemobile|opera mini/i.test(s)) return 'mobile';
  if (/mozilla|chrome|safari|firefox|edg|windows|macintosh|linux/i.test(s)) return 'desktop';
  return 'unknown';
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  const rawSlug = Array.isArray(req.query.slug) ? req.query.slug[0] : req.query.slug;

  await executeDirectQrRedirect(String(rawSlug || ''), req, res, {
    lookupRedirect: (slug) => fetchPublicRedirectFast(firestoreConfig, slug),
    scheduleBackground: scheduleBackgroundTask,
    recordScan: async (record, request) => {
      const eventId = `scan_${crypto.randomBytes(10).toString('hex')}`;
      const ua = String(request.headers['user-agent'] || '');
      const country = String(request.headers['x-vercel-ip-country'] || 'Não identificado').slice(0, 64);
      const region = String(request.headers['x-vercel-ip-country-region'] || 'Não identificado').slice(0, 80);
      const now = new Date();
      const dayKey = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-${String(now.getUTCDate()).padStart(2, '0')}`;

      await recordScanViaRest(firestoreConfig, {
        eventId,
        ownerId: record.ownerId,
        qrId: record.qrId,
        slug: record.slug,
        deviceCategory: classifyDevice(ua),
        country,
        region,
        dayKey,
      });
    },
  });
}

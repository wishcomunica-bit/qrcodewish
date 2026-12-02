import crypto from 'node:crypto';
import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  getFirestore,
  doc,
  getDocFromServer,
  setDoc,
  updateDoc,
  increment,
  serverTimestamp,
} from 'firebase/firestore';
import appletConfig from '../../firebase-applet-config.json';
import {
  executeDirectQrRedirect,
  type PublicRedirectRecord,
} from '../../src/utils/redirectHandler';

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

const firebaseConfig = {
  apiKey: process.env.VITE_FIREBASE_API_KEY || appletConfig.apiKey || '',
  authDomain: process.env.VITE_FIREBASE_AUTH_DOMAIN || appletConfig.authDomain || '',
  projectId: process.env.VITE_FIREBASE_PROJECT_ID || appletConfig.projectId || '',
  storageBucket: process.env.VITE_FIREBASE_STORAGE_BUCKET || appletConfig.storageBucket || '',
  messagingSenderId: process.env.VITE_FIREBASE_MESSAGING_SENDER_ID || appletConfig.messagingSenderId || '',
  appId: process.env.VITE_FIREBASE_APP_ID || appletConfig.appId || '',
};

const firestoreDatabaseId =
  process.env.VITE_FIREBASE_DATABASE_ID || appletConfig.firestoreDatabaseId || '(default)';

const fbApp = getApps().length ? getApp() : initializeApp(firebaseConfig);
const db =
  firestoreDatabaseId && firestoreDatabaseId !== '(default)'
    ? getFirestore(fbApp, firestoreDatabaseId)
    : getFirestore(fbApp);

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
    lookupRedirect: async (slug) => {
      const snap = await getDocFromServer(doc(db, 'publicRedirects', slug));
      if (!snap.exists()) return null;
      return snap.data() as PublicRedirectRecord;
    },
    recordScan: async (record, request) => {
      const eventId = `scan_${crypto.randomBytes(10).toString('hex')}`;
      const ua = String(request.headers['user-agent'] || '');
      const country = String(request.headers['x-vercel-ip-country'] || 'Não identificado').slice(0, 64);
      const region = String(request.headers['x-vercel-ip-country-region'] || 'Não identificado').slice(0, 80);
      const now = new Date();
      const dayKey = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, '0')}-${String(now.getUTCDate()).padStart(2, '0')}`;

      await Promise.allSettled([
        setDoc(doc(db, 'scanEvents', eventId), {
          id: eventId,
          ownerId: record.ownerId,
          qrId: record.qrId,
          slug: record.slug,
          deviceCategory: classifyDevice(ua),
          country,
          region,
          dayKey,
          scannedAt: serverTimestamp(),
        }),
        updateDoc(doc(db, 'qrScanCounters', record.slug), {
          totalScans: increment(1),
          lastScannedAt: serverTimestamp(),
        }),
      ]);
    },
  });
}

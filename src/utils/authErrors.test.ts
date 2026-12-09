import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUTH_REDIRECT_TTL_MS,
  buildEmptyRedirectReturnMessage,
  choosePrimaryAuthMethod,
  cleanAuthDomain,
  cleanEnvValue,
  clearAuthRedirectPending,
  extractFirebaseAuthErrorCode,
  hasRecentAuthRedirectPending,
  markAuthRedirectPending,
  resolveFirebaseAuthError,
  resolveProfileLoadError,
  type StorageLike,
} from './authErrors';

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

test('cleanEnvValue and cleanAuthDomain sanitize quotes, spaces, protocols, and paths', () => {
  assert.equal(cleanEnvValue('  "AIzaSyTestKey"  '), 'AIzaSyTestKey');
  assert.equal(cleanEnvValue("'qrcode-15add.firebaseapp.com'"), 'qrcode-15add.firebaseapp.com');
  assert.equal(cleanAuthDomain(' https://qrcode-15add.firebaseapp.com/ '), 'qrcode-15add.firebaseapp.com');
  assert.equal(cleanAuthDomain('"http://qrcode-15add.firebaseapp.com/__/auth/handler"'), 'qrcode-15add.firebaseapp.com');
  assert.equal(cleanAuthDomain(''), '');
});

test('choosePrimaryAuthMethod always selects direct popup across desktop, mobile, and iframes', () => {
  assert.equal(choosePrimaryAuthMethod(false), 'popup');
  assert.equal(choosePrimaryAuthMethod(true), 'popup');
});

test('redirect pending marker tracks active redirect within TTL and clears cleanly', () => {
  const store = createMemoryStorage();
  const t0 = 1_700_000_000_000;

  assert.equal(hasRecentAuthRedirectPending(store, t0), false);
  markAuthRedirectPending(store, t0);
  assert.equal(hasRecentAuthRedirectPending(store, t0 + 10_000), true);
  assert.equal(hasRecentAuthRedirectPending(store, t0 + AUTH_REDIRECT_TTL_MS + 1), false);

  clearAuthRedirectPending(store);
  assert.equal(hasRecentAuthRedirectPending(store, t0 + 1_000), false);
});

test('extractFirebaseAuthErrorCode reads FirebaseError code or parses error message', () => {
  assert.equal(extractFirebaseAuthErrorCode({ code: 'auth/unauthorized-domain' }), 'auth/unauthorized-domain');
  assert.equal(
    extractFirebaseAuthErrorCode(new Error('Firebase: Error (auth/operation-not-allowed).')),
    'auth/operation-not-allowed'
  );
  assert.equal(extractFirebaseAuthErrorCode(new Error('Unknown failure')), 'auth/unknown');
});

test('resolveFirebaseAuthError returns clear Portuguese guidance without leaking internal project IDs or domains', () => {
  const unauth = resolveFirebaseAuthError(
    { code: 'auth/unauthorized-domain' },
    {
      hostname: 'qrcodewish.vercel.app',
      inIframe: false,
      projectId: 'qrcode-15add',
      authDomain: 'qrcode-15add.firebaseapp.com',
      method: 'popup',
    }
  );
  assert.equal(unauth.code, 'auth/unauthorized-domain');
  assert.doesNotMatch(unauth.message, /qrcodewish\.vercel\.app/);
  assert.doesNotMatch(unauth.message, /qrcode-15add/);
  assert.match(unauth.message, /não está autorizado/i);
  assert.equal(unauth.canTryPopupFallback, false);

  const webStorage = resolveFirebaseAuthError(
    { code: 'auth/missing-initial-state' },
    { hostname: 'clique-aqui-agora.vercel.app', inIframe: false, method: 'redirect' }
  );
  assert.equal(webStorage.canTryPopupFallback, true);
  assert.match(webStorage.message, /cookies/i);
  assert.doesNotMatch(webStorage.message, /auth\/missing-initial-state/);

  const popupBlocked = resolveFirebaseAuthError(
    { code: 'auth/popup-blocked' },
    { hostname: 'clique-aqui-agora.vercel.app', inIframe: false, method: 'popup' }
  );
  assert.equal(popupBlocked.canTryRedirectFallback, false);
  assert.match(popupBlocked.message, /pop-up/i);

  const refererBlocked = resolveFirebaseAuthError(
    new Error('Firebase: Error (auth/requests-from-referer-https://clique-aqui-agora.vercel.app-are-blocked).'),
    { hostname: 'clique-aqui-agora.vercel.app', inIframe: false, method: 'popup' }
  );
  assert.match(refererBlocked.message, /não está liberado/i);
  assert.doesNotMatch(refererBlocked.message, /qrcode-15add/);
});

test('buildEmptyRedirectReturnMessage and resolveProfileLoadError return clean user-safe messages', () => {
  const emptyRedirectMsg = buildEmptyRedirectReturnMessage();
  assert.match(emptyRedirectMsg, /cookies/i);

  const permErr = resolveProfileLoadError(
    new Error(JSON.stringify({ error: 'FirebaseError: Missing or insufficient permissions.' }))
  );
  assert.match(permErr, /Acesso negado/i);
  assert.doesNotMatch(permErr, /Firestore/i);
});

test('firebase-applet-config.json is bound exclusively to qrcode-15add and (default)', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');
  const raw = fs.readFileSync(path.resolve(process.cwd(), 'firebase-applet-config.json'), 'utf8');
  assert.equal(raw.includes('serene-ring-xf900'), false);
  const cfg = JSON.parse(raw) as Record<string, string>;
  assert.equal(cfg.projectId, 'qrcode-15add');
  assert.equal(cfg.authDomain, 'qrcode-15add.firebaseapp.com');
  assert.equal(cfg.storageBucket, 'qrcode-15add.firebasestorage.app');
  assert.equal(cfg.messagingSenderId, '343213217991');
  assert.equal(cfg.firestoreDatabaseId, '(default)');
});

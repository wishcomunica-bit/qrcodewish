import test from 'node:test';
import assert from 'node:assert/strict';
import {
  UNAUTHORIZED_EMAIL_MESSAGE,
  evaluateEmailAuthorization,
  isPermissionDeniedError,
  isValidNormalizedEmail,
  normalizeAuthEmail,
} from './authAccess';
import { verifyAuthorizedBearerToken, type FirestoreRestConfig } from './firestoreRest';

const TEST_CONFIG: FirestoreRestConfig = {
  projectId: 'qrcode-15add',
  databaseId: '(default)',
  apiKey: 'test-api-key',
};

test('1. Authorized verified email in Firebase allowlist is granted access', () => {
  const decision = evaluateEmailAuthorization({
    email: '  Operador.Teste@Empresa.COM.BR ',
    emailVerified: true,
    docExists: true,
    docActive: true,
  });

  assert.equal(decision.authorized, true);
  assert.equal(decision.email, 'operador.teste@empresa.com.br');
  assert.equal(decision.reason, 'allowlist_active');
  assert.equal(decision.message, null);
});

test('1b. Zero hardcoded bypass: missing allowlist document is strictly denied even for owner emails', () => {
  const missing = evaluateEmailAuthorization({
    email: 'admin@empresa.com',
    emailVerified: true,
    docExists: false,
  });
  assert.equal(missing.authorized, false);
  assert.equal(missing.reason, 'not_in_allowlist');
  assert.equal(missing.message, UNAUTHORIZED_EMAIL_MESSAGE);

  const revoked = evaluateEmailAuthorization({
    email: 'admin@empresa.com',
    emailVerified: true,
    docExists: true,
    docActive: false,
  });
  assert.equal(revoked.authorized, false);
  assert.equal(revoked.reason, 'inactive_allowlist');
  assert.equal(revoked.message, UNAUTHORIZED_EMAIL_MESSAGE);
});

test('2. Unauthorized Google email (absent from allowlist) is immediately blocked with exact friendly message', () => {
  const decision = evaluateEmailAuthorization({
    email: 'visitante.nao.autorizado@gmail.com',
    emailVerified: true,
    docExists: false,
  });

  assert.equal(decision.authorized, false);
  assert.equal(decision.reason, 'not_in_allowlist');
  assert.equal(
    decision.message,
    'Este endereço de e-mail não possui autorização para acessar a plataforma. Entre em contato com o administrador.'
  );
});

test('2b. Inactive, non-boolean active, unverified, or invalid emails are strictly blocked', () => {
  const cases = [
    { email: 'revogado@empresa.com', emailVerified: true, docExists: true, docActive: false },
    { email: 'stringbool@empresa.com', emailVerified: true, docExists: true, docActive: 'true' },
    { email: 'naoverificado@empresa.com', emailVerified: false, docExists: true, docActive: true },
    { email: '', emailVerified: true, docExists: true, docActive: true },
    { email: 'invalido-sem-arroba', emailVerified: true, docExists: true, docActive: true },
  ];

  for (const c of cases) {
    const decision = evaluateEmailAuthorization(c);
    assert.equal(decision.authorized, false);
    assert.equal(decision.message, UNAUTHORIZED_EMAIL_MESSAGE);
  }
});

test('Email normalization and validation reject malformed addresses', () => {
  assert.equal(normalizeAuthEmail('  Admin@Domain.COM '), 'admin@domain.com');
  assert.equal(isValidNormalizedEmail('admin@domain.com'), true);
  assert.equal(isValidNormalizedEmail('user+tag@sub.domain.com.br'), true);
  assert.equal(isValidNormalizedEmail('../users/uid'), false);
  assert.equal(isValidNormalizedEmail('admin@domain'), false);
});

test('isPermissionDeniedError detects Firebase error codes and JSON-wrapped messages', () => {
  assert.equal(isPermissionDeniedError({ code: 'permission-denied' }), true);
  assert.equal(
    isPermissionDeniedError(new Error('FirebaseError: Missing or insufficient permissions.')),
    true
  );
  assert.equal(isPermissionDeniedError(new Error('unavailable')), false);
});

test('4. Backend token gate denies missing/invalid tokens with 401 and unauthorized Google accounts with 403', async () => {
  // Missing token -> 401
  const noHeader = await verifyAuthorizedBearerToken(TEST_CONFIG, undefined);
  assert.equal(noHeader.ok, false);
  if (!noHeader.ok) assert.equal(noHeader.status, 401);

  // Unauthorized Google user (valid ID token, verified email, but 404 in authorizedUsers) -> 403
  const mockUnauthorizedFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes('accounts:lookup')) {
      return new Response(
        JSON.stringify({
          users: [{ localId: 'uid_intruder', email: 'intruder@gmail.com', emailVerified: true }],
        }),
        { status: 200 }
      );
    }
    assert.ok(url.includes('/documents/authorizedUsers/intruder%40gmail.com'));
    return new Response(JSON.stringify({ error: { status: 'NOT_FOUND' } }), { status: 404 });
  }) as typeof fetch;

  const deniedRes = await verifyAuthorizedBearerToken(TEST_CONFIG, 'Bearer valid-id-token', {
    fetchImpl: mockUnauthorizedFetch,
  });
  assert.equal(deniedRes.ok, false);
  if (!deniedRes.ok) {
    assert.equal(deniedRes.status, 403);
    assert.equal(deniedRes.error, UNAUTHORIZED_EMAIL_MESSAGE);
  }

  // Inactive user in Firestore (active: false) -> 403
  const mockInactiveFetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes('accounts:lookup')) {
      return new Response(
        JSON.stringify({
          users: [{ localId: 'uid_revoked', email: 'revoked@empresa.com', emailVerified: true }],
        }),
        { status: 200 }
      );
    }
    return new Response(
      JSON.stringify({
        fields: { email: { stringValue: 'revoked@empresa.com' }, active: { booleanValue: false } },
      }),
      { status: 200 }
    );
  }) as typeof fetch;

  const revokedRes = await verifyAuthorizedBearerToken(TEST_CONFIG, 'Bearer revoked-token', {
    fetchImpl: mockInactiveFetch,
  });
  assert.equal(revokedRes.ok, false);
  if (!revokedRes.ok) {
    assert.equal(revokedRes.status, 403);
    assert.equal(revokedRes.error, UNAUTHORIZED_EMAIL_MESSAGE);
  }

  // Authorized user (active: true) -> ok: true
  const mockAuthorizedFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('accounts:lookup')) {
      return new Response(
        JSON.stringify({
          users: [{ localId: 'uid_ok', email: 'Autorizado@Empresa.com', emailVerified: true }],
        }),
        { status: 200 }
      );
    }
    const headers = init?.headers as Record<string, string> | undefined;
    assert.equal(headers?.Authorization, 'Bearer ok-token');
    return new Response(
      JSON.stringify({
        fields: { email: { stringValue: 'autorizado@empresa.com' }, active: { booleanValue: true } },
      }),
      { status: 200 }
    );
  }) as typeof fetch;

  const okRes = await verifyAuthorizedBearerToken(TEST_CONFIG, 'Bearer ok-token', {
    fetchImpl: mockAuthorizedFetch,
  });
  assert.equal(okRes.ok, true);
  if (okRes.ok) {
    assert.equal(okRes.user.uid, 'uid_ok');
    assert.equal(okRes.user.email, 'autorizado@empresa.com');
  }
});

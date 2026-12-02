import test from 'node:test';
import assert from 'node:assert/strict';
import {
  cleanEnvValue,
  extractFirebaseAuthErrorCode,
  resolveFirebaseAuthError,
} from './authErrors';

test('cleanEnvValue trims whitespace and removes accidental wrapping quotes', () => {
  assert.equal(cleanEnvValue(' "AIzaSyExampleKey" '), 'AIzaSyExampleKey');
  assert.equal(cleanEnvValue("'meu-projeto.firebaseapp.com'"), 'meu-projeto.firebaseapp.com');
  assert.equal(cleanEnvValue('plain-value'), 'plain-value');
  assert.equal(cleanEnvValue(undefined), '');
});

test('resolveFirebaseAuthError classifies unauthorized-domain, popup-blocked, operation-not-allowed, and iframe rules', () => {
  const unauth = resolveFirebaseAuthError(
    { code: 'auth/unauthorized-domain', message: 'Firebase: Error (auth/unauthorized-domain).' },
    'meu-app.vercel.app',
    false
  );
  assert.equal(unauth.code, 'auth/unauthorized-domain');
  assert.equal(unauth.shouldFallbackToRedirect, false);
  assert.ok(unauth.message.includes('meu-app.vercel.app'));
  assert.ok(unauth.message.includes('Authorized domains'));

  // Outside iframe: popup-blocked triggers automatic redirect fallback
  const popupBlockedTop = resolveFirebaseAuthError(
    { code: 'auth/popup-blocked' },
    'meu-app.vercel.app',
    false
  );
  assert.equal(popupBlockedTop.shouldFallbackToRedirect, true);

  // Inside AI Studio iframe: popup-blocked must NOT redirect inside iframe
  const popupBlockedIframe = resolveFirebaseAuthError(
    { code: 'auth/popup-blocked' },
    'ais-dev.run.app',
    true
  );
  assert.equal(popupBlockedIframe.shouldFallbackToRedirect, false);

  const disabledProvider = resolveFirebaseAuthError(
    new Error('Firebase: Error (auth/operation-not-allowed).'),
    'meu-app.vercel.app',
    false
  );
  assert.equal(disabledProvider.code, 'auth/operation-not-allowed');
  assert.ok(disabledProvider.message.includes('Sign-in method'));

  assert.equal(
    extractFirebaseAuthErrorCode(new Error('Firebase: Error (auth/invalid-api-key).')),
    'auth/invalid-api-key'
  );
});

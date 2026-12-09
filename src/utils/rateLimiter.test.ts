import test from 'node:test';
import assert from 'node:assert/strict';
import { createSlidingWindowRateLimiter, getClientIp } from './rateLimiter';

test('getClientIp extracts first forwarded IP or falls back safely', () => {
  assert.equal(getClientIp({ 'x-forwarded-for': '203.0.113.10, 10.0.0.1' }), '203.0.113.10');
  assert.equal(getClientIp({ 'x-real-ip': '198.51.100.7' }), '198.51.100.7');
  assert.equal(getClientIp({}, '127.0.0.1'), '127.0.0.1');
  assert.equal(getClientIp({}), 'unknown');
});

test('createSlidingWindowRateLimiter blocks requests over quota and recovers after window expires', () => {
  const limiter = createSlidingWindowRateLimiter({ maxRequests: 3, windowMs: 10_000 });
  const t0 = 1_700_000_000_000;

  assert.equal(limiter.check('ip:1', t0).allowed, true);
  assert.equal(limiter.check('ip:1', t0 + 1000).allowed, true);
  assert.equal(limiter.check('ip:1', t0 + 2000).allowed, true);

  const blocked = limiter.check('ip:1', t0 + 3000);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.remaining, 0);
  assert.equal(blocked.retryAfterSeconds, 7);

  // Separate IP remains unaffected
  assert.equal(limiter.check('ip:2', t0 + 3000).allowed, true);

  // After oldest timestamp falls out of window (t0 + 10_001), request is allowed again
  const recovered = limiter.check('ip:1', t0 + 10_001);
  assert.equal(recovered.allowed, true);
});

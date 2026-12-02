import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import {
  executeDirectQrRedirect,
  isSafeHttpTargetUrl,
  isValidRedirectSlug,
  resolveDirectQrRedirect,
  type PublicRedirectRecord,
} from './redirectHandler';

const execFileAsync = promisify(execFile);

test('resolveDirectQrRedirect enforces strict 307 direct for active valid URLs and 404 for disabled/archived/missing/unsafe', () => {
  // Active + valid HTTPS -> 307 directly to target
  assert.deepEqual(
    resolveDirectQrRedirect({
      slug: 'abc123',
      qrId: 'qr_1',
      ownerId: 'u_1',
      status: 'active',
      targetUrl: 'https://www.google.com',
    }),
    { status: 307, location: 'https://www.google.com' }
  );

  // Disabled -> 404, no Location, previous URL never returned
  assert.deepEqual(
    resolveDirectQrRedirect({
      slug: 'abc123',
      qrId: 'qr_1',
      ownerId: 'u_1',
      status: 'disabled',
      targetUrl: 'https://www.google.com',
    }),
    { status: 404, location: null }
  );

  // Archived -> 404, no Location
  assert.deepEqual(
    resolveDirectQrRedirect({
      slug: 'abc123',
      qrId: 'qr_1',
      ownerId: 'u_1',
      status: 'archived',
      targetUrl: 'https://www.google.com',
    }),
    { status: 404, location: null }
  );

  // Non-existent -> 404
  assert.deepEqual(resolveDirectQrRedirect(null), { status: 404, location: null });

  // Active without target URL -> 404
  assert.deepEqual(
    resolveDirectQrRedirect({
      slug: 'abc123',
      qrId: 'qr_1',
      ownerId: 'u_1',
      status: 'active',
      targetUrl: '',
    }),
    { status: 404, location: null }
  );

  // Unsafe schemes or CRLF header injection -> blocked (404)
  for (const unsafe of [
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'file:///etc/passwd',
    'https://evil.com/\r\nX-Injected: 1',
    '/relative-path',
  ]) {
    assert.equal(isSafeHttpTargetUrl(unsafe), false, `Expected unsafe URL rejected: ${unsafe}`);
    assert.deepEqual(
      resolveDirectQrRedirect({
        slug: 'abc123',
        qrId: 'qr_1',
        ownerId: 'u_1',
        status: 'active',
        targetUrl: unsafe,
      }),
      { status: 404, location: null }
    );
  }

  // Slug validation (new 5-char short slugs + legacy 6..32 char compatibility)
  assert.equal(isValidRedirectSlug('aB3x9'), true);
  assert.equal(isValidRedirectSlug('abc123'), true);
  assert.equal(isValidRedirectSlug('k7m9p2'), true);
  assert.equal(isValidRedirectSlug('a8F3kP92'), true);
  assert.equal(isValidRedirectSlug('ab12'), false);
  assert.equal(isValidRedirectSlug('abc/123'), false);
});

test('End-to-end curl verification: single-hop 307, non-blocking async analytics, 5-char + legacy slugs, 404 disabled/missing, and immediate update', async () => {
  // Final destination test server (simulates external final destination like https://www.google.com)
  const destServer = http.createServer((req, res) => {
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.statusCode = 200;
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    res.end(`FINAL_DESTINATION:${req.url}`);
  });

  await new Promise<void>((resolve) => destServer.listen(0, '127.0.0.1', resolve));
  const destPort = (destServer.address() as { port: number }).port;
  const finalUrlA = `http://127.0.0.1:${destPort}/destino-inicial`;
  const finalUrlB = `http://127.0.0.1:${destPort}/destino-atualizado`;

  // In-memory store backing the exact executeDirectQrRedirect handler
  const store = new Map<string, PublicRedirectRecord>([
    [
      'aB3x9',
      {
        slug: 'aB3x9',
        qrId: 'qr_short5',
        ownerId: 'owner_1',
        productName: 'Produto Novo 5 Chars',
        status: 'active',
        targetUrl: finalUrlA,
      },
    ],
    [
      'abc123',
      {
        slug: 'abc123',
        qrId: 'qr_legacy6',
        ownerId: 'owner_1',
        productName: 'Produto Legado 6 Chars',
        status: 'active',
        targetUrl: finalUrlA,
      },
    ],
    [
      'off123',
      {
        slug: 'off123',
        qrId: 'qr_disabled',
        ownerId: 'owner_1',
        productName: 'Produto Desativado',
        status: 'disabled',
        targetUrl: finalUrlA,
      },
    ],
    [
      'emp123',
      {
        slug: 'emp123',
        qrId: 'qr_empty',
        ownerId: 'owner_1',
        productName: 'Sem Destino',
        status: 'active',
        targetUrl: '',
      },
    ],
  ]);

  let recordedScans = 0;
  let scheduledBackgroundCalls = 0;
  const pendingAnalytics: Promise<unknown>[] = [];

  const qrServer = http.createServer(async (req, res) => {
    const match = (req.url || '').match(/^\/q\/([^?]+)/);
    const slug = match ? decodeURIComponent(match[1]) : '';
    const wrappedRes = {
      setHeader: (name: string, value: string) => res.setHeader(name, value),
      status: (code: number) => {
        res.statusCode = code;
        return wrappedRes;
      },
      send: (body: string) => res.end(body),
      end: (body?: string) => res.end(body),
    };

    await executeDirectQrRedirect(slug, req, wrappedRes, {
      lookupRedirect: async (s) => store.get(s) || null,
      scheduleBackground: (task) => {
        scheduledBackgroundCalls += 1;
        pendingAnalytics.push(task);
      },
      recordScan: async () => {
        // Deliberately simulate slow 300ms analytics write to prove HTTP 307 never blocks on it
        await new Promise((r) => setTimeout(r, 300));
        recordedScans += 1;
      },
    });
  });

  await new Promise<void>((resolve) => qrServer.listen(0, '127.0.0.1', resolve));
  const qrPort = (qrServer.address() as { port: number }).port;
  const qrBase = `http://127.0.0.1:${qrPort}`;

  try {
    // 1. New 5-char short slug with `curl -sS -D - -o /dev/null`: returns 307 immediately BEFORE 300ms analytics finishes!
    const started = performance.now();
    const activeGet = await execFileAsync('curl', ['-sS', '-D', '-', '-o', '/dev/null', `${qrBase}/q/aB3x9`]);
    const elapsedMs = performance.now() - started;

    assert.match(activeGet.stdout, /^HTTP\/1\.1 307 Temporary Redirect/m);
    assert.match(activeGet.stdout, new RegExp(`^Location: ${finalUrlA.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\r?$`, 'mi'));
    assert.match(activeGet.stdout, /^Cache-Control: no-store, no-cache, must-revalidate, proxy-revalidate\r?$/mi);
    assert.match(activeGet.stdout, /^Server-Timing: firestore;dur=/mi);
    assert.ok(
      elapsedMs < 250,
      `HTTP 307 must flush immediately without waiting for 300ms background analytics (took ${elapsedMs.toFixed(1)}ms)`
    );
    assert.equal(scheduledBackgroundCalls, 1, 'Background analytics must be scheduled via scheduleBackground');

    // Wait for background analytics task to finish and confirm it actually executed
    await Promise.all(pendingAnalytics);
    assert.equal(recordedScans, 1, 'Background analytics must complete asynchronously after 307 flush');

    // 2. Legacy 6-char slug with `curl -sS -L -D - -o /dev/null`: preserves backward compatibility, exactly 1 redirect hop!
    const legacyChain = await execFileAsync('curl', ['-sS', '-L', '-D', '-', '-o', '/dev/null', `${qrBase}/q/abc123`]);
    const httpLines = legacyChain.stdout.match(/^HTTP\/1\.1 \d+/gm) || [];
    assert.deepEqual(
      httpLines,
      ['HTTP/1.1 307', 'HTTP/1.1 200'],
      `Expected exactly one 307 hop followed directly by destination 200, got: ${httpLines.join(' -> ')}`
    );

    // 3. HEAD probe (`curl -I`) does NOT inflate scan analytics
    await Promise.all(pendingAnalytics);
    const scansBeforeHead = recordedScans;
    const activeHead = await execFileAsync('curl', ['-sS', '-I', `${qrBase}/q/aB3x9`]);
    assert.match(activeHead.stdout, /^HTTP\/1\.1 307 Temporary Redirect/m);
    assert.equal(recordedScans, scansBeforeHead, 'HEAD probe must not inflate scan analytics');

    // 4. Disabled QR with `curl -sS -L -D - -o /dev/null`: HTTP 404, NO Location header, NO previous URL leaked
    const disabledHead = await execFileAsync('curl', ['-sS', '-L', '-D', '-', '-o', '/dev/null', `${qrBase}/q/off123`]);
    assert.match(disabledHead.stdout, /^HTTP\/1\.1 404 Not Found/m);
    assert.doesNotMatch(disabledHead.stdout, /^Location:/mi);
    assert.ok(!disabledHead.stdout.includes(finalUrlA), 'Disabled QR must never leak previous destination URL');

    // 5. Non-existent QR: HTTP 404, NO Location header
    const missingHead = await execFileAsync('curl', ['-sS', '-D', '-', '-o', '/dev/null', `${qrBase}/q/noex9`]);
    assert.match(missingHead.stdout, /^HTTP\/1\.1 404 Not Found/m);
    assert.doesNotMatch(missingHead.stdout, /^Location:/mi);

    // 6. Active QR without valid destination: HTTP 404, NO Location header
    const emptyTargetHead = await execFileAsync('curl', ['-sS', '-D', '-', '-o', '/dev/null', `${qrBase}/q/emp123`]);
    assert.match(emptyTargetHead.stdout, /^HTTP\/1\.1 404 Not Found/m);
    assert.doesNotMatch(emptyTargetHead.stdout, /^Location:/mi);

    // 7. Dynamic destination update: immediately redirects to finalUrlB on next access (zero cache!)
    store.set('aB3x9', {
      ...store.get('aB3x9')!,
      targetUrl: finalUrlB,
    });
    const updatedHead = await execFileAsync('curl', ['-sS', '-D', '-', '-o', '/dev/null', `${qrBase}/q/aB3x9`]);
    assert.match(updatedHead.stdout, /^HTTP\/1\.1 307 Temporary Redirect/m);
    assert.match(updatedHead.stdout, new RegExp(`^Location: ${finalUrlB.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\r?$`, 'mi'));
    assert.ok(!updatedHead.stdout.includes(finalUrlA), 'Old destination URL must not be cached or returned');

    await Promise.all(pendingAnalytics);
  } finally {
    qrServer.close();
    destServer.close();
  }
});

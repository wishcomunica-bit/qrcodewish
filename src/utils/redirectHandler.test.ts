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

  // Slug validation
  assert.equal(isValidRedirectSlug('abc123'), true);
  assert.equal(isValidRedirectSlug('k7m9p2'), true);
  assert.equal(isValidRedirectSlug('a8F3kP92'), true);
  assert.equal(isValidRedirectSlug('ab12'), false);
  assert.equal(isValidRedirectSlug('abc/123'), false);
});

test('End-to-end curl -I and curl -IL verification of direct 307 redirect, 404 disabled/missing, and immediate dynamic URL update', async () => {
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
      'abc123',
      {
        slug: 'abc123',
        qrId: 'qr_active',
        ownerId: 'owner_1',
        productName: 'Produto Ativo',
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
      recordScan: async () => {
        recordedScans += 1;
      },
    });
  });

  await new Promise<void>((resolve) => qrServer.listen(0, '127.0.0.1', resolve));
  const qrPort = (qrServer.address() as { port: number }).port;
  const qrBase = `http://127.0.0.1:${qrPort}`;

  try {
    // 1. Active QR with `curl -I`: exactly ONE HTTP 307 directly to finalUrlA, no-store, no HTML
    const activeHead = await execFileAsync('curl', ['-sS', '-I', `${qrBase}/q/abc123`]);
    assert.match(activeHead.stdout, /^HTTP\/1\.1 307 Temporary Redirect/m);
    assert.match(activeHead.stdout, new RegExp(`^Location: ${finalUrlA.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\r?$`, 'mi'));
    assert.match(activeHead.stdout, /^Cache-Control: no-store, no-cache, must-revalidate, proxy-revalidate\r?$/mi);
    assert.equal(recordedScans, 0, 'HEAD probe must not inflate scan analytics');

    // 2. Active QR with `curl -IL`: follows single 307 directly to final 200 OK (exactly 1 redirect hop!)
    const activeChain = await execFileAsync('curl', ['-sS', '-IL', `${qrBase}/q/abc123`]);
    const httpLines = activeChain.stdout.match(/^HTTP\/1\.1 \d+/gm) || [];
    assert.deepEqual(
      httpLines,
      ['HTTP/1.1 307', 'HTTP/1.1 200'],
      `Expected exactly one 307 hop followed directly by destination 200, got: ${httpLines.join(' -> ')}`
    );

    // 3. Active QR with GET records scan and returns empty body + 307 Location
    const activeGet = await execFileAsync('curl', ['-sS', '-i', `${qrBase}/q/abc123`]);
    assert.match(activeGet.stdout, /^HTTP\/1\.1 307 Temporary Redirect/m);
    assert.ok(!activeGet.stdout.includes('<html'), 'Direct redirect must never return an intermediate HTML page');
    assert.equal(recordedScans, 1, 'GET scan must record exactly 1 scan event');

    // 4. Disabled QR with `curl -I` and `curl -IL`: HTTP 404, NO Location header, NO previous URL leaked
    const disabledHead = await execFileAsync('curl', ['-sS', '-IL', `${qrBase}/q/off123`]);
    assert.match(disabledHead.stdout, /^HTTP\/1\.1 404 Not Found/m);
    assert.doesNotMatch(disabledHead.stdout, /^Location:/mi);
    assert.ok(!disabledHead.stdout.includes(finalUrlA), 'Disabled QR must never leak previous destination URL');

    // 5. Non-existent QR with `curl -I`: HTTP 404, NO Location header
    const missingHead = await execFileAsync('curl', ['-sS', '-I', `${qrBase}/q/noexist9`]);
    assert.match(missingHead.stdout, /^HTTP\/1\.1 404 Not Found/m);
    assert.doesNotMatch(missingHead.stdout, /^Location:/mi);

    // 6. Active QR without valid destination with `curl -I`: HTTP 404, NO Location header
    const emptyTargetHead = await execFileAsync('curl', ['-sS', '-I', `${qrBase}/q/emp123`]);
    assert.match(emptyTargetHead.stdout, /^HTTP\/1\.1 404 Not Found/m);
    assert.doesNotMatch(emptyTargetHead.stdout, /^Location:/mi);

    // 7. Dynamic destination update: immediately redirects to finalUrlB on next access (zero cache!)
    store.set('abc123', {
      ...store.get('abc123')!,
      targetUrl: finalUrlB,
    });
    const updatedHead = await execFileAsync('curl', ['-sS', '-I', `${qrBase}/q/abc123`]);
    assert.match(updatedHead.stdout, /^HTTP\/1\.1 307 Temporary Redirect/m);
    assert.match(updatedHead.stdout, new RegExp(`^Location: ${finalUrlB.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\r?$`, 'mi'));
    assert.ok(!updatedHead.stdout.includes(finalUrlA), 'Old destination URL must not be cached or returned');
  } finally {
    qrServer.close();
    destServer.close();
  }
});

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
    assert.match(activeGet.stdout, /^X-Robots-Tag: noindex, nofollow\r?$/mi);
    assert.doesNotMatch(activeGet.stdout, /^Server-Timing:/mi);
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

test('Global dynamic redirect across 3+ QR codes, official clique-aqui-agora.vercel.app domain, Google->Instagram update, legacy compatibility, and Vercel ESM handler', async () => {
  const { default: vercelRedirectHandler } = await import('../../api/redirect');
  const { default: vercelPublicConfigHandler } = await import('../../api/config/public');
  const {
    formatPermanentQrUrl,
    OFFICIAL_PUBLIC_QR_BASE_URL,
    resolveOfficialQrBaseUrl,
  } = await import('./validation');
  const { buildQrMatrix, buildQrSvg } = await import('./qrEngine');

  assert.equal(OFFICIAL_PUBLIC_QR_BASE_URL, 'https://clique-aqui-agora.vercel.app');
  assert.equal(resolveOfficialQrBaseUrl([]), 'https://clique-aqui-agora.vercel.app');
  assert.equal(
    resolveOfficialQrBaseUrl(['https://qrcodewish.vercel.app', '']),
    'https://clique-aqui-agora.vercel.app'
  );
  assert.equal(
    resolveOfficialQrBaseUrl(['https://ais-dev-abc.us-east1.run.app']),
    'https://clique-aqui-agora.vercel.app'
  );
  assert.equal(
    resolveOfficialQrBaseUrl(['https://qr.minhamarca.com.br/']),
    'https://qr.minhamarca.com.br'
  );

  // 1. Verify /api/config/public rejects unauthenticated requests (401) and returns official domain for authorized users (200)
  const prevVercelProd = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const prevPublicBase = process.env.PUBLIC_QR_BASE_URL;
  process.env.VERCEL_PROJECT_PRODUCTION_URL = 'qrcodewish.vercel.app';
  delete process.env.PUBLIC_QR_BASE_URL;

  async function invokePublicConfig(authHeader?: string) {
    let status = 0;
    const headers: Record<string, string> = {};
    let body: Record<string, unknown> = {};
    const resObj = {
      status: (c: number) => {
        status = c;
        return resObj;
      },
      setHeader: (name: string, value: string) => {
        headers[name.toLowerCase()] = value;
      },
      json: (b: unknown) => {
        body = b as Record<string, unknown>;
      },
    };
    await vercelPublicConfigHandler(
      {
        method: 'GET',
        headers: {
          host: 'clique-aqui-agora.vercel.app',
          'x-forwarded-proto': 'https',
          ...(authHeader ? { authorization: authHeader } : {}),
        },
      },
      resObj
    );
    return { status, headers, body };
  }

  const originalFetchForConfig = globalThis.fetch;
  try {
    const unauthCfg = await invokePublicConfig();
    assert.equal(unauthCfg.status, 401);
    assert.equal(unauthCfg.headers['cache-control'], 'private, no-store');

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('accounts:lookup')) {
        return new Response(
          JSON.stringify({
            users: [{ localId: 'uid_ok', email: 'autorizado@empresa.com', emailVerified: true }],
          }),
          { status: 200 }
        );
      }
      if (url.includes('/documents/authorizedUsers/autorizado%40empresa.com')) {
        return new Response(
          JSON.stringify({ fields: { active: { booleanValue: true } } }),
          { status: 200 }
        );
      }
      return new Response('not mocked', { status: 404 });
    }) as typeof fetch;

    const authCfg = await invokePublicConfig('Bearer valid-authorized-token');
    assert.equal(authCfg.status, 200);
    assert.equal(authCfg.headers['cache-control'], 'private, no-store');
    assert.equal(authCfg.body.firebaseProjectId, 'qrcode-15add');
    assert.equal(authCfg.body.firestoreDatabaseId, '(default)');
    assert.equal(authCfg.body.publicQrBaseUrl, 'https://clique-aqui-agora.vercel.app');
  } finally {
    globalThis.fetch = originalFetchForConfig;
    if (prevVercelProd === undefined) delete process.env.VERCEL_PROJECT_PRODUCTION_URL;
    else process.env.VERCEL_PROJECT_PRODUCTION_URL = prevVercelProd;
    if (prevPublicBase === undefined) delete process.env.PUBLIC_QR_BASE_URL;
    else process.env.PUBLIC_QR_BASE_URL = prevPublicBase;
  }

  // 2. Mock Firestore REST responses for 3+ distinct QR codes (including legacy field names & schemeless URL)
  const firestoreDocs = new Map<
    string,
    { fields: Record<string, { stringValue?: string; booleanValue?: boolean }> }
  >([
    [
      'gQ7k2',
      {
        fields: {
          slug: { stringValue: 'gQ7k2' },
          qrId: { stringValue: 'qr_1' },
          ownerId: { stringValue: 'owner_1' },
          status: { stringValue: 'active' },
          targetUrl: { stringValue: 'https://www.google.com' },
        },
      },
    ],
    [
      'mR9p4',
      {
        fields: {
          slug: { stringValue: 'mR9p4' },
          qrId: { stringValue: 'qr_2' },
          ownerId: { stringValue: 'owner_1' },
          status: { stringValue: 'active' },
          targetUrl: { stringValue: 'https://www.youtube.com' },
        },
      },
    ],
    [
      'leg88x',
      {
        fields: {
          slug: { stringValue: 'leg88x' },
          qrId: { stringValue: 'qr_legacy' },
          ownerId: { stringValue: 'owner_1' },
          active: { booleanValue: true },
          destinationUrl: { stringValue: 'www.google.com' },
        },
      },
    ],
  ]);

  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = String(input);
    if (url.includes('/documents/publicRedirects/')) {
      assert.ok(url.includes('/projects/qrcode-15add/databases/(default)/'), `Must target qrcode-15add/(default), got ${url}`);
      const slugMatch = url.match(/\/documents\/publicRedirects\/([^?]+)/);
      const slug = slugMatch ? decodeURIComponent(slugMatch[1]) : '';
      const doc = firestoreDocs.get(slug);
      if (!doc) {
        return new Response(JSON.stringify({ error: { code: 404 } }), { status: 404 });
      }
      return new Response(JSON.stringify(doc), { status: 200 });
    }
    if (url.includes('/documents:commit')) {
      return new Response(JSON.stringify({ writeResults: [] }), { status: 200 });
    }
    return new Response('not mocked', { status: 500 });
  }) as typeof fetch;

  async function invokeRedirect(slugOrUrl: { query?: Record<string, string>; url?: string; host?: string }) {
    const headers: Record<string, string> = {};
    let statusCode = 0;
    let body = '';
    const resObj = {
      setHeader: (name: string, value: string) => {
        headers[name.toLowerCase()] = value;
      },
      status: (code: number) => {
        statusCode = code;
        return resObj;
      },
      send: (text: string) => {
        body = text;
      },
      end: (text?: string) => {
        if (text) body = text;
      },
    };
    await vercelRedirectHandler(
      {
        method: 'GET',
        url: slugOrUrl.url || `/q/${slugOrUrl.query?.slug || ''}`,
        query: slugOrUrl.query,
        headers: {
          host: slugOrUrl.host || 'clique-aqui-agora.vercel.app',
          'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)',
        },
      },
      resObj
    );
    return { statusCode, headers, body };
  }

  try {
    // Teste 1 — Redirecionamento normal no novo domínio (Google)
    const permBefore = formatPermanentQrUrl(OFFICIAL_PUBLIC_QR_BASE_URL, 'gQ7k2');
    assert.equal(permBefore, 'https://clique-aqui-agora.vercel.app/q/gQ7k2');
    const t1 = await invokeRedirect({ query: { slug: 'gQ7k2' }, host: 'clique-aqui-agora.vercel.app' });
    assert.equal(t1.statusCode, 307);
    assert.equal(t1.headers['location'], 'https://www.google.com');
    assert.match(t1.headers['cache-control'], /no-store/);

    // Teste 2 & 3 — Alteração de destino (Google -> Instagram) preservando endereço permanente idêntico
    // E confirmando compatibilidade tanto no novo domínio quanto no domínio antigo (qrcodewish.vercel.app)
    firestoreDocs.set('gQ7k2', {
      fields: {
        ...firestoreDocs.get('gQ7k2')!.fields,
        targetUrl: { stringValue: 'https://www.instagram.com' },
      },
    });
    const permAfter = formatPermanentQrUrl(OFFICIAL_PUBLIC_QR_BASE_URL, 'gQ7k2');
    assert.equal(permAfter, permBefore, 'Permanent URL must remain identical after target update');
    const t2NewDomain = await invokeRedirect({ query: { slug: 'gQ7k2' }, host: 'clique-aqui-agora.vercel.app' });
    assert.equal(t2NewDomain.statusCode, 307);
    assert.equal(t2NewDomain.headers['location'], 'https://www.instagram.com');

    const t2OldDomain = await invokeRedirect({ query: { slug: 'gQ7k2' }, host: 'qrcodewish.vercel.app' });
    assert.equal(t2OldDomain.statusCode, 307);
    assert.equal(t2OldDomain.headers['location'], 'https://www.instagram.com');

    // Teste 4 — Novo QR Code + extração por path (incluindo trailing slash /q/new9K/)
    firestoreDocs.set('new9K', {
      fields: {
        slug: { stringValue: 'new9K' },
        qrId: { stringValue: 'qr_new' },
        ownerId: { stringValue: 'owner_1' },
        status: { stringValue: 'active' },
        targetUrl: { stringValue: 'https://www.google.com/maps' },
      },
    });
    const t4 = await invokeRedirect({ url: '/q/new9K/', host: 'clique-aqui-agora.vercel.app' });
    assert.equal(t4.statusCode, 307);
    assert.equal(t4.headers['location'], 'https://www.google.com/maps');

    // Teste 5 — Desativação retorna HTTP 404 sem cabeçalho Location
    firestoreDocs.set('mR9p4', {
      fields: {
        ...firestoreDocs.get('mR9p4')!.fields,
        status: { stringValue: 'disabled' },
        targetUrl: { stringValue: '' },
      },
    });
    const t5 = await invokeRedirect({ query: { slug: 'mR9p4' } });
    assert.equal(t5.statusCode, 404);
    assert.equal(t5.headers['location'], undefined);

    // Teste 6 — Universalidade (modelos visuais distintos + compatibilidade legado destinationUrl/active)
    const legacyRes = await invokeRedirect({ query: { slug: 'leg88x' }, host: 'qrcodewish.vercel.app' });
    assert.equal(legacyRes.statusCode, 307);
    assert.equal(legacyRes.headers['location'], 'https://www.google.com');

    const models: Array<{ model: 'classic' | 'rounded_corners'; moduleThickness: 'standard' | 'reinforced' | 'extra_reinforced' }> = [
      { model: 'classic', moduleThickness: 'standard' },
      { model: 'classic', moduleThickness: 'reinforced' },
      { model: 'rounded_corners', moduleThickness: 'extra_reinforced' },
    ];
    for (const cfg of models) {
      const permanentUrl = formatPermanentQrUrl(OFFICIAL_PUBLIC_QR_BASE_URL, 'gQ7k2');
      const appearance = {
        model: cfg.model,
        moduleThickness: cfg.moduleThickness,
        fgColor: '#000000',
        bgColor: '#FFFFFF',
        transparentBg: false,
        errorCorrection: 'H' as const,
        marginModules: 4,
        logoId: '',
        logoUrl: '',
        logoSizeRatio: 0.2,
        logoPaddingModules: 1,
      };
      const matrix = buildQrMatrix(permanentUrl, appearance);
      assert.ok(matrix.size >= 21);
      const svg = buildQrSvg(permanentUrl, appearance);
      assert.ok(svg.includes('<svg') && svg.includes('</svg>'));
    }
  } finally {
    globalThis.fetch = originalFetch;
  }
});

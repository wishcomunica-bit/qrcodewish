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

  // Slug validation (3..32 char sequential Vercel slugs like qr1..qr10 + legacy compatibility)
  assert.equal(isValidRedirectSlug('qr1'), true);
  assert.equal(isValidRedirectSlug('qr10'), true);
  assert.equal(isValidRedirectSlug('aB3x9'), true);
  assert.equal(isValidRedirectSlug('abc123'), true);
  assert.equal(isValidRedirectSlug('k7m9p2'), true);
  assert.equal(isValidRedirectSlug('a8F3kP92'), true);
  assert.equal(isValidRedirectSlug('ab'), false);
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

  // 2. Verify vercel.json static redirects configuration (10 QR codes qr1..qr10, permanent: false, before rewrites, zero Firebase)
  const fs = await import('node:fs');
  const path = await import('node:path');
  const { loadVercelRedirects, resolveVercelQrRedirect } = await import('./vercelRedirects');

  const vercelJsonRaw = fs.readFileSync(path.resolve('vercel.json'), 'utf8');
  const redirectsIdx = vercelJsonRaw.indexOf('"redirects"');
  const rewritesIdx = vercelJsonRaw.indexOf('"rewrites"');
  assert.ok(redirectsIdx > -1 && rewritesIdx > -1, 'vercel.json must define redirects and rewrites');
  assert.ok(redirectsIdx < rewritesIdx, 'redirects must appear before rewrites in vercel.json');

  const vercelJson = JSON.parse(vercelJsonRaw) as {
    redirects: Array<{ source: string; destination: string; permanent: boolean }>;
    rewrites: Array<{ source: string; destination: string }>;
  };

  assert.equal(vercelJson.redirects.length, 10, 'Expected 10 prepared redirects (qr1..qr10)');
  for (let i = 1; i <= 10; i++) {
    const rule = vercelJson.redirects.find((r) => r.source === `/q/qr${i}`);
    assert.ok(rule, `Missing redirect rule for /q/qr${i}`);
    assert.equal(rule.permanent, false, `/q/qr${i} must use permanent: false (HTTP 307)`);
    assert.match(rule.destination, /^https:\/\//, `/q/qr${i} destination must be valid HTTPS URL`);
  }

  // Ensure /q/* no longer rewrites to /api/redirect and SPA rewrite excludes q/
  assert.equal(
    vercelJson.rewrites.some((r) => r.destination.includes('/api/redirect')),
    false,
    'vercel.json must not rewrite /q/* to /api/redirect'
  );
  assert.ok(
    vercelJson.rewrites.some((r) => r.source.includes('q/') && r.destination === '/index.html'),
    'SPA rewrite must exclude /q/ so unlisted codes return 404'
  );

  // Verify panel URL format matches vercel.json short path exactly
  assert.equal(
    formatPermanentQrUrl(OFFICIAL_PUBLIC_QR_BASE_URL, 'qr1'),
    'https://clique-aqui-agora.vercel.app/q/qr1'
  );

  // Verify pure resolver + api/redirect.ts perform ZERO fetch() / Firebase calls
  const loadedRedirects = loadVercelRedirects(path.resolve('vercel.json'));
  assert.deepEqual(resolveVercelQrRedirect('qr1', loadedRedirects), {
    status: 307,
    location: 'https://exemplo.com/destino-1',
    permanent: false,
  });
  assert.deepEqual(resolveVercelQrRedirect('naoexiste', loadedRedirects), {
    status: 404,
    location: null,
    permanent: false,
  });

  let fetchCallCount = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => {
    fetchCallCount += 1;
    throw new Error('Redirect MUST NOT call fetch() or query Firebase!');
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
    const t1 = await invokeRedirect({ url: '/q/qr1' });
    assert.equal(t1.statusCode, 307);
    assert.equal(t1.headers['location'], 'https://exemplo.com/destino-1');
    assert.match(t1.headers['cache-control'], /no-store/);

    const t10 = await invokeRedirect({ url: '/q/qr10/' });
    assert.equal(t10.statusCode, 307);
    assert.equal(t10.headers['location'], 'https://exemplo.com/destino-10');

    const tMissing = await invokeRedirect({ url: '/q/naoexiste' });
    assert.equal(tMissing.statusCode, 404);
    assert.equal(tMissing.headers['location'], undefined);

    assert.equal(fetchCallCount, 0, 'Redirect must perform zero Firebase/network calls');

    const models: Array<{ model: 'classic' | 'rounded_corners'; moduleThickness: 'standard' | 'reinforced' | 'extra_reinforced' }> = [
      { model: 'classic', moduleThickness: 'standard' },
      { model: 'classic', moduleThickness: 'reinforced' },
      { model: 'rounded_corners', moduleThickness: 'extra_reinforced' },
    ];
    for (const cfg of models) {
      const permanentUrl = formatPermanentQrUrl(OFFICIAL_PUBLIC_QR_BASE_URL, 'qr1');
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

test('QR created without destination -> destination added later -> redirects immediately, plus 429 fallback resilience and Retry-After', async () => {
  const { clearRedirectFallbackCache } = await import('./redirectHandler');
  const { validateTargetUrl } = await import('./validation');
  const { FirestoreRestError } = await import('./firestoreRest');

  clearRedirectFallbackCache();

  // 1. Validate schemeless URL normalization & security blocks
  const bareDomain = validateTargetUrl('www.instagram.com/minhaloja', true);
  assert.equal(bareDomain.valid, true);
  assert.equal(bareDomain.normalized, 'https://www.instagram.com/minhaloja');
  assert.equal(validateTargetUrl('javascript:alert(1)', true).valid, false);
  assert.equal(validateTargetUrl('https://site.com/com espaco', true).valid, false);

  // 2. Simulate QR created without link (targetUrl: '') -> 404, then link added -> 307
  let dbRecord: PublicRedirectRecord | null = {
    slug: 'k9P2m',
    qrId: 'qr_nolink',
    ownerId: 'owner_1',
    status: 'active',
    targetUrl: '',
  };
  let simulateQuota429 = false;
  let scanCalls = 0;

  async function callRedirect(slug: string) {
    let status = 0;
    const headers: Record<string, string> = {};
    const res = {
      setHeader: (name: string, value: string) => {
        headers[name.toLowerCase()] = value;
      },
      status: (code: number) => {
        status = code;
        return res;
      },
      send: () => {},
      end: () => {},
    };
    await executeDirectQrRedirect(
      slug,
      { method: 'GET', headers: { 'user-agent': 'Mozilla/5.0 (iPhone)' } },
      res,
      {
        lookupRedirect: async (s) => {
          if (simulateQuota429) {
            throw new FirestoreRestError('Firestore REST GET failed with status 429', 429);
          }
          return dbRecord && dbRecord.slug === s ? dbRecord : null;
        },
        recordScan: async () => {
          scanCalls += 1;
        },
      }
    );
    return { status, headers };
  }

  // Initially empty destination -> 404
  const beforeLink = await callRedirect('k9P2m');
  assert.equal(beforeLink.status, 404);
  assert.equal(beforeLink.headers['location'], undefined);

  // Add link later and save -> immediate 307 directly to normalized URL
  dbRecord = {
    ...dbRecord,
    targetUrl: bareDomain.normalized,
  };
  const afterLink = await callRedirect('k9P2m');
  assert.equal(afterLink.status, 307);
  assert.equal(afterLink.headers['location'], 'https://www.instagram.com/minhaloja');
  assert.equal(scanCalls, 1);

  // Change link again while healthy -> fresh read immediately wins (zero stale cache)
  dbRecord = {
    ...dbRecord,
    targetUrl: 'https://www.google.com/search?q=novo',
  };
  const afterSecondEdit = await callRedirect('k9P2m');
  assert.equal(afterSecondEdit.status, 307);
  assert.equal(afterSecondEdit.headers['location'], 'https://www.google.com/search?q=novo');

  // If Firestore temporarily hits 429 on an already-warm slug -> fallback serves last known active 307 (no analytics write)
  const scansBefore429 = scanCalls;
  simulateQuota429 = true;
  const during429Warm = await callRedirect('k9P2m');
  assert.equal(during429Warm.status, 307);
  assert.equal(during429Warm.headers['location'], 'https://www.google.com/search?q=novo');
  assert.equal(scanCalls, scansBefore429);

  // If Firestore hits 429 on an uncached slug -> 503 with Retry-After: 60
  const during429Cold = await callRedirect('unC99');
  assert.equal(during429Cold.status, 503);
  assert.equal(during429Cold.headers['retry-after'], '60');

  // When disabled while healthy -> fallback cache is cleared so later 429 never leaks disabled destination
  simulateQuota429 = false;
  dbRecord = { ...dbRecord, status: 'disabled', targetUrl: '' };
  const afterDisable = await callRedirect('k9P2m');
  assert.equal(afterDisable.status, 404);

  simulateQuota429 = true;
  const afterDisable429 = await callRedirect('k9P2m');
  assert.equal(afterDisable429.status, 503);
  assert.equal(afterDisable429.headers['location'], undefined);
});

test('Regression guard: App.tsx Firestore listener effect uses primitive deps only and all collection subscriptions are bounded with limit()', async () => {
  const fs = await import('node:fs');
  const path = await import('node:path');

  const appSource = fs.readFileSync(path.resolve('src/App.tsx'), 'utf8');
  const listenerMatch = appSource.match(
    /subscribeOwnerQrCodes\(uid,[\s\S]*?return\s*\(\)\s*=>\s*\{[\s\S]*?\};\s*\},\s*\[([^\]]+)\]\);/
  );
  assert.ok(listenerMatch, 'Could not locate Firestore listener useEffect dependency array in src/App.tsx');
  const deps = listenerMatch[1]
    .split(',')
    .map((d) => d.trim())
    .filter(Boolean);
  assert.ok(
    !deps.includes('profile'),
    `Firestore listener effect MUST NOT depend on mutable profile object (causes infinite re-subscription loop). Found deps: ${deps.join(', ')}`
  );
  assert.ok(
    !deps.includes('user'),
    `Firestore listener effect MUST NOT depend on mutable user object. Found deps: ${deps.join(', ')}`
  );
  assert.ok(deps.includes('userUid') && deps.includes('hasProfile'));

  const serviceSource = fs.readFileSync(path.resolve('src/services/firestoreService.ts'), 'utf8');
  for (const col of ['qrCodes', 'qrScanCounters', 'logos', 'redirectHistory', 'scanEvents', 'activityLogs']) {
    const rx = new RegExp(`collection\\(db,\\s*'${col}'\\),\\s*where\\('ownerId',\\s*'==',\\s*uid\\),\\s*limit\\(\\d+\\)`);
    assert.ok(rx.test(serviceSource), `Expected bounded limit() query on ${col} subscription in firestoreService.ts`);
  }
});

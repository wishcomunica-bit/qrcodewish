import test from 'node:test';
import assert from 'node:assert/strict';
import jsQR from 'jsqr';
import {
  analyzeQrBaseUrl,
  isAiStudioHost,
  validateTargetUrl,
  calculatePrintPixels,
  calculateContrastRatio,
  formatPermanentQrUrl,
  sanitizeFileName,
  sanitizeAppearance,
  parseDeviceCategory,
  getModuleThicknessSpec,
  OFFICIAL_PUBLIC_QR_BASE_URL,
} from './validation';
import {
  VERCEL_DESTINATION_NOTICE,
  VERCEL_QR_CATALOG,
  buildSequentialSlugCandidates,
  buildVercelRedirectSnippet,
  getAvailableVercelQrSlots,
  getNextSequentialQrSlot,
  getVercelQrDestination,
  isSlugConfiguredInVercel,
} from './vercelQrCatalog';
import {
  buildQrMatrix,
  buildQrSvg,
  buildQrEps,
  buildQrPdfBlob,
  evaluatePrintSafety,
  getQrRenderGeometry,
  inspectModuleSeparation,
  isFinderPatternModule,
  rasterizeQrToRgba,
} from './qrEngine';
import {
  DEFAULT_QR_APPEARANCE,
  type QrAppearance,
  type QrModel,
  type QrModuleThickness,
} from '../types';

const TEST_PERMANENT_URL = 'https://meudominio.com/q/k7m9p2';
const ALL_THICKNESSES: QrModuleThickness[] = ['standard', 'reinforced', 'extra_reinforced'];
const ALL_MODELS: QrModel[] = ['classic', 'rounded_corners'];

test('URL validation accepts http/https and strictly blocks dangerous protocols', () => {
  assert.equal(validateTargetUrl('https://loja.exemplo.com.br/produto/123').valid, true);
  assert.equal(validateTargetUrl('http://exemplo.com/catalogo.pdf').valid, true);
  assert.equal(validateTargetUrl('javascript:alert(1)').valid, false);
  assert.equal(validateTargetUrl('data:text/html,<script>alert(1)</script>').valid, false);
  assert.equal(validateTargetUrl('file:///etc/passwd').valid, false);
  assert.equal(validateTargetUrl('', false).valid, false);
  assert.equal(validateTargetUrl('', true).valid, true);
});

test('Print DPI pixel calculation matches physical specification (5x5 cm @ 300 DPI = 591x591 px)', () => {
  const res300 = calculatePrintPixels(5, 5, 'cm', 300);
  assert.equal(res300.widthPx, 591);
  assert.equal(res300.heightPx, 591);
  assert.equal(res300.widthMm, 50);

  const res600 = calculatePrintPixels(50, 50, 'mm', 600);
  assert.equal(res600.widthPx, 1181);
  assert.equal(res600.heightPx, 1181);

  const res1200 = calculatePrintPixels(5, 5, 'cm', 1200);
  assert.equal(res1200.widthPx, 2362);
});

test('Vercel QR catalog uses sequential qr1..qr10 from vercel.json and overflows sequentially to qr11, qr12 with warning flag', () => {
  assert.equal(VERCEL_QR_CATALOG.length, 10);
  assert.equal(VERCEL_QR_CATALOG[0].slug, 'qr1');
  assert.equal(VERCEL_QR_CATALOG[9].slug, 'qr10');
  assert.equal(getVercelQrDestination('qr1'), 'https://exemplo.com/destino-1');
  assert.equal(getVercelQrDestination('qr10'), 'https://exemplo.com/destino-10');
  assert.equal(getVercelQrDestination('qr11'), null);
  assert.equal(isSlugConfiguredInVercel('qr1'), true);
  assert.equal(isSlugConfiguredInVercel('qr11'), false);

  // Exact URL for qr1
  assert.equal(
    formatPermanentQrUrl(OFFICIAL_PUBLIC_QR_BASE_URL, 'qr1'),
    'https://clique-aqui-agora.vercel.app/q/qr1'
  );

  // First available slot when empty is qr1
  const first = getNextSequentialQrSlot([]);
  assert.equal(first.slug, 'qr1');
  assert.equal(first.inVercelJson, true);
  assert.equal(first.destination, 'https://exemplo.com/destino-1');

  // Skips used slots in order
  const third = getNextSequentialQrSlot(['qr1', 'qr2']);
  assert.equal(third.slug, 'qr3');
  assert.equal(third.inVercelJson, true);
  assert.equal(getAvailableVercelQrSlots(['qr1', 'qr2']).length, 8);

  // Once qr1..qr10 are all used, allocates qr11 flagged as not yet in vercel.json
  const allTen = Array.from({ length: 10 }, (_, i) => `qr${i + 1}`);
  assert.equal(getAvailableVercelQrSlots(allTen).length, 0);
  const eleventh = getNextSequentialQrSlot(allTen);
  assert.equal(eleventh.slug, 'qr11');
  assert.equal(eleventh.source, '/q/qr11');
  assert.equal(eleventh.inVercelJson, false);

  const twelfth = getNextSequentialQrSlot([...allTen, 'qr11']);
  assert.equal(twelfth.slug, 'qr12');
  assert.equal(twelfth.inVercelJson, false);

  // Candidate builder stays strictly sequential (never random)
  const candidates = buildSequentialSlugCandidates('qr11', allTen);
  assert.equal(candidates[0], 'qr11');
  assert.equal(candidates[1], 'qr12');
  assert.equal(candidates[2], 'qr13');

  // Snippet helper produces valid JSON for vercel.json
  const parsedSnippet = JSON.parse(buildVercelRedirectSnippet('qr11')) as {
    source: string;
    destination: string;
    permanent: boolean;
  };
  assert.equal(parsedSnippet.source, '/q/qr11');
  assert.equal(parsedSnippet.permanent, false);
  assert.equal(
    VERCEL_DESTINATION_NOTICE,
    'Para trocar o destino, altere o vercel.json e publique novamente.'
  );
});

test('Permanent URL formatter produces clean short URLs without duplicate slashes or extra params', () => {
  assert.equal(formatPermanentQrUrl('https://meudominio.com/', 'k7m9p2'), TEST_PERMANENT_URL);
  assert.equal(formatPermanentQrUrl('https://meudominio.com', 'k7m9p2'), TEST_PERMANENT_URL);
  assert.ok(!TEST_PERMANENT_URL.includes('?'));
});

test('Default thickness for new QR codes is reinforced while legacy QR records preserve standard', () => {
  assert.equal(DEFAULT_QR_APPEARANCE.moduleThickness, 'reinforced');

  const legacyWithoutThickness: Partial<QrAppearance> = {
    model: 'classic',
    fgColor: '#000000',
    bgColor: '#FFFFFF',
    transparentBg: false,
    errorCorrection: 'H',
    marginModules: 4,
    logoId: '',
    logoUrl: '',
    logoSizeRatio: 0.2,
    logoPaddingModules: 1,
  };

  // Existing QR codes read from Firestore with 'standard' fallback must NOT change automatically
  const preservedLegacy = sanitizeAppearance(legacyWithoutThickness, 'standard');
  assert.equal(preservedLegacy.moduleThickness, 'standard');

  // New user profile default without saved thickness adopts 'reinforced'
  const newProfileDefault = sanitizeAppearance(legacyWithoutThickness, 'reinforced');
  assert.equal(newProfileDefault.moduleThickness, 'reinforced');

  // Explicit user selection is preserved
  const explicitExtra = sanitizeAppearance(
    { ...legacyWithoutThickness, moduleThickness: 'extra_reinforced' },
    'standard'
  );
  assert.equal(explicitExtra.moduleThickness, 'extra_reinforced');
});

test('Contrast ratio, quiet zone, and excessive module thickness safety guards block unsafe configs', () => {
  assert.equal(calculateContrastRatio('#000000', '#FFFFFF'), 21);
  const lowContrast = evaluatePrintSafety({
    ...DEFAULT_QR_APPEARANCE,
    fgColor: '#CCCCCC',
    bgColor: '#FFFFFF',
  });
  assert.ok(lowContrast.issues.length > 0);

  const lowMargin = evaluatePrintSafety({
    ...DEFAULT_QR_APPEARANCE,
    marginModules: 2,
  });
  assert.ok(lowMargin.issues.some((i) => i.includes('4 módulos')));

  const overThick = evaluatePrintSafety(DEFAULT_QR_APPEARANCE, {
    customBleedOverride: 0.22,
  });
  assert.ok(
    overThick.issues.some((i) => i.includes('espaço livre entre módulos')),
    'Excessive bleed compromising module separation must be blocked'
  );

  const smallExtraWarn = evaluatePrintSafety(
    { ...DEFAULT_QR_APPEARANCE, moduleThickness: 'extra_reinforced' },
    { physicalWidthMm: 20 }
  );
  assert.equal(smallExtraWarn.issues.length, 0);
  assert.ok(smallExtraWarn.warnings.some((w) => w.includes('2,5 cm')));
});

test('Matrix data remains strictly identical across all 3 moduleThickness levels', () => {
  const baseline = buildQrMatrix(TEST_PERMANENT_URL, {
    ...DEFAULT_QR_APPEARANCE,
    moduleThickness: 'standard',
  });

  for (const thickness of ALL_THICKNESSES) {
    const current = buildQrMatrix(TEST_PERMANENT_URL, {
      ...DEFAULT_QR_APPEARANCE,
      moduleThickness: thickness,
    });
    assert.equal(current.size, baseline.size);
    assert.deepEqual(current.modules, baseline.modules);
  }
});

test('Mandatory readability matrix: all 3 thicknesses x 2 models x with/without logo x 3 sizes decode via jsQR', () => {
  const sizes = [220, 420, 680];
  const logoVariants = [
    { label: 'no-logo', logoUrl: '', simulateLogoGraphic: false },
    {
      label: 'with-logo',
      logoUrl: 'https://i.postimg.cc/yNCN9sBy/ESTAMPA-PEITO.png',
      simulateLogoGraphic: true,
    },
  ];

  for (const thickness of ALL_THICKNESSES) {
    for (const model of ALL_MODELS) {
      for (const logoVariant of logoVariants) {
        const appearance: QrAppearance = {
          ...DEFAULT_QR_APPEARANCE,
          model,
          moduleThickness: thickness,
          errorCorrection: 'H',
          marginModules: 4,
          logoUrl: logoVariant.logoUrl,
          logoSizeRatio: 0.2,
          logoPaddingModules: 1,
        };

        for (const sizePx of sizes) {
          const { rgba, width, height } = rasterizeQrToRgba(TEST_PERMANENT_URL, appearance, sizePx, {
            simulateLogoGraphic: logoVariant.simulateLogoGraphic,
          });
          const decoded = jsQR(rgba, width, height, { inversionAttempts: 'dontInvert' });
          assert.ok(
            decoded,
            `jsQR failed to decode [${thickness} | ${model} | ${logoVariant.label} | ${sizePx}px]`
          );
          assert.equal(
            decoded.data,
            TEST_PERMANENT_URL,
            `Decoded URL mismatch for [${thickness} | ${model} | ${logoVariant.label} | ${sizePx}px]`
          );
        }
      }
    }
  }
});

test('Module separation and >= 4-module quiet zone remain strictly uncompromised across all thicknesses and models', () => {
  for (const thickness of ALL_THICKNESSES) {
    for (const model of ALL_MODELS) {
      const appearance: QrAppearance = {
        ...DEFAULT_QR_APPEARANCE,
        model,
        moduleThickness: thickness,
        marginModules: 4,
      };
      const sep = inspectModuleSeparation(TEST_PERMANENT_URL, appearance, 480);
      assert.ok(sep.totalCheckedGaps > 20, 'Should inspect substantial sandwiched white channels');
      assert.equal(
        sep.compromisedGaps,
        0,
        `Detected fused/compromised white channels for [${thickness} | ${model}]`
      );
      assert.equal(
        sep.quietZoneIntact,
        true,
        `4-module quiet zone compromised for [${thickness} | ${model}]`
      );
    }
  }
});

test('True vector SVG export applies controlled thickness, preserves square internal modules, and never rasterizes QR', () => {
  for (const thickness of ALL_THICKNESSES) {
    const spec = getModuleThicknessSpec(thickness);
    const geom = getQrRenderGeometry(29, { ...DEFAULT_QR_APPEARANCE, moduleThickness: thickness });
    const expectedModSize = Number(geom.moduleDrawSize.toFixed(4)).toString();

    const classicSvg = buildQrSvg(
      TEST_PERMANENT_URL,
      { ...DEFAULT_QR_APPEARANCE, model: 'classic', moduleThickness: thickness },
      { widthMm: 50, heightMm: 50 }
    );
    const roundedSvg = buildQrSvg(
      TEST_PERMANENT_URL,
      { ...DEFAULT_QR_APPEARANCE, model: 'rounded_corners', moduleThickness: thickness },
      { widthMm: 50, heightMm: 50 }
    );

    assert.ok(classicSvg.includes(`data-module-thickness="${spec.id}"`));
    assert.ok(classicSvg.includes('width="50mm"') && classicSvg.includes('height="50mm"'));
    assert.ok(classicSvg.includes(`h${expectedModSize}v${expectedModSize}h-${expectedModSize}z`));
    assert.ok(!classicSvg.includes('rx="1.65"'), 'Classic model must keep sharp square finder corners');
    assert.ok(!classicSvg.includes('<image'), 'QR without logo must never contain raster <image>');

    assert.ok(roundedSvg.includes('rx="1.65"'), 'Rounded model must round outer finder ring');
    assert.ok(roundedSvg.includes('rx="0.85"'), 'Rounded model must round inner finder core');
    assert.ok(roundedSvg.includes(`stroke-width="${Number(geom.finderStrokeWidth.toFixed(4))}"`));
    assert.ok(roundedSvg.includes('id="qr-modules"'));
    assert.ok(!roundedSvg.includes('<circle'), 'Internal modules must remain strictly square');
  }
});

test('True vector EPS export generates valid EPSF-3.0 PostScript paths honoring moduleThickness', () => {
  for (const thickness of ALL_THICKNESSES) {
    const geom = getQrRenderGeometry(29, { ...DEFAULT_QR_APPEARANCE, moduleThickness: thickness });
    const modSize = Number(geom.moduleDrawSize.toFixed(4)).toString();

    const eps = buildQrEps(
      TEST_PERMANENT_URL,
      { ...DEFAULT_QR_APPEARANCE, model: 'rounded_corners', moduleThickness: thickness },
      { widthMm: 50, heightMm: 50 }
    );

    assert.ok(eps.startsWith('%!PS-Adobe-3.0 EPSF-3.0'));
    assert.ok(eps.includes('%%BoundingBox: 0 0 142 142'));
    assert.ok(eps.includes(`${modSize} 0 rlineto 0 ${modSize} rlineto -${modSize} 0 rlineto`));
    assert.ok(eps.includes(`${Number(geom.finderStrokeWidth.toFixed(4))} setlinewidth`));
    assert.ok(eps.includes('rrectpath stroke'));
    assert.ok(eps.endsWith('%%EOF'));
  }
});

test('True vector PDF export produces valid non-empty PDF documents at exact mm dimensions across all thicknesses and models', async () => {
  for (const thickness of ALL_THICKNESSES) {
    for (const model of ALL_MODELS) {
      const pdfBlob = buildQrPdfBlob(
        TEST_PERMANENT_URL,
        { ...DEFAULT_QR_APPEARANCE, model, moduleThickness: thickness },
        { widthMm: 50, heightMm: 50 }
      );
      assert.ok(pdfBlob.size > 500, `PDF blob unexpectedly small for ${thickness}/${model}`);
      const header = await pdfBlob.slice(0, 8).text();
      assert.ok(header.startsWith('%PDF-'), `Expected valid %PDF- header, got ${header}`);
    }
  }
});

test('Finder pattern detection isolates exactly the 3 corner 7x7 blocks', () => {
  const { size } = buildQrMatrix(TEST_PERMANENT_URL, DEFAULT_QR_APPEARANCE);
  assert.equal(isFinderPatternModule(0, 0, size), true);
  assert.equal(isFinderPatternModule(6, 6, size), true);
  assert.equal(isFinderPatternModule(0, size - 1, size), true);
  assert.equal(isFinderPatternModule(size - 1, 0, size), true);
  assert.equal(isFinderPatternModule(size - 1, size - 1, size), false);
  assert.equal(isFinderPatternModule(10, 10, size), false);
});

test('Filename sanitization and device category classification', () => {
  assert.equal(sanitizeFileName('Café Especial 500g — Lote #12!'), 'cafe-especial-500g-lote-12');
  assert.equal(parseDeviceCategory('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X)'), 'mobile');
  assert.equal(parseDeviceCategory('Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)'), 'tablet');
  assert.equal(parseDeviceCategory('Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)'), 'desktop');
});

test('Base URL analyzer distinguishes custom domains, official Vercel domains, and Google AI Studio previews', () => {
  const custom = analyzeQrBaseUrl('https://meudominio.com', 'qr1');
  assert.equal(custom.hostKind, 'custom');
  assert.equal(custom.isCustomDomain, true);
  assert.equal(custom.isAiStudioPreview, false);
  assert.equal(custom.isOfficialVercelDomain, false);
  assert.equal(custom.isTemporaryPlatformHost, false);
  assert.equal(custom.recommendation, null);

  const vercel = analyzeQrBaseUrl('https://qr-dinamico.vercel.app', 'qr1');
  assert.equal(vercel.hostKind, 'vercel');
  assert.equal(vercel.isOfficialVercelDomain, true);
  assert.equal(vercel.isAiStudioPreview, false);
  assert.equal(vercel.isCustomDomain, false);
  assert.ok(vercel.recommendation && vercel.recommendation.includes('domínio oficial da Vercel'));

  for (const aisUrl of [
    'https://ais-dev-3wwcphvkjzptk66thcnbag-871360319385.us-east1.run.app',
    'https://ais-pre-3wwcphvkjzptk66thcnbag-871360319385.us-east1.run.app',
    'https://aistudio.google.com/apps',
  ]) {
    assert.equal(isAiStudioHost(aisUrl), true, `Expected AI Studio host detected: ${aisUrl}`);
    const diag = analyzeQrBaseUrl(aisUrl, 'qr1');
    assert.equal(diag.hostKind, 'aistudio_preview');
    assert.equal(diag.isAiStudioPreview, true);
    assert.equal(diag.isCustomDomain, false);
    assert.ok(diag.recommendation && diag.recommendation.includes('Google AI Studio'));
  }

  const local = analyzeQrBaseUrl('http://localhost:3000', 'qr1');
  assert.equal(local.hostKind, 'local');
  assert.equal(local.isTemporaryPlatformHost, true);
});

test('SVG logo embedding escapes XML special characters and rejects unsafe URI schemes', () => {
  const withQueryLogo = buildQrSvg(
    TEST_PERMANENT_URL,
    {
      ...DEFAULT_QR_APPEARANCE,
      logoUrl: 'https://res.cloudinary.com/demo/image/upload/logo.png?a=1&b="x\'<y>',
    },
    { widthMm: 50, heightMm: 50 }
  );
  assert.ok(withQueryLogo.includes('<image'));
  assert.ok(withQueryLogo.includes('&amp;b=&quot;x&apos;&lt;y&gt;'));
  assert.ok(!withQueryLogo.includes('<y>'));

  const withUnsafeLogo = buildQrSvg(
    TEST_PERMANENT_URL,
    {
      ...DEFAULT_QR_APPEARANCE,
      logoUrl: 'javascript:alert(1)',
    },
    { widthMm: 50, heightMm: 50 }
  );
  assert.ok(!withUnsafeLogo.includes('<image'));
  assert.ok(!withUnsafeLogo.includes('javascript:'));
});


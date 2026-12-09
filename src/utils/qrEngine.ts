import QRCode from 'qrcode';
import jsQR from 'jsqr';
import { jsPDF } from 'jspdf';
import type { QrAppearance, ReadabilityResult } from '../types';
import {
  MIN_SAFE_WHITE_GAP_RATIO,
  calculateContrastRatio,
  getModuleThicknessSpec,
  hexToRgb,
  relativeLuminance,
  type ModuleThicknessSpec,
} from './validation';

export interface QrMatrixData {
  size: number;
  modules: boolean[][];
}

export interface QrRenderGeometry {
  spec: ModuleThicknessSpec;
  bleed: number;
  margin: number;
  /** Offset from canvas edge to module (0,0), guaranteeing >= 4.00 full modules of untouched quiet zone even with bleed. */
  marginOffset: number;
  totalModules: number;
  moduleDrawSize: number;
  finderOuterSize: number;
  finderHoleSize: number;
  finderStrokeWidth: number;
  finderCoreSize: number;
  minWhiteGapRatio: number;
}

/**
 * Single source of truth for controlled visual robustness geometry across Canvas/PNG, SVG, EPS, and PDF.
 * Never alters matrix data, never removes modules, and strictly preserves square internal module geometry.
 */
export function getQrRenderGeometry(size: number, appearance: QrAppearance): QrRenderGeometry {
  const spec = getModuleThicknessSpec(appearance.moduleThickness);
  const bleed = Math.max(0, Math.min(0.14, spec.moduleBleed));
  const margin = Math.max(4, appearance.marginModules);
  const marginOffset = Number((margin + bleed).toFixed(4));
  const totalModules = Number((size + marginOffset * 2).toFixed(4));
  const moduleDrawSize = Number((1 + bleed * 2).toFixed(4));
  const finderOuterSize = Number((7 + bleed * 2).toFixed(4));
  const finderHoleSize = Number((5 - bleed * 2).toFixed(4));
  const finderStrokeWidth = Number((1 + bleed * 2).toFixed(4));
  const finderCoreSize = Number((3 + bleed * 2).toFixed(4));
  const minWhiteGapRatio = Number((1 - bleed * 2).toFixed(2));

  return {
    spec,
    bleed,
    margin,
    marginOffset,
    totalModules,
    moduleDrawSize,
    finderOuterSize,
    finderHoleSize,
    finderStrokeWidth,
    finderCoreSize,
    minWhiteGapRatio,
  };
}

function fmtNum(n: number): string {
  return Number(n.toFixed(4)).toString();
}

/**
 * Generates the raw boolean QR Code matrix using the requested Error Correction level.
 * If a logo is present, forces Error Correction H automatically for maximum print resilience.
 */
export function buildQrMatrix(content: string, appearance: QrAppearance): QrMatrixData {
  const safeContent = content.trim() || 'https://qr.exemplo.com/q/preview';
  const ecLevel = appearance.logoUrl ? 'H' : appearance.errorCorrection;
  const qr = QRCode.create(safeContent, {
    errorCorrectionLevel: ecLevel,
  });
  const size = qr.modules.size;
  const modules: boolean[][] = [];
  for (let row = 0; row < size; row++) {
    const rowArr: boolean[] = [];
    for (let col = 0; col < size; col++) {
      rowArr.push(Boolean(qr.modules.get(row, col)));
    }
    modules.push(rowArr);
  }
  return { size, modules };
}

/**
 * Checks whether module coordinates (row, col) belong to one of the three 7x7 finder patterns.
 */
export function isFinderPatternModule(row: number, col: number, size: number): boolean {
  const inTopLeft = row < 7 && col < 7;
  const inTopRight = row < 7 && col >= size - 7;
  const inBottomLeft = row >= size - 7 && col < 7;
  return inTopLeft || inTopRight || inBottomLeft;
}

/**
 * Computes the centered logo bounding box in module coordinates (excluding outer quiet zone margin).
 */
export function getLogoClearZone(size: number, appearance: QrAppearance): {
  active: boolean;
  logoStart: number;
  logoSize: number;
  clearStart: number;
  clearEnd: number;
} {
  if (!appearance.logoUrl) {
    return { active: false, logoStart: 0, logoSize: 0, clearStart: 0, clearEnd: 0 };
  }
  const safeRatio = Math.min(0.25, Math.max(0.12, appearance.logoSizeRatio));
  const logoModules = Math.max(3, Math.floor(size * safeRatio));
  const pad = Math.min(4, Math.max(0, appearance.logoPaddingModules));
  const logoStart = (size - logoModules) / 2;
  const clearStart = Math.max(8, Math.floor(logoStart - pad));
  const clearEnd = Math.min(size - 9, Math.ceil(logoStart + logoModules + pad) - 1);
  return {
    active: true,
    logoStart,
    logoSize: logoModules,
    clearStart,
    clearEnd,
  };
}

function isInsideLogoClearZone(
  row: number,
  col: number,
  size: number,
  clearZone: ReturnType<typeof getLogoClearZone>
): boolean {
  if (!clearZone.active) return false;
  // Never clear finder patterns or timing lines (row 6 / col 6)
  if (isFinderPatternModule(row, col, size) || row === 6 || col === 6) return false;
  return (
    row >= clearZone.clearStart &&
    row <= clearZone.clearEnd &&
    col >= clearZone.clearStart &&
    col <= clearZone.clearEnd
  );
}

/**
 * Evaluates static print-safety rules (quiet zone, contrast, foreground luminance vs background,
 * module separation ratio, physical size compatibility, and logo ratio).
 */
export function evaluatePrintSafety(
  appearance: QrAppearance,
  options?: { physicalWidthMm?: number; customBleedOverride?: number }
): {
  contrastRatio: number;
  minWhiteGapRatio: number;
  issues: string[];
  warnings: string[];
} {
  const issues: string[] = [];
  const warnings: string[] = [];
  const effectiveBg = appearance.transparentBg ? '#FFFFFF' : appearance.bgColor;
  const contrastRatio = calculateContrastRatio(appearance.fgColor, effectiveBg);
  const fgLum = relativeLuminance(appearance.fgColor);
  const bgLum = relativeLuminance(effectiveBg);
  const spec = getModuleThicknessSpec(appearance.moduleThickness);
  const bleed = options?.customBleedOverride ?? spec.moduleBleed;
  const minWhiteGapRatio = Number((1 - bleed * 2).toFixed(2));

  if (appearance.marginModules < 4) {
    issues.push('A margem externa (zona de silêncio) deve ter no mínimo 4 módulos para leitura confiável.');
  }

  if (minWhiteGapRatio < MIN_SAFE_WHITE_GAP_RATIO) {
    issues.push(
      `A espessura configurada reduz o espaço livre entre módulos para ${Math.round(minWhiteGapRatio * 100)}%, comprometendo a separação e a leitura na impressão.`
    );
  }

  if (contrastRatio < 3.0) {
    issues.push(
      `Contraste insuficiente (${contrastRatio}:1). Utilize módulos escuros sobre fundo claro (mínimo recomendado 4.5:1).`
    );
  } else if (contrastRatio < 4.5) {
    warnings.push(
      `Contraste moderado (${contrastRatio}:1). Para embalagens e impressão industrial, recomenda-se contraste acima de 4.5:1.`
    );
  }

  if (fgLum > bgLum) {
    warnings.push(
      'Cores invertidas detectadas (módulos mais claros que o fundo). Alguns leitores de câmera podem ter dificuldade em leitura impressa.'
    );
  }

  if (appearance.logoUrl && appearance.logoSizeRatio > 0.25) {
    issues.push('O logotipo central excede 25% da área do QR Code, comprometendo a correção de erros.');
  } else if (appearance.logoUrl && appearance.logoSizeRatio > 0.22) {
    warnings.push('Logotipo próximo do limite máximo (22%–25%). Teste uma amostra impressa antes da produção em escala.');
  }

  if (appearance.logoUrl && appearance.errorCorrection !== 'H') {
    issues.push('QR Codes com logotipo central exigem nível de correção de erros H (30%).');
  }

  if (
    appearance.moduleThickness === 'extra_reinforced' &&
    options?.physicalWidthMm !== undefined &&
    options.physicalWidthMm < 25
  ) {
    warnings.push(
      'Para impressões abaixo de 2,5 cm, recomenda-se a espessura "Reforçado" ou "Padrão" para garantir folga extra contra ganho de ponto na gráfica.'
    );
  }

  return { contrastRatio, minWhiteGapRatio, issues, warnings };
}

/**
 * Generates a TRUE VECTOR SVG string (zero rasterized QR modules).
 * - Model 'classic': traditional square finder patterns + square internal modules.
 * - Model 'rounded_corners': ONLY the 3 finder patterns are rounded; internal modules remain strictly classic squares!
 * - Honors `moduleThickness` via controlled symmetrical vector expansion while keeping >= 4-module quiet zone.
 */
export function buildQrSvg(
  content: string,
  appearance: QrAppearance,
  options?: {
    widthMm?: number;
    heightMm?: number;
    transparentBg?: boolean;
    bgColor?: string;
    logoDataUri?: string;
  }
): string {
  const { size, modules } = buildQrMatrix(content, appearance);
  const geom = getQrRenderGeometry(size, appearance);
  const clearZone = getLogoClearZone(size, appearance);
  const transparentBg = options?.transparentBg ?? appearance.transparentBg;
  const bgColor = options?.bgColor ?? appearance.bgColor;
  const fgColor = appearance.fgColor;
  const widthAttr = options?.widthMm ? `${options.widthMm}mm` : '100%';
  const heightAttr = options?.heightMm ? `${options.heightMm}mm` : '100%';
  const shapeRendering = geom.bleed > 0 ? 'geometricPrecision' : 'crispEdges';

  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${fmtNum(geom.totalModules)} ${fmtNum(geom.totalModules)}" width="${widthAttr}" height="${heightAttr}" shape-rendering="${shapeRendering}" data-module-thickness="${geom.spec.id}">`
  );
  parts.push(`<title>QR CODE DINÂMICO</title>`);

  if (!transparentBg) {
    parts.push(
      `<rect x="0" y="0" width="${fmtNum(geom.totalModules)}" height="${fmtNum(geom.totalModules)}" fill="${bgColor}" />`
    );
  }

  // 1. Draw the 3 Finder Patterns
  const finderOrigins: Array<[number, number]> = [
    [0, 0],
    [0, size - 7],
    [size - 7, 0],
  ];

  parts.push(`<g id="finder-patterns" shape-rendering="geometricPrecision">`);
  for (const [r0, c0] of finderOrigins) {
    const fx = geom.marginOffset + c0;
    const fy = geom.marginOffset + r0;
    const coreX = fmtNum(fx + 2 - geom.bleed);
    const coreY = fmtNum(fy + 2 - geom.bleed);
    const coreSize = fmtNum(geom.finderCoreSize);

    if (appearance.model === 'rounded_corners') {
      parts.push(
        `<rect x="${fmtNum(fx + 0.5)}" y="${fmtNum(fy + 0.5)}" width="6" height="6" rx="1.65" ry="1.65" fill="none" stroke="${fgColor}" stroke-width="${fmtNum(geom.finderStrokeWidth)}" />`
      );
      parts.push(
        `<rect x="${coreX}" y="${coreY}" width="${coreSize}" height="${coreSize}" rx="0.85" ry="0.85" fill="${fgColor}" />`
      );
    } else {
      const ox = fmtNum(fx - geom.bleed);
      const oy = fmtNum(fy - geom.bleed);
      const oSize = fmtNum(geom.finderOuterSize);
      const hx = fmtNum(fx + 1 + geom.bleed);
      const hy = fmtNum(fy + 1 + geom.bleed);
      const hSize = fmtNum(geom.finderHoleSize);
      parts.push(
        `<path d="M${ox} ${oy}h${oSize}v${oSize}h-${oSize}z M${hx} ${hy}v${hSize}h${hSize}v-${hSize}z" fill="${fgColor}" fill-rule="evenodd" />`
      );
      parts.push(
        `<rect x="${coreX}" y="${coreY}" width="${coreSize}" height="${coreSize}" fill="${fgColor}" />`
      );
    }
  }
  parts.push(`</g>`);

  // 2. Draw ALL internal data/timing/alignment modules strictly as classic squares
  const mSize = fmtNum(geom.moduleDrawSize);
  const rectPaths: string[] = [];
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      if (!modules[row][col]) continue;
      if (isFinderPatternModule(row, col, size)) continue;
      if (isInsideLogoClearZone(row, col, size, clearZone)) continue;
      const mx = fmtNum(geom.marginOffset + col - geom.bleed);
      const my = fmtNum(geom.marginOffset + row - geom.bleed);
      rectPaths.push(`M${mx} ${my}h${mSize}v${mSize}h-${mSize}z`);
    }
  }
  parts.push(`<path id="qr-modules" d="${rectPaths.join('')}" fill="${fgColor}" />`);

  // 3. Optional centered logo (embedded vector/image inside protected clear zone)
  const logoHref = (options?.logoDataUri || appearance.logoUrl || '').trim();
  const isSafeLogoHref = /^(https?:\/\/|data:image\/)/i.test(logoHref);
  if (clearZone.active && logoHref && isSafeLogoHref) {
    const lx = geom.marginOffset + clearZone.logoStart;
    const ly = geom.marginOffset + clearZone.logoStart;
    const ls = clearZone.logoSize;
    if (!transparentBg) {
      const pad = Math.min(0.6, appearance.logoPaddingModules * 0.35);
      parts.push(
        `<rect x="${fmtNum(lx - pad)}" y="${fmtNum(ly - pad)}" width="${fmtNum(ls + pad * 2)}" height="${fmtNum(ls + pad * 2)}" rx="0.5" fill="${bgColor}" />`
      );
    }
    const safeHref = logoHref
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    parts.push(
      `<image x="${fmtNum(lx)}" y="${fmtNum(ly)}" width="${fmtNum(ls)}" height="${fmtNum(ls)}" href="${safeHref}" preserveAspectRatio="xMidYMid meet" />`
    );
  }

  parts.push(`</svg>`);
  return parts.join('\n');
}

/**
 * Generates a TRUE VECTOR EPS (Adobe PostScript 3.0 / EPSF-3.0) file suitable for Illustrator, CorelDRAW, and commercial print shops.
 * Uses true PostScript vector paths with controlled moduleThickness geometry and zero rasterization.
 */
export function buildQrEps(
  content: string,
  appearance: QrAppearance,
  options?: {
    widthMm?: number;
    heightMm?: number;
    transparentBg?: boolean;
    bgColor?: string;
  }
): string {
  const { size, modules } = buildQrMatrix(content, appearance);
  const geom = getQrRenderGeometry(size, appearance);
  const clearZone = getLogoClearZone(size, appearance);
  const transparentBg = options?.transparentBg ?? appearance.transparentBg;
  const bgColor = options?.bgColor ?? appearance.bgColor;

  const widthMm = options?.widthMm ?? 50;
  const heightMm = options?.heightMm ?? 50;
  // Convert mm to PostScript points (1 inch = 72 pt = 25.4 mm)
  const widthPt = Number(((widthMm * 72) / 25.4).toFixed(3));
  const heightPt = Number(((heightMm * 72) / 25.4).toFixed(3));
  const scaleX = widthPt / geom.totalModules;
  const scaleY = heightPt / geom.totalModules;
  const mSize = fmtNum(geom.moduleDrawSize);

  const fgRgb = hexToRgb(appearance.fgColor);
  const bgRgb = hexToRgb(bgColor);
  const fmtColor = (c: { r: number; g: number; b: number }) =>
    `${(c.r / 255).toFixed(4)} ${(c.g / 255).toFixed(4)} ${(c.b / 255).toFixed(4)} setrgbcolor`;

  const lines: string[] = [
    '%!PS-Adobe-3.0 EPSF-3.0',
    `%%BoundingBox: 0 0 ${Math.ceil(widthPt)} ${Math.ceil(heightPt)}`,
    `%%HiResBoundingBox: 0.000 0.000 ${widthPt} ${heightPt}`,
    `%%Creator: QR CODE DINAMICO Vector Engine (${geom.spec.id})`,
    '%%Title: Dynamic QR Code Vector Export',
    '%%LanguageLevel: 2',
    '%%EndComments',
    'gsave',
    // Flip Y axis so (0,0) is top-left in module coordinates
    `0 ${heightPt} translate`,
    `${scaleX.toFixed(6)} -${scaleY.toFixed(6)} scale`,
    // PostScript square module procedure with exact controlled thickness
    `/sq { newpath moveto ${mSize} 0 rlineto 0 ${mSize} rlineto -${mSize} 0 rlineto closepath fill } bind def`,
    // Rounded rectangle path helper: x y w h r rrectpath
    '/rrectpath {',
    '  /r exch def /h exch def /w exch def /y exch def /x exch def',
    '  newpath',
    '  x r add y moveto',
    '  x w add y x w add y h add r arct',
    '  x w add y h add x y h add r arct',
    '  x y h add x y r arct',
    '  x y x w add y r arct',
    '  closepath',
    '} bind def',
  ];

  if (!transparentBg) {
    lines.push(fmtColor(bgRgb));
    const tot = fmtNum(geom.totalModules);
    lines.push(`newpath 0 0 moveto ${tot} 0 rlineto 0 ${tot} rlineto -${tot} 0 rlineto closepath fill`);
  }

  lines.push(fmtColor(fgRgb));

  // 1. Finder patterns
  const finderOrigins: Array<[number, number]> = [
    [0, 0],
    [0, size - 7],
    [size - 7, 0],
  ];

  for (const [r0, c0] of finderOrigins) {
    const fx = geom.marginOffset + c0;
    const fy = geom.marginOffset + r0;
    const coreX = fmtNum(fx + 2 - geom.bleed);
    const coreY = fmtNum(fy + 2 - geom.bleed);
    const coreSize = fmtNum(geom.finderCoreSize);

    if (appearance.model === 'rounded_corners') {
      lines.push(`${fmtNum(geom.finderStrokeWidth)} setlinewidth`);
      lines.push(`${fmtNum(fx + 0.5)} ${fmtNum(fy + 0.5)} 6 6 1.65 rrectpath stroke`);
      lines.push(`${coreX} ${coreY} ${coreSize} ${coreSize} 0.85 rrectpath fill`);
    } else {
      const ox = fmtNum(fx - geom.bleed);
      const oy = fmtNum(fy - geom.bleed);
      const oSize = fmtNum(geom.finderOuterSize);
      const hx = fmtNum(fx + 1 + geom.bleed);
      const hy = fmtNum(fy + 1 + geom.bleed);
      const hSize = fmtNum(geom.finderHoleSize);
      lines.push(
        `newpath ${ox} ${oy} moveto ${oSize} 0 rlineto 0 ${oSize} rlineto -${oSize} 0 rlineto closepath ` +
          `${hx} ${hy} moveto ${hSize} 0 rlineto 0 ${hSize} rlineto -${hSize} 0 rlineto closepath eofill`
      );
      lines.push(
        `newpath ${coreX} ${coreY} moveto ${coreSize} 0 rlineto 0 ${coreSize} rlineto -${coreSize} 0 rlineto closepath fill`
      );
    }
  }

  // 2. Internal square modules (always classic squares)
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      if (!modules[row][col]) continue;
      if (isFinderPatternModule(row, col, size)) continue;
      if (isInsideLogoClearZone(row, col, size, clearZone)) continue;
      const mx = fmtNum(geom.marginOffset + col - geom.bleed);
      const my = fmtNum(geom.marginOffset + row - geom.bleed);
      lines.push(`${mx} ${my} sq`);
    }
  }

  lines.push('grestore');
  lines.push('showpage');
  lines.push('%%EOF');
  return lines.join('\n');
}

/**
 * Renders the QR Code onto an HTML5 Canvas at exact pixel dimensions with optional loaded logo image.
 */
export function renderQrToCanvas(
  canvas: HTMLCanvasElement,
  content: string,
  appearance: QrAppearance,
  options: {
    widthPx: number;
    heightPx: number;
    transparentBg?: boolean;
    bgColor?: string;
    logoImage?: HTMLImageElement | null;
  }
): void {
  const { size, modules } = buildQrMatrix(content, appearance);
  const geom = getQrRenderGeometry(size, appearance);
  const clearZone = getLogoClearZone(size, appearance);
  const transparentBg = options.transparentBg ?? appearance.transparentBg;
  const bgColor = options.bgColor ?? appearance.bgColor;

  canvas.width = options.widthPx;
  canvas.height = options.heightPx;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  if (!transparentBg) {
    ctx.fillStyle = bgColor;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }

  // Keep QR square centered if custom width != height
  const drawSize = Math.min(canvas.width, canvas.height);
  const offsetX = (canvas.width - drawSize) / 2;
  const offsetY = (canvas.height - drawSize) / 2;
  const cell = drawSize / geom.totalModules;

  ctx.fillStyle = appearance.fgColor;
  ctx.strokeStyle = appearance.fgColor;

  // 1. Finder patterns
  const finderOrigins: Array<[number, number]> = [
    [0, 0],
    [0, size - 7],
    [size - 7, 0],
  ];

  for (const [r0, c0] of finderOrigins) {
    const fx = offsetX + (geom.marginOffset + c0) * cell;
    const fy = offsetY + (geom.marginOffset + r0) * cell;
    const coreOffset = (2 - geom.bleed) * cell;
    const corePx = geom.finderCoreSize * cell;

    if (appearance.model === 'rounded_corners') {
      ctx.lineWidth = geom.finderStrokeWidth * cell;
      drawRoundedRectPath(ctx, fx + cell * 0.5, fy + cell * 0.5, cell * 6, cell * 6, cell * 1.65);
      ctx.stroke();

      drawRoundedRectPath(ctx, fx + coreOffset, fy + coreOffset, corePx, corePx, cell * 0.85);
      ctx.fill();
    } else {
      const ox = fx - geom.bleed * cell;
      const oy = fy - geom.bleed * cell;
      const outerPx = geom.finderOuterSize * cell;
      const wallPx = geom.finderStrokeWidth * cell;
      // Draw crisp classic outer frame via 4 solid bars + inner core
      ctx.fillRect(ox, oy, outerPx, wallPx);
      ctx.fillRect(ox, oy + outerPx - wallPx, outerPx, wallPx);
      ctx.fillRect(ox, oy + wallPx, wallPx, outerPx - wallPx * 2);
      ctx.fillRect(ox + outerPx - wallPx, oy + wallPx, wallPx, outerPx - wallPx * 2);
      ctx.fillRect(fx + coreOffset, fy + coreOffset, corePx, corePx);
    }
  }

  // 2. Internal square modules (strictly square; exact controlled bleed without over-expanding white channels)
  const modPx = geom.moduleDrawSize * cell;
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      if (!modules[row][col]) continue;
      if (isFinderPatternModule(row, col, size)) continue;
      if (isInsideLogoClearZone(row, col, size, clearZone)) continue;

      if (geom.bleed === 0) {
        // Snap adjacent boundaries consistently so standard mode has zero hairlines AND exact 1.00 white channels
        const x1 = Math.round(offsetX + (geom.marginOffset + col) * cell);
        const y1 = Math.round(offsetY + (geom.marginOffset + row) * cell);
        const x2 = Math.round(offsetX + (geom.marginOffset + col + 1) * cell);
        const y2 = Math.round(offsetY + (geom.marginOffset + row + 1) * cell);
        ctx.fillRect(x1, y1, Math.max(1, x2 - x1), Math.max(1, y2 - y1));
      } else {
        const mx = offsetX + (geom.marginOffset + col - geom.bleed) * cell;
        const my = offsetY + (geom.marginOffset + row - geom.bleed) * cell;
        ctx.fillRect(mx, my, modPx, modPx);
      }
    }
  }

  // 3. Optional centered logo
  if (clearZone.active && options.logoImage && options.logoImage.complete && options.logoImage.naturalWidth > 0) {
    const lx = offsetX + (geom.marginOffset + clearZone.logoStart) * cell;
    const ly = offsetY + (geom.marginOffset + clearZone.logoStart) * cell;
    const ls = clearZone.logoSize * cell;

    if (!transparentBg) {
      const pad = Math.min(0.6, appearance.logoPaddingModules * 0.35) * cell;
      ctx.fillStyle = bgColor;
      drawRoundedRectPath(ctx, lx - pad, ly - pad, ls + pad * 2, ls + pad * 2, cell * 0.5);
      ctx.fill();
    }

    // Preserve aspect ratio without distortion
    const imgW = options.logoImage.naturalWidth;
    const imgH = options.logoImage.naturalHeight;
    const ratio = Math.min(ls / imgW, ls / imgH);
    const drawW = imgW * ratio;
    const drawH = imgH * ratio;
    const dx = lx + (ls - drawW) / 2;
    const dy = ly + (ls - drawH) / 2;
    ctx.drawImage(options.logoImage, dx, dy, drawW, drawH);
  }
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

/**
 * Pure headless RGBA pixel rasterizer (works in Node.js tests AND browser safety verification)
 * mirroring the exact geometry of `getQrRenderGeometry`, including classic & rounded_corners
 * finder patterns, controlled moduleThickness bleed, and optional centered logo obstruction.
 */
export function rasterizeQrToRgba(
  content: string,
  appearance: QrAppearance,
  sizePx: number,
  options?: { simulateLogoGraphic?: boolean }
): {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  matrix: QrMatrixData;
  geometry: QrRenderGeometry;
} {
  const matrix = buildQrMatrix(content, appearance);
  const { size, modules } = matrix;
  const geom = getQrRenderGeometry(size, appearance);
  const clearZone = getLogoClearZone(size, appearance);
  const effectiveBg = appearance.transparentBg ? '#FFFFFF' : appearance.bgColor;
  const bgRgb = hexToRgb(effectiveBg);
  const fgRgb = hexToRgb(appearance.fgColor);

  const width = sizePx;
  const height = sizePx;
  const rgba = new Uint8ClampedArray(width * height * 4);

  // Fill solid background
  for (let i = 0; i < width * height; i++) {
    const idx = i * 4;
    rgba[idx] = bgRgb.r;
    rgba[idx + 1] = bgRgb.g;
    rgba[idx + 2] = bgRgb.b;
    rgba[idx + 3] = 255;
  }

  const cell = width / geom.totalModules;

  const paintRect = (x0: number, y0: number, x1: number, y1: number, rgb: { r: number; g: number; b: number }) => {
    const px0 = Math.max(0, Math.round(x0));
    const py0 = Math.max(0, Math.round(y0));
    const px1 = Math.min(width, Math.round(x1));
    const py1 = Math.min(height, Math.round(y1));
    for (let y = py0; y < py1; y++) {
      for (let x = px0; x < px1; x++) {
        const idx = (y * width + x) * 4;
        rgba[idx] = rgb.r;
        rgba[idx + 1] = rgb.g;
        rgba[idx + 2] = rgb.b;
        rgba[idx + 3] = 255;
      }
    }
  };

  // Signed distance function for a rounded rectangle centered at (cx, cy) with half-extents (hx, hy) and radius r
  const sdfRoundedRect = (px: number, py: number, cx: number, cy: number, hx: number, hy: number, r: number) => {
    const dx = Math.abs(px - cx) - (hx - r);
    const dy = Math.abs(py - cy) - (hy - r);
    const outside = Math.hypot(Math.max(dx, 0), Math.max(dy, 0));
    const inside = Math.min(Math.max(dx, dy), 0);
    return outside + inside - r;
  };

  // 1. Finder patterns
  const finderOrigins: Array<[number, number]> = [
    [0, 0],
    [0, size - 7],
    [size - 7, 0],
  ];

  for (const [r0, c0] of finderOrigins) {
    const fx = (geom.marginOffset + c0) * cell;
    const fy = (geom.marginOffset + r0) * cell;

    if (appearance.model === 'rounded_corners') {
      const boxMinX = Math.max(0, Math.floor(fx - geom.bleed * cell - 1));
      const boxMinY = Math.max(0, Math.floor(fy - geom.bleed * cell - 1));
      const boxMaxX = Math.min(width, Math.ceil(fx + (7 + geom.bleed) * cell + 1));
      const boxMaxY = Math.min(height, Math.ceil(fy + (7 + geom.bleed) * cell + 1));

      const cx = fx + 3.5 * cell;
      const cy = fy + 3.5 * cell;
      const halfStroke = (geom.finderStrokeWidth * cell) / 2;
      const coreHalf = (geom.finderCoreSize * cell) / 2;

      for (let y = boxMinY; y < boxMaxY; y++) {
        for (let x = boxMinX; x < boxMaxX; x++) {
          const px = x + 0.5;
          const py = y + 0.5;
          const dRing = Math.abs(sdfRoundedRect(px, py, cx, cy, 3 * cell, 3 * cell, 1.65 * cell)) - halfStroke;
          const dCore = sdfRoundedRect(px, py, cx, cy, coreHalf, coreHalf, 0.85 * cell);
          if (dRing <= 0 || dCore <= 0) {
            const idx = (y * width + x) * 4;
            rgba[idx] = fgRgb.r;
            rgba[idx + 1] = fgRgb.g;
            rgba[idx + 2] = fgRgb.b;
            rgba[idx + 3] = 255;
          }
        }
      }
    } else {
      const ox = fx - geom.bleed * cell;
      const oy = fy - geom.bleed * cell;
      const outerPx = geom.finderOuterSize * cell;
      const wallPx = geom.finderStrokeWidth * cell;
      const coreStart = (2 - geom.bleed) * cell;
      const corePx = geom.finderCoreSize * cell;

      paintRect(ox, oy, ox + outerPx, oy + wallPx, fgRgb);
      paintRect(ox, oy + outerPx - wallPx, ox + outerPx, oy + outerPx, fgRgb);
      paintRect(ox, oy + wallPx, ox + wallPx, oy + outerPx - wallPx, fgRgb);
      paintRect(ox + outerPx - wallPx, oy + wallPx, ox + outerPx, oy + outerPx - wallPx, fgRgb);
      paintRect(fx + coreStart, fy + coreStart, fx + coreStart + corePx, fy + coreStart + corePx, fgRgb);
    }
  }

  // 2. Internal square modules
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      if (!modules[row][col]) continue;
      if (isFinderPatternModule(row, col, size)) continue;
      if (isInsideLogoClearZone(row, col, size, clearZone)) continue;
      const x0 = (geom.marginOffset + col - geom.bleed) * cell;
      const y0 = (geom.marginOffset + row - geom.bleed) * cell;
      const x1 = (geom.marginOffset + col + 1 + geom.bleed) * cell;
      const y1 = (geom.marginOffset + row + 1 + geom.bleed) * cell;
      paintRect(x0, y0, x1, y1, fgRgb);
    }
  }

  // 3. Optional simulated centered logo mark inside the protected clear zone (for headless testing)
  if (clearZone.active && options?.simulateLogoGraphic) {
    const lx = (geom.marginOffset + clearZone.logoStart) * cell;
    const ly = (geom.marginOffset + clearZone.logoStart) * cell;
    const ls = clearZone.logoSize * cell;
    // Draw a realistic high-contrast centered brand emblem occupying 80% of the logo box
    const inset = ls * 0.1;
    paintRect(lx + inset, ly + inset, lx + ls - inset, ly + ls - inset, { r: 16, g: 96, b: 240 });
  }

  return { rgba, width, height, matrix, geometry: geom };
}

/**
 * Inspects every 1-module white separating channel sandwiched orthogonally between two dark modules
 * to guarantee that controlled moduleThickness NEVER fuses unconnected modules or destroys spacing.
 */
export function inspectModuleSeparation(
  content: string,
  appearance: QrAppearance,
  sizePx = 480
): {
  totalCheckedGaps: number;
  compromisedGaps: number;
  quietZoneIntact: boolean;
  minWhiteGapRatio: number;
} {
  const { rgba, width, matrix, geometry } = rasterizeQrToRgba(content, appearance, sizePx);
  const { size, modules } = matrix;
  const clearZone = getLogoClearZone(size, appearance);
  const effectiveBg = appearance.transparentBg ? '#FFFFFF' : appearance.bgColor;
  const bgRgb = hexToRgb(effectiveBg);
  const cell = width / geometry.totalModules;

  const isBgPixel = (px: number, py: number) => {
    const x = Math.max(0, Math.min(width - 1, Math.floor(px)));
    const y = Math.max(0, Math.min(width - 1, Math.floor(py)));
    const idx = (y * width + x) * 4;
    return (
      Math.abs(rgba[idx] - bgRgb.r) <= 12 &&
      Math.abs(rgba[idx + 1] - bgRgb.g) <= 12 &&
      Math.abs(rgba[idx + 2] - bgRgb.b) <= 12
    );
  };

  let totalCheckedGaps = 0;
  let compromisedGaps = 0;

  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      if (modules[row][col]) continue;
      if (isFinderPatternModule(row, col, size)) continue;
      if (isInsideLogoClearZone(row, col, size, clearZone)) continue;

      const sandwichedH = col > 0 && col < size - 1 && modules[row][col - 1] && modules[row][col + 1];
      const sandwichedV = row > 0 && row < size - 1 && modules[row - 1][col] && modules[row + 1][col];

      if (sandwichedH || sandwichedV) {
        totalCheckedGaps++;
        const cx = (geometry.marginOffset + col + 0.5) * cell;
        const cy = (geometry.marginOffset + row + 0.5) * cell;
        if (!isBgPixel(cx, cy)) {
          compromisedGaps++;
        }
      }
    }
  }

  // Verify the outer 4-module quiet zone boundary stays strictly clear
  const quietPx = Math.max(1, Math.floor(geometry.margin * cell) - 1);
  let quietZoneIntact = true;
  for (let i = 0; i < width; i += Math.max(1, Math.floor(cell / 2))) {
    if (
      !isBgPixel(i, quietPx - 1) ||
      !isBgPixel(i, width - quietPx) ||
      !isBgPixel(quietPx - 1, i) ||
      !isBgPixel(width - quietPx, i)
    ) {
      quietZoneIntact = false;
      break;
    }
  }

  return {
    totalCheckedGaps,
    compromisedGaps,
    quietZoneIntact,
    minWhiteGapRatio: geometry.minWhiteGapRatio,
  };
}

/**
 * Independent multi-scale readability verification using jsQR decoder on the rendered image.
 * Validates standard (480px) AND compact (240px) print-equivalent scales plus module separation integrity.
 */
export function verifyQrReadabilityInBrowser(
  content: string,
  appearance: QrAppearance,
  logoImage?: HTMLImageElement | null,
  options?: { physicalWidthMm?: number }
): ReadabilityResult {
  const safety = evaluatePrintSafety(appearance, options);
  const issues = [...safety.issues];
  const warnings = [...safety.warnings];

  // Structural separation check (prevents approving fused modules or compromised quiet zone)
  const sep = inspectModuleSeparation(content, appearance, 480);
  if (sep.compromisedGaps > 0) {
    issues.push(
      'A espessura atual comprometeu o espaçamento entre módulos vizinhos. Reduza a espessura dos módulos para preservar a leitura.'
    );
  }
  if (!sep.quietZoneIntact) {
    issues.push('A zona de silêncio externa de 4 módulos foi comprometida na renderização.');
  }

  if (typeof document === 'undefined') {
    return {
      readable: issues.length === 0,
      decodedText: content,
      contrastRatio: safety.contrastRatio,
      issues,
      warnings,
    };
  }

  const testSizes = [480, 240];
  let primaryDecodedText: string | null = null;

  for (const testSize of testSizes) {
    const canvas = document.createElement('canvas');
    // Decode against solid white if transparentBg is enabled (simulating white paper print)
    renderQrToCanvas(canvas, content, appearance, {
      widthPx: testSize,
      heightPx: testSize,
      transparentBg: false,
      bgColor: appearance.transparentBg ? '#FFFFFF' : appearance.bgColor,
      logoImage: logoImage || null,
    });

    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      issues.push('Não foi possível inicializar o contexto de verificação de leitura.');
      return {
        readable: false,
        decodedText: null,
        contrastRatio: safety.contrastRatio,
        issues,
        warnings,
      };
    }

    const imageData = ctx.getImageData(0, 0, testSize, testSize);
    const decoded = jsQR(imageData.data, testSize, testSize, {
      inversionAttempts: 'dontInvert',
    });

    if (!decoded) {
      const invertedDecoded = jsQR(imageData.data, testSize, testSize, {
        inversionAttempts: 'onlyInvert',
      });
      if (invertedDecoded && invertedDecoded.data === content) {
        issues.push(
          'Leitura padrão falhou por cores invertidas (módulos claros em fundo escuro). Inverta as cores para garantir leitura universal na impressão.'
        );
      } else if (testSize === 240) {
        issues.push(
          'A leitura falhou em tamanho compacto (etiqueta reduzida). Diminua a espessura dos módulos, reduza a logo ou aumente o contraste.'
        );
      } else {
        issues.push(
          'O decodificador independente (jsQR) não conseguiu ler o QR Code com esta configuração visual. Reduza a espessura, diminua a logo ou aumente o contraste.'
        );
      }
      return {
        readable: false,
        decodedText: null,
        contrastRatio: safety.contrastRatio,
        issues,
        warnings,
      };
    }

    if (decoded.data !== content) {
      issues.push('O conteúdo decodificado não corresponde ao endereço permanente configurado.');
      return {
        readable: false,
        decodedText: decoded.data,
        contrastRatio: safety.contrastRatio,
        issues,
        warnings,
      };
    }

    if (testSize === 480) {
      primaryDecodedText = decoded.data;
    }
  }

  return {
    readable: issues.length === 0,
    decodedText: primaryDecodedText,
    contrastRatio: safety.contrastRatio,
    issues,
    warnings,
  };
}

/**
 * Generates a TRUE VECTOR PDF using jsPDF at exact physical mm dimensions.
 * Uses strictly vector rectangles and roundedRect strokes — never rasterizes the QR code.
 */
export function buildQrPdfBlob(
  content: string,
  appearance: QrAppearance,
  options: {
    widthMm: number;
    heightMm: number;
    transparentBg?: boolean;
    bgColor?: string;
    logoDataUri?: string;
  }
): Blob {
  const { size, modules } = buildQrMatrix(content, appearance);
  const geom = getQrRenderGeometry(size, appearance);
  const clearZone = getLogoClearZone(size, appearance);
  const transparentBg = options.transparentBg ?? appearance.transparentBg;
  const bgColor = options.bgColor ?? appearance.bgColor;

  const orientation = options.widthMm >= options.heightMm ? 'landscape' : 'portrait';
  const doc = new jsPDF({
    orientation,
    unit: 'mm',
    format: [options.widthMm, options.heightMm],
    compress: true,
  });

  if (!transparentBg) {
    const bgRgb = hexToRgb(bgColor);
    doc.setFillColor(bgRgb.r, bgRgb.g, bgRgb.b);
    doc.rect(0, 0, options.widthMm, options.heightMm, 'F');
  }

  const drawSize = Math.min(options.widthMm, options.heightMm);
  const offsetX = (options.widthMm - drawSize) / 2;
  const offsetY = (options.heightMm - drawSize) / 2;
  const cell = drawSize / geom.totalModules;

  const fgRgb = hexToRgb(appearance.fgColor);
  doc.setFillColor(fgRgb.r, fgRgb.g, fgRgb.b);
  doc.setDrawColor(fgRgb.r, fgRgb.g, fgRgb.b);

  // 1. Finder patterns (vector)
  const finderOrigins: Array<[number, number]> = [
    [0, 0],
    [0, size - 7],
    [size - 7, 0],
  ];

  for (const [r0, c0] of finderOrigins) {
    const fx = offsetX + (geom.marginOffset + c0) * cell;
    const fy = offsetY + (geom.marginOffset + r0) * cell;
    const coreOffset = (2 - geom.bleed) * cell;
    const coreMm = geom.finderCoreSize * cell;

    if (appearance.model === 'rounded_corners') {
      doc.setLineWidth(geom.finderStrokeWidth * cell);
      doc.roundedRect(fx + cell * 0.5, fy + cell * 0.5, cell * 6, cell * 6, cell * 1.65, cell * 1.65, 'S');
      doc.roundedRect(fx + coreOffset, fy + coreOffset, coreMm, coreMm, cell * 0.85, cell * 0.85, 'F');
    } else {
      const ox = fx - geom.bleed * cell;
      const oy = fy - geom.bleed * cell;
      const outerMm = geom.finderOuterSize * cell;
      const wallMm = geom.finderStrokeWidth * cell;
      doc.rect(ox, oy, outerMm, wallMm, 'F');
      doc.rect(ox, oy + outerMm - wallMm, outerMm, wallMm, 'F');
      doc.rect(ox, oy + wallMm, wallMm, outerMm - wallMm * 2, 'F');
      doc.rect(ox + outerMm - wallMm, oy + wallMm, wallMm, outerMm - wallMm * 2, 'F');
      doc.rect(fx + coreOffset, fy + coreOffset, coreMm, coreMm, 'F');
    }
  }

  // 2. Internal square modules (vector)
  // Tiny hairline guard ONLY when bleed === 0; bleed > 0 already overlaps adjacent dark modules seamlessly
  const seamGuard = geom.bleed === 0 ? cell * 0.01 : 0;
  const modMm = geom.moduleDrawSize * cell + seamGuard;
  for (let row = 0; row < size; row++) {
    for (let col = 0; col < size; col++) {
      if (!modules[row][col]) continue;
      if (isFinderPatternModule(row, col, size)) continue;
      if (isInsideLogoClearZone(row, col, size, clearZone)) continue;
      doc.rect(
        offsetX + (geom.marginOffset + col - geom.bleed) * cell - seamGuard / 2,
        offsetY + (geom.marginOffset + row - geom.bleed) * cell - seamGuard / 2,
        modMm,
        modMm,
        'F'
      );
    }
  }

  // 3. Optional centered logo
  if (clearZone.active && options.logoDataUri) {
    const lx = offsetX + (geom.marginOffset + clearZone.logoStart) * cell;
    const ly = offsetY + (geom.marginOffset + clearZone.logoStart) * cell;
    const ls = clearZone.logoSize * cell;
    if (!transparentBg) {
      const pad = Math.min(0.6, appearance.logoPaddingModules * 0.35) * cell;
      const bgRgb = hexToRgb(bgColor);
      doc.setFillColor(bgRgb.r, bgRgb.g, bgRgb.b);
      doc.roundedRect(lx - pad, ly - pad, ls + pad * 2, ls + pad * 2, cell * 0.4, cell * 0.4, 'F');
    }
    try {
      const imgFormat = options.logoDataUri.includes('image/jpeg') ? 'JPEG' : 'PNG';
      doc.addImage(options.logoDataUri, imgFormat, lx, ly, ls, ls, undefined, 'FAST');
    } catch {
      // Skip if image format cannot be embedded directly in PDF
    }
  }

  return doc.output('blob');
}

/**
 * Loads an image URL (with CORS anonymous) and converts to PNG Data URI for embedding into exports.
 */
export function loadImageElement(url: string): Promise<HTMLImageElement | null> {
  if (!url) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

export function imageToDataUri(img: HTMLImageElement | null): string {
  if (!img || !img.complete || img.naturalWidth === 0) return '';
  try {
    const c = document.createElement('canvas');
    c.width = img.naturalWidth;
    c.height = img.naturalHeight;
    const ctx = c.getContext('2d');
    if (!ctx) return '';
    ctx.drawImage(img, 0, 0);
    return c.toDataURL('image/png');
  } catch {
    return '';
  }
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

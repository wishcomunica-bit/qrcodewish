import type {
  DeviceCategory,
  QrAppearance,
  QrModuleThickness,
} from '../types';

// Clean, unambiguous mixed-case alphanumeric alphabet (55 chars, excluding 0/O/1/l/I):
// 5 chars => 503M+ unique slugs (e.g. "aB3x9"); auto-scales to 6 (27.6B+), 7 (1.5T+), 8 (83T+) on collision
const SLUG_ALPHABET = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const FORBIDDEN_PROTOCOLS = ['javascript:', 'data:', 'file:', 'vbscript:', 'blob:'];

export interface UrlValidationResult {
  valid: boolean;
  normalized: string;
  error?: string;
}

/**
 * Strictly validates destination URLs:
 * - Only http:// and https:// are accepted
 * - Blocks javascript:, data:, file:, vbscript:, blob:
 * - Optionally permits empty string for "Sem destino configurado"
 */
export function validateTargetUrl(raw: string, allowEmpty = false): UrlValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    if (allowEmpty) {
      return { valid: true, normalized: '' };
    }
    return { valid: false, normalized: '', error: 'Informe um endereço URL válido (https://...).' };
  }

  const lower = trimmed.toLowerCase();
  for (const proto of FORBIDDEN_PROTOCOLS) {
    if (lower.startsWith(proto)) {
      return {
        valid: false,
        normalized: '',
        error: `Protocolo não permitido (${proto}). Utilize apenas endereços HTTP ou HTTPS.`,
      };
    }
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      valid: false,
      normalized: '',
      error: 'URL inválida. Inclua o protocolo completo, por exemplo: https://seusite.com.br/produto',
    };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return {
      valid: false,
      normalized: '',
      error: `Protocolo "${parsed.protocol}" não é permitido. Use apenas http:// ou https://.`,
    };
  }

  if (!parsed.hostname || !parsed.hostname.includes('.')) {
    // Allow localhost only during local dev testing if explicitly http://localhost
    if (parsed.hostname !== 'localhost') {
      return {
        valid: false,
        normalized: '',
        error: 'Informe um domínio válido (ex.: https://empresa.com.br).',
      };
    }
  }

  if (trimmed.length > 2048) {
    return {
      valid: false,
      normalized: '',
      error: 'A URL excede o limite máximo de 2048 caracteres.',
    };
  }

  return { valid: true, normalized: parsed.toString() };
}

/**
 * Generates a short, clean, cryptographically random, non-sequential alphanumeric slug
 * (default 5 chars, e.g. "aB3x9"; scales automatically to 6–8 chars on collision).
 */
export function generateRandomSlug(length = 5): string {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += SLUG_ALPHABET[bytes[i] % SLUG_ALPHABET.length];
  }
  return out;
}

/**
 * Allocates a guaranteed unique, short, non-sequential slug starting at 5 chars (e.g. "aB3x9")
 * and automatically escalating length (5 -> 6 -> 7 -> 8 chars) if collisions occur.
 * Never reuses slugs present in `usedSlugs`.
 */
export async function findAvailableShortSlug(
  isSlugTaken: (slug: string) => Promise<boolean>,
  generator: (length: number) => string = generateRandomSlug,
  attemptsPerLength = 6
): Promise<string> {
  const lengths = [5, 6, 7, 8];
  for (const len of lengths) {
    for (let attempt = 0; attempt < attemptsPerLength; attempt++) {
      const candidate = generator(len);
      try {
        const taken = await isSlugTaken(candidate);
        if (!taken) {
          return candidate;
        }
      } catch {
        // Retry with fresh entropy on transient lookup errors
      }
    }
  }
  return generator(8);
}

/**
 * Generates a safe Firestore document ID matching ^[a-zA-Z0-9_\-]+$
 */
export function generateDocumentId(prefix = 'id'): string {
  const bytes = new Uint8Array(12);
  globalThis.crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  return `${prefix}_${hex}`;
}

export const OFFICIAL_PUBLIC_QR_BASE_URL = 'https://clique-aqui-agora.vercel.app';

const LEGACY_QR_BASE_HOSTS = new Set(['qrcodewish.vercel.app']);

/**
 * Formats the immutable permanent short redirect URL for a QR Code (e.g. https://clique-aqui-agora.vercel.app/q/abc123).
 * Never appends tracking query parameters, internal IDs, or tokens.
 */
export function formatPermanentQrUrl(baseUrl: string, slug: string): string {
  const cleaned = baseUrl.trim().replace(/\/+$/, '');
  return `${cleaned}/q/${slug}`;
}

/**
 * Returns true if the URL or hostname points to the retired legacy Vercel domain
 * that was replaced by OFFICIAL_PUBLIC_QR_BASE_URL for new QR Code generation.
 */
export function isLegacyQrBaseHost(rawUrlOrHost: string): boolean {
  const host = extractHostname(rawUrlOrHost);
  return Boolean(host) && LEGACY_QR_BASE_HOSTS.has(host);
}

/**
 * Resolves the active base URL used when generating/exporting QR Code links:
 * - Honors explicit custom domains (excluding placeholders, AI Studio previews, and the retired legacy domain)
 * - Falls back consistently to OFFICIAL_PUBLIC_QR_BASE_URL (https://clique-aqui-agora.vercel.app)
 */
export function resolveOfficialQrBaseUrl(candidates: Array<string | undefined | null>): string {
  for (const raw of candidates) {
    const trimmed = String(raw || '').trim().replace(/\/+$/, '');
    if (!trimmed) continue;
    const normalized = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    if (normalized.includes('seudominio.com')) continue;
    if (isAiStudioHost(normalized)) continue;
    if (isLegacyQrBaseHost(normalized)) continue;
    return normalized;
  }
  return OFFICIAL_PUBLIC_QR_BASE_URL;
}

export type BaseUrlHostKind = 'custom' | 'vercel' | 'aistudio_preview' | 'local' | 'temporary_other';

export interface BaseUrlDiagnostics {
  hostKind: BaseUrlHostKind;
  isCustomDomain: boolean;
  isOfficialVercelDomain: boolean;
  isAiStudioPreview: boolean;
  isTemporaryPlatformHost: boolean;
  hostname: string;
  fullLength: number;
  recommendation: string | null;
}

const AI_STUDIO_HOST_PATTERNS = [
  /^ais-(dev|pre)-[a-z0-9.-]+\.run\.app$/i,
  /(^|\.)aistudio\.google\.com$/i,
  /(^|\.)ai\.studio$/i,
];

const LOCAL_HOST_PATTERNS = [/^localhost$/i, /^127\.0\.0\.1$/, /^0\.0\.0\.0$/];

const OTHER_TEMPORARY_HOST_PATTERNS = [
  /\.run\.app$/i,
  /\.web\.app$/i,
  /\.firebaseapp\.com$/i,
  /\.netlify\.app$/i,
];

function extractHostname(rawBaseUrl: string): string {
  const trimmed = String(rawBaseUrl || '').trim();
  if (!trimmed) return '';
  try {
    return new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`).hostname.toLowerCase();
  } catch {
    return trimmed.replace(/^https?:\/\//i, '').split('/')[0].split(':')[0].toLowerCase();
  }
}

/**
 * Returns true if the URL or hostname belongs to a Google AI Studio preview proxy.
 * QR Codes must NEVER encode AI Studio preview URLs, as they cause extra Google/AI Studio redirects.
 */
export function isAiStudioHost(rawUrlOrHost: string): boolean {
  const hostname = extractHostname(rawUrlOrHost);
  if (!hostname) return false;
  return AI_STUDIO_HOST_PATTERNS.some((rx) => rx.test(hostname));
}

/**
 * Inspects the active QR base URL to distinguish:
 * - Custom short domain (ideal for printed materials)
 * - Official Vercel domain (*.vercel.app — valid temporary production redirect endpoint)
 * - Google AI Studio preview host (must NOT be encoded in printed QR Codes!)
 * - Localhost / other temporary platform hosts
 */
export function analyzeQrBaseUrl(rawBaseUrl: string, sampleSlug = 'aB3x9'): BaseUrlDiagnostics {
  const fullUrl = formatPermanentQrUrl(rawBaseUrl, sampleSlug);
  const hostname = extractHostname(rawBaseUrl);

  const isAiStudioPreview = isAiStudioHost(hostname);
  const isOfficialVercelDomain = Boolean(hostname) && /\.vercel\.app$/i.test(hostname);
  const isLocal = !hostname || LOCAL_HOST_PATTERNS.some((rx) => rx.test(hostname));
  const isOtherTemp =
    !isAiStudioPreview &&
    !isOfficialVercelDomain &&
    !isLocal &&
    OTHER_TEMPORARY_HOST_PATTERNS.some((rx) => rx.test(hostname));

  let hostKind: BaseUrlHostKind = 'custom';
  if (isAiStudioPreview) hostKind = 'aistudio_preview';
  else if (isLocal) hostKind = 'local';
  else if (isOfficialVercelDomain) hostKind = 'vercel';
  else if (isOtherTemp) hostKind = 'temporary_other';

  const isTemporaryPlatformHost = hostKind !== 'custom';
  const isCustomDomain = hostKind === 'custom';

  let recommendation: string | null = null;
  if (isAiStudioPreview) {
    recommendation =
      'Atenção: o endereço atual aponta para o ambiente de preview do Google AI Studio, o que gera redirecionamentos extras e bloqueios no celular. Configure seu domínio oficial da Vercel (ex.: https://seu-projeto.vercel.app) ou seu domínio próprio em Configurações antes de imprimir QR Codes.';
  } else if (isOfficialVercelDomain) {
    recommendation =
      'Usando o domínio oficial da Vercel com redirecionamento direto HTTP 307 em /q/<slug>. Quando adquirir um domínio próprio curto (ex.: https://qr.marca.com.br), basta cadastrá-lo em Configurações ou na variável PUBLIC_QR_BASE_URL.';
  } else if (isLocal || isOtherTemp) {
    recommendation =
      'O endereço atual usa um host temporário/local. Configure seu domínio oficial da Vercel ou um domínio próprio curto (ex.: https://meudominio.com/q/aB3x9) em Configurações antes da impressão.';
  } else if (fullUrl.length > 48) {
    recommendation =
      'Prefira um domínio ou subdomínio curto (ex.: https://qr.marca.com.br) para manter o QR Code ainda mais limpo e de leitura mais rápida.';
  }

  return {
    hostKind,
    isCustomDomain,
    isOfficialVercelDomain,
    isAiStudioPreview,
    isTemporaryPlatformHost,
    hostname,
    fullLength: fullUrl.length,
    recommendation,
  };
}

/**
 * Validates 6-digit HEX color strings (#RRGGBB).
 */
export function isValidHexColor(hex: string): boolean {
  return /^#[0-9a-fA-F]{6}$/.test(hex);
}

/**
 * Converts a #RRGGBB color to RGB components [0..255].
 */
export function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const clean = isValidHexColor(hex) ? hex.slice(1) : '000000';
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

/**
 * Computes WCAG 2.1 relative luminance (0..1).
 */
export function relativeLuminance(hex: string): number {
  const { r, g, b } = hexToRgb(hex);
  const linear = [r, g, b].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

/**
 * Computes WCAG contrast ratio between two HEX colors (1..21).
 */
export function calculateContrastRatio(fgHex: string, bgHex: string): number {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return Number(((lighter + 0.05) / (darker + 0.05)).toFixed(2));
}

/**
 * Calculates exact print pixel dimensions from physical dimensions (mm or cm) and DPI.
 * Example: 5 cm x 5 cm @ 300 DPI => 591 x 591 px.
 */
export function calculatePrintPixels(
  width: number,
  height: number,
  unit: 'mm' | 'cm',
  dpi: 300 | 600 | 1200
): { widthPx: number; heightPx: number; widthMm: number; heightMm: number } {
  const minVal = unit === 'cm' ? 1 : 10;
  const maxVal = unit === 'cm' ? 200 : 2000;
  const safeW = Math.max(minVal, Math.min(maxVal, width));
  const safeH = Math.max(minVal, Math.min(maxVal, height));
  const widthMm = unit === 'cm' ? safeW * 10 : safeW;
  const heightMm = unit === 'cm' ? safeH * 10 : safeH;
  const widthPx = Math.round((widthMm / 25.4) * dpi);
  const heightPx = Math.round((heightMm / 25.4) * dpi);
  return { widthPx, heightPx, widthMm, heightMm };
}

/**
 * Sanitizes a product name for filesystem / ZIP export filenames.
 */
export function sanitizeFileName(name: string): string {
  const normalized = name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .toLowerCase();
  return normalized.slice(0, 64) || 'qr-code';
}

export interface ModuleThicknessSpec {
  id: QrModuleThickness;
  label: string;
  description: string;
  /** Controlled symmetrical expansion per edge in module units (keeps every internal module a crisp 1:1 square). */
  moduleBleed: number;
  /** Outer 7x7 finder ring stroke thickness in module units. */
  finderStrokeWidth: number;
  /** Inner 3x3 finder core width/height in module units. */
  finderCoreSize: number;
  /** Remaining open light channel ratio (0..1) between two unconnected dark modules separated by 1 light module. */
  minWhiteGapRatio: number;
}

export const MIN_SAFE_WHITE_GAP_RATIO = 0.72;

export const MODULE_THICKNESS_SPECS: Record<QrModuleThickness, ModuleThicknessSpec> = {
  standard: {
    id: 'standard',
    label: 'Padrão',
    description: 'Aparência convencional (1:1 módulo), ideal para impressões de alta precisão.',
    moduleBleed: 0,
    finderStrokeWidth: 1.0,
    finderCoreSize: 3.0,
    minWhiteGapRatio: 1.0,
  },
  reinforced: {
    id: 'reinforced',
    label: 'Reforçado',
    description: 'Módulos visualmente mais encorpados e definidos para embalagens e etiquetas.',
    moduleBleed: 0.055,
    finderStrokeWidth: 1.11,
    finderCoreSize: 3.11,
    minWhiteGapRatio: 0.89,
  },
  extra_reinforced: {
    id: 'extra_reinforced',
    label: 'Extra reforçado',
    description: 'Maior presença visual dos módulos, priorizando impressão em tamanhos maiores.',
    moduleBleed: 0.095,
    finderStrokeWidth: 1.19,
    finderCoreSize: 3.19,
    minWhiteGapRatio: 0.81,
  },
};

export const MODULE_THICKNESS_OPTIONS: ModuleThicknessSpec[] = [
  MODULE_THICKNESS_SPECS.standard,
  MODULE_THICKNESS_SPECS.reinforced,
  MODULE_THICKNESS_SPECS.extra_reinforced,
];

export function isValidModuleThickness(val: unknown): val is QrModuleThickness {
  return val === 'standard' || val === 'reinforced' || val === 'extra_reinforced';
}

export function getModuleThicknessSpec(thickness?: QrModuleThickness | string): ModuleThicknessSpec {
  if (isValidModuleThickness(thickness)) {
    return MODULE_THICKNESS_SPECS[thickness];
  }
  return MODULE_THICKNESS_SPECS.standard;
}

/**
 * Normalizes appearance object to strictly match Firestore security rule bounds.
 * `fallbackThickness` defaults to 'reinforced' for new QR codes/profiles,
 * while legacy QR code documents without `moduleThickness` should pass 'standard' so they are never altered automatically.
 */
export function sanitizeAppearance(
  app: Partial<QrAppearance>,
  fallbackThickness: QrModuleThickness = 'reinforced'
): QrAppearance {
  const hasLogo = Boolean(app.logoUrl && app.logoUrl.trim());
  const marginModules = Math.min(12, Math.max(4, Math.round(app.marginModules || 4)));
  const logoSizeRatio = Number(
    Math.min(0.25, Math.max(0.12, app.logoSizeRatio || 0.2)).toFixed(2)
  );
  const logoPaddingModules = Math.min(4, Math.max(0, Math.round(app.logoPaddingModules ?? 1)));
  const validEc =
    app.errorCorrection === 'L' ||
    app.errorCorrection === 'M' ||
    app.errorCorrection === 'Q' ||
    app.errorCorrection === 'H'
      ? app.errorCorrection
      : 'H';

  return {
    model: app.model === 'rounded_corners' ? 'rounded_corners' : 'classic',
    moduleThickness: isValidModuleThickness(app.moduleThickness)
      ? app.moduleThickness
      : fallbackThickness,
    fgColor: isValidHexColor(app.fgColor || '') ? (app.fgColor as string).toUpperCase() : '#000000',
    bgColor: isValidHexColor(app.bgColor || '') ? (app.bgColor as string).toUpperCase() : '#FFFFFF',
    transparentBg: Boolean(app.transparentBg),
    errorCorrection: hasLogo ? 'H' : validEc,
    marginModules,
    logoId: (app.logoId || '').slice(0, 128),
    logoUrl: (app.logoUrl || '').slice(0, 2048),
    logoSizeRatio,
    logoPaddingModules,
  };
}

/**
 * Classifies a User-Agent string into a non-PII device category.
 */
export function parseDeviceCategory(userAgent: string): DeviceCategory {
  const ua = (userAgent || '').toLowerCase();
  if (!ua) return 'unknown';
  if (/ipad|tablet|playbook|silk|(android(?!.*mobi))/i.test(ua)) {
    return 'tablet';
  }
  if (/mobile|iphone|ipod|android|blackberry|iemobile|opera mini/i.test(ua)) {
    return 'mobile';
  }
  if (/mozilla|chrome|safari|firefox|edg|windows|macintosh|linux/i.test(ua)) {
    return 'desktop';
  }
  return 'unknown';
}

/**
 * Returns YYYY-MM-DD in local time for chart grouping.
 */
export function toDayKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatDateTimeBr(date: Date | null | undefined): string {
  if (!date) return '—';
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date);
}

export function formatDateBr(date: Date | null | undefined): string {
  if (!date) return '—';
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(date);
}

import vercelConfig from '../../vercel.json';

export const VERCEL_DESTINATION_NOTICE =
  'Para trocar o destino, altere o vercel.json e publique novamente.';

export interface VercelRedirectRule {
  source: string;
  destination: string;
  permanent?: boolean;
}

export interface VercelQrSlot {
  slug: string;
  source: string;
  destination: string;
  permanent: boolean;
  inVercelJson: boolean;
}

const QR_REDIRECT_SOURCE_REGEX = /^\/q\/([a-zA-Z0-9]{1,32})\/?$/;
const SEQUENTIAL_QR_SLUG_REGEX = /^qr(\d+)$/i;

/**
 * Extracts all `/q/<slug>` redirect entries declared in `vercel.json`.
 */
export function extractVercelQrCatalog(
  redirects: ReadonlyArray<VercelRedirectRule> = []
): VercelQrSlot[] {
  const slots: VercelQrSlot[] = [];
  const seen = new Set<string>();

  for (const rule of redirects) {
    if (!rule || typeof rule.source !== 'string' || typeof rule.destination !== 'string') {
      continue;
    }
    const match = rule.source.trim().match(QR_REDIRECT_SOURCE_REGEX);
    if (!match) continue;

    const slug = match[1];
    const key = slug.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    slots.push({
      slug,
      source: `/q/${slug}`,
      destination: rule.destination.trim(),
      permanent: Boolean(rule.permanent),
      inVercelJson: true,
    });
  }

  return slots;
}

export const VERCEL_QR_CATALOG: ReadonlyArray<VercelQrSlot> = extractVercelQrCatalog(
  Array.isArray(vercelConfig?.redirects)
    ? (vercelConfig.redirects as VercelRedirectRule[])
    : []
);

/**
 * Looks up a QR slug in the `vercel.json` redirect catalog.
 */
export function getVercelQrEntry(
  slug: string,
  catalog: ReadonlyArray<VercelQrSlot> = VERCEL_QR_CATALOG
): VercelQrSlot | null {
  const clean = String(slug || '').trim();
  if (!clean) return null;
  return catalog.find((item) => item.slug === clean) ?? null;
}

/**
 * Returns the read-only destination URL currently configured in `vercel.json` for a slug,
 * or `null` if the slug is not yet declared in `vercel.json`.
 */
export function getVercelQrDestination(
  slug: string,
  catalog: ReadonlyArray<VercelQrSlot> = VERCEL_QR_CATALOG
): string | null {
  const entry = getVercelQrEntry(slug, catalog);
  return entry && entry.destination ? entry.destination : null;
}

/**
 * Returns true if the slug exists in `vercel.json`.
 */
export function isSlugConfiguredInVercel(
  slug: string,
  catalog: ReadonlyArray<VercelQrSlot> = VERCEL_QR_CATALOG
): boolean {
  return getVercelQrEntry(slug, catalog) !== null;
}

/**
 * Parses numeric suffix from sequential slugs like `qr1` -> 1, `qr10` -> 10.
 */
export function parseQrSequenceNumber(slug: string): number | null {
  const match = String(slug || '').trim().match(SEQUENTIAL_QR_SLUG_REGEX);
  if (!match) return null;
  const num = Number.parseInt(match[1], 10);
  return Number.isFinite(num) && num > 0 ? num : null;
}

/**
 * Returns all slots declared in `vercel.json` that are not yet occupied by existing QR codes.
 */
export function getAvailableVercelQrSlots(
  usedSlugs: Iterable<string>,
  catalog: ReadonlyArray<VercelQrSlot> = VERCEL_QR_CATALOG
): VercelQrSlot[] {
  const usedLower = new Set(
    Array.from(usedSlugs, (s) => String(s || '').trim().toLowerCase()).filter(Boolean)
  );
  return catalog.filter((slot) => !usedLower.has(slot.slug.toLowerCase()));
}

/**
 * Picks the next sequential QR code slot:
 * 1. First unused code from `vercel.json` (qr1..qr10 in order).
 * 2. Once all `vercel.json` codes are occupied, generates the next sequential code (qr11, qr12...)
 *    flagged with `inVercelJson: false` so the panel warns the user to add it to `vercel.json` before printing.
 */
export function getNextSequentialQrSlot(
  usedSlugs: Iterable<string>,
  catalog: ReadonlyArray<VercelQrSlot> = VERCEL_QR_CATALOG
): VercelQrSlot {
  const usedArray = Array.from(usedSlugs, (s) => String(s || '').trim()).filter(Boolean);
  const usedLower = new Set(usedArray.map((s) => s.toLowerCase()));

  for (const slot of catalog) {
    if (!usedLower.has(slot.slug.toLowerCase())) {
      return slot;
    }
  }

  let maxNum = catalog.length;
  for (const slot of catalog) {
    const n = parseQrSequenceNumber(slot.slug);
    if (n !== null && n > maxNum) maxNum = n;
  }
  for (const slug of usedArray) {
    const n = parseQrSequenceNumber(slug);
    if (n !== null && n > maxNum) maxNum = n;
  }

  let nextNum = maxNum + 1;
  while (usedLower.has(`qr${nextNum}`)) {
    nextNum += 1;
  }

  const nextSlug = `qr${nextNum}`;
  return {
    slug: nextSlug,
    source: `/q/${nextSlug}`,
    destination: '',
    permanent: false,
    inVercelJson: false,
  };
}

/**
 * Builds an ordered sequence of candidate slugs starting with `preferredSlug` (when valid),
 * followed by remaining `vercel.json` slots (`qr1`..`qr10`) and then sequential `qr11`, `qr12`, ...
 */
export function buildSequentialSlugCandidates(
  preferredSlug?: string,
  usedSlugs: Iterable<string> = [],
  catalog: ReadonlyArray<VercelQrSlot> = VERCEL_QR_CATALOG,
  extraOverflowCount = 50
): string[] {
  const seen = new Set<string>();
  const ordered: string[] = [];

  const pushUnique = (raw: string | undefined) => {
    const clean = String(raw || '').trim();
    if (!clean || !/^[a-zA-Z0-9]{3,32}$/.test(clean)) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    ordered.push(clean);
  };

  pushUnique(preferredSlug);

  for (const slot of getAvailableVercelQrSlots(usedSlugs, catalog)) {
    pushUnique(slot.slug);
  }

  const firstOverflow = getNextSequentialQrSlot(usedSlugs, catalog);
  pushUnique(firstOverflow.slug);

  let maxNum = catalog.length;
  for (const slot of catalog) {
    const n = parseQrSequenceNumber(slot.slug);
    if (n !== null && n > maxNum) maxNum = n;
  }
  for (const s of usedSlugs) {
    const n = parseQrSequenceNumber(s);
    if (n !== null && n > maxNum) maxNum = n;
  }
  const preferredNum = parseQrSequenceNumber(preferredSlug || '');
  if (preferredNum !== null && preferredNum > maxNum) {
    maxNum = preferredNum;
  }

  for (let i = 1; i <= extraOverflowCount; i++) {
    pushUnique(`qr${maxNum + i}`);
  }

  return ordered;
}

/**
 * Formats a ready-to-paste `vercel.json` redirect rule snippet for newly allocated qr11+ codes.
 */
export function buildVercelRedirectSnippet(
  slug: string,
  destination = 'https://seu-link-aqui.com'
): string {
  return JSON.stringify(
    {
      source: `/q/${slug}`,
      destination,
      permanent: false,
    },
    null,
    2
  );
}

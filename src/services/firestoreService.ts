import {
  collection,
  doc,
  getDoc,
  getDocFromServer,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  onSnapshot,
  writeBatch,
  serverTimestamp,
  Timestamp,
  type Unsubscribe,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import {
  AUTH_VERIFICATION_NETWORK_ERROR_MESSAGE,
  UNAUTHORIZED_EMAIL_MESSAGE,
  evaluateEmailAuthorization,
  isPermissionDeniedError,
  isValidNormalizedEmail,
  normalizeAuthEmail,
  type AuthorizationDecision,
} from '../utils/authAccess';
import {
  DEFAULT_QR_APPEARANCE,
  type ActivityLogRecord,
  type LogoAsset,
  type QrAppearance,
  type QrCodeRecord,
  type QrStatus,
  type RedirectHistoryRecord,
  type ScanEventRecord,
  type ThemeMode,
  type UserProfile,
} from '../types';
import {
  findAvailableShortSlug,
  generateDocumentId,
  getModuleThicknessSpec,
  isAiStudioHost,
  sanitizeAppearance,
  validateTargetUrl,
} from '../utils/validation';

function tsToDate(val: unknown): Date | null {
  if (val instanceof Timestamp) return val.toDate();
  if (val && typeof val === 'object' && 'toDate' in val && typeof (val as { toDate: unknown }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate();
  }
  return null;
}

/**
 * Verifies against Firebase Firestore (`authorizedUsers/{email}`) whether the authenticated
 * Google user is authorized to access the platform.
 * Always reads fresh data from the server (`getDocFromServer`) and fails closed on errors.
 */
export async function verifyUserAuthorization(user: User): Promise<AuthorizationDecision> {
  const normalized = normalizeAuthEmail(user.email);

  if (!normalized || user.emailVerified !== true || !isValidNormalizedEmail(normalized)) {
    return evaluateEmailAuthorization({
      email: user.email,
      emailVerified: user.emailVerified,
      docExists: false,
    });
  }

  try {
    const snap = await getDocFromServer(doc(db, 'authorizedUsers', normalized));
    return evaluateEmailAuthorization({
      email: normalized,
      emailVerified: user.emailVerified,
      docExists: snap.exists(),
      docActive: snap.exists() ? snap.data()?.active : undefined,
    });
  } catch (error) {
    if (isPermissionDeniedError(error)) {
      return {
        authorized: false,
        email: normalized,
        reason: 'permission_denied',
        message: UNAUTHORIZED_EMAIL_MESSAGE,
      };
    }
    return {
      authorized: false,
      email: normalized,
      reason: 'verification_error',
      message: AUTH_VERIFICATION_NETWORK_ERROR_MESSAGE,
    };
  }
}

/**
 * Watches the current user's allowlist record in real time so any admin revocation
 * (`active: false` or document deletion) immediately terminates the active session.
 */
export function subscribeUserAuthorization(
  email: string,
  emailVerified: boolean,
  onRevoked: (message: string) => void
): Unsubscribe {
  const normalized = normalizeAuthEmail(email);
  if (!isValidNormalizedEmail(normalized) || !emailVerified) {
    onRevoked(UNAUTHORIZED_EMAIL_MESSAGE);
    return () => {};
  }

  return onSnapshot(
    doc(db, 'authorizedUsers', normalized),
    (snap) => {
      const decision = evaluateEmailAuthorization({
        email: normalized,
        emailVerified,
        docExists: snap.exists(),
        docActive: snap.exists() ? snap.data()?.active : undefined,
      });
      if (!decision.authorized) {
        onRevoked(decision.message || UNAUTHORIZED_EMAIL_MESSAGE);
      }
    },
    (err) => {
      if (isPermissionDeniedError(err)) {
        onRevoked(UNAUTHORIZED_EMAIL_MESSAGE);
      }
    }
  );
}

export async function ensureUserProfile(user: User): Promise<UserProfile> {
  const path = `users/${user.uid}`;
  const ref = doc(db, 'users', user.uid);
  try {
    const snap = await getDoc(ref);
    if (snap.exists()) {
      const d = snap.data();
      return {
        uid: user.uid,
        displayName: String(d.displayName || user.displayName || 'Usuário'),
        email: String(d.email || user.email || ''),
        theme: d.theme === 'dark' ? 'dark' : 'light',
        customBaseUrl: String(d.customBaseUrl || ''),
        defaultAppearance: sanitizeAppearance(
          (d.defaultAppearance as Partial<QrAppearance>) || DEFAULT_QR_APPEARANCE,
          'reinforced'
        ),
        createdAt: tsToDate(d.createdAt),
        updatedAt: tsToDate(d.updatedAt),
      };
    }

    const initialProfile = {
      uid: user.uid,
      displayName: (user.displayName || user.email?.split('@')[0] || 'Usuário').slice(0, 120),
      email: (user.email || '').slice(0, 254),
      theme: 'light' as ThemeMode,
      customBaseUrl: '',
      defaultAppearance: sanitizeAppearance(DEFAULT_QR_APPEARANCE),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    await setDoc(ref, initialProfile);
    return {
      uid: user.uid,
      displayName: initialProfile.displayName,
      email: initialProfile.email,
      theme: initialProfile.theme,
      customBaseUrl: '',
      defaultAppearance: initialProfile.defaultAppearance,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateUserTheme(uid: string, theme: ThemeMode): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      theme,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateUserDefaultAppearance(uid: string, appearance: QrAppearance): Promise<void> {
  const path = `users/${uid}`;
  try {
    await updateDoc(doc(db, 'users', uid), {
      defaultAppearance: sanitizeAppearance(appearance),
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

export async function updateUserSettings(
  uid: string,
  payload: { displayName: string; customBaseUrl: string; theme: ThemeMode; defaultAppearance: QrAppearance }
): Promise<void> {
  const path = `users/${uid}`;
  const urlCheck = validateTargetUrl(payload.customBaseUrl, true);
  if (!urlCheck.valid) {
    throw new Error(urlCheck.error || 'Domínio personalizado inválido.');
  }
  if (urlCheck.normalized && isAiStudioHost(urlCheck.normalized)) {
    throw new Error(
      'URLs de preview do Google AI Studio não devem ser usadas como domínio dos QR Codes. Informe seu domínio próprio ou o domínio oficial da Vercel (ex.: https://seu-projeto.vercel.app).'
    );
  }
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'users', uid), {
      displayName: payload.displayName.trim().slice(0, 120) || 'Usuário',
      customBaseUrl: urlCheck.normalized.replace(/\/+$/, '').slice(0, 256),
      theme: payload.theme,
      defaultAppearance: sanitizeAppearance(payload.defaultAppearance),
      updatedAt: serverTimestamp(),
    });
    const logId = generateDocumentId('act');
    batch.set(doc(db, 'activityLogs', logId), {
      id: logId,
      ownerId: uid,
      action: 'Configurações atualizadas',
      entityType: 'settings',
      entityName: 'Preferências da conta',
      details: 'Perfil, tema ou domínio padrão atualizados.',
      createdAt: serverTimestamp(),
    });
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}

/**
 * Allocates a guaranteed unique, short (5..8 char), non-sequential alphanumeric slug that has NEVER been used before.
 * Starts at 5 chars (e.g. "aB3x9") and automatically escalates to 6, 7, or 8 chars on collision.
 */
async function allocateUniqueSlug(): Promise<string> {
  return findAvailableShortSlug(async (candidate) => {
    const snap = await getDoc(doc(db, 'usedSlugs', candidate));
    return snap.exists();
  });
}

export interface CreateQrInput {
  ownerId: string;
  name: string;
  internalCode: string;
  category: string;
  description: string;
  targetUrl: string;
  appearance: QrAppearance;
}

export async function createDynamicQrCode(input: CreateQrInput): Promise<{ id: string; slug: string }> {
  const name = input.name.trim().slice(0, 140);
  if (!name) throw new Error('O nome do produto é obrigatório.');

  const urlCheck = validateTargetUrl(input.targetUrl, true);
  if (!urlCheck.valid) {
    throw new Error(urlCheck.error || 'Link de destino inválido.');
  }

  const slug = await allocateUniqueSlug();
  const qrId = generateDocumentId('qr');
  const logId = generateDocumentId('act');
  const cleanAppearance = sanitizeAppearance(input.appearance);
  const now = serverTimestamp();

  const batch = writeBatch(db);

  // 1. Immutable slug reservation
  batch.set(doc(db, 'usedSlugs', slug), {
    slug,
    ownerId: input.ownerId,
    createdAt: now,
  });

  // 2. Public minimal direct-redirect document (no admin PII, direct HTTP 307 only)
  batch.set(doc(db, 'publicRedirects', slug), {
    slug,
    qrId,
    ownerId: input.ownerId,
    productName: name,
    targetUrl: urlCheck.normalized,
    status: 'active',
    updatedAt: now,
  });

  // 3. Dedicated scan counter doc (supports atomic +1 public increment)
  batch.set(doc(db, 'qrScanCounters', slug), {
    slug,
    qrId,
    ownerId: input.ownerId,
    totalScans: 0,
    lastScannedAt: now,
  });

  // 4. Full QR code administrative record
  batch.set(doc(db, 'qrCodes', qrId), {
    id: qrId,
    ownerId: input.ownerId,
    name,
    internalCode: input.internalCode.trim().slice(0, 64),
    category: input.category.trim().slice(0, 80),
    description: input.description.trim().slice(0, 500),
    slug,
    targetUrl: urlCheck.normalized,
    status: 'active',
    appearance: cleanAppearance,
    createdAt: now,
    updatedAt: now,
  });

  // 5. Auto-save last used appearance preference to user profile
  batch.update(doc(db, 'users', input.ownerId), {
    defaultAppearance: cleanAppearance,
    updatedAt: now,
  });

  // 6. Activity log
  batch.set(doc(db, 'activityLogs', logId), {
    id: logId,
    ownerId: input.ownerId,
    action: 'QR Code criado',
    entityType: 'qrCode',
    entityName: name,
    details: `Identificador permanente /q/${slug} gerado.`,
    createdAt: now,
  });

  try {
    await batch.commit();
    return { id: qrId, slug };
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `qrCodes/${qrId}`);
  }
}

export async function updateQrTargetUrl(
  qr: QrCodeRecord,
  newRawUrl: string
): Promise<void> {
  const urlCheck = validateTargetUrl(newRawUrl, true);
  if (!urlCheck.valid) {
    throw new Error(urlCheck.error || 'Link de destino inválido.');
  }

  const now = serverTimestamp();
  const histId = generateDocumentId('hist');
  const logId = generateDocumentId('act');
  const batch = writeBatch(db);

  batch.update(doc(db, 'qrCodes', qr.id), {
    targetUrl: urlCheck.normalized,
    updatedAt: now,
  });

  // Never expose a targetUrl in publicRedirects while QR code is disabled/archived
  batch.update(doc(db, 'publicRedirects', qr.slug), {
    targetUrl: qr.status === 'active' ? urlCheck.normalized : '',
    updatedAt: now,
  });

  batch.set(doc(db, 'redirectHistory', histId), {
    id: histId,
    ownerId: qr.ownerId,
    qrId: qr.id,
    slug: qr.slug,
    qrName: qr.name.slice(0, 140),
    previousUrl: qr.targetUrl,
    newUrl: urlCheck.normalized,
    changedAt: now,
  });

  batch.set(doc(db, 'activityLogs', logId), {
    id: logId,
    ownerId: qr.ownerId,
    action: 'Destino alterado',
    entityType: 'qrCode',
    entityName: qr.name,
    details: urlCheck.normalized
      ? `Novo destino: ${urlCheck.normalized.slice(0, 200)}`
      : 'Destino removido (sem destino configurado).',
    createdAt: now,
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `qrCodes/${qr.id}`);
  }
}

export async function updateQrMetadata(
  qr: QrCodeRecord,
  fields: { name: string; internalCode: string; category: string; description: string; targetUrl?: string }
): Promise<void> {
  const name = fields.name.trim().slice(0, 140);
  if (!name) throw new Error('O nome do produto é obrigatório.');

  const hasUrlChange = fields.targetUrl !== undefined && fields.targetUrl.trim() !== qr.targetUrl;
  let normalizedUrl = qr.targetUrl;
  if (fields.targetUrl !== undefined) {
    const check = validateTargetUrl(fields.targetUrl, true);
    if (!check.valid) throw new Error(check.error || 'URL de destino inválida.');
    normalizedUrl = check.normalized;
  }

  const now = serverTimestamp();
  const logId = generateDocumentId('act');
  const batch = writeBatch(db);

  if (hasUrlChange) {
    batch.update(doc(db, 'qrCodes', qr.id), {
      name,
      internalCode: fields.internalCode.trim().slice(0, 64),
      category: fields.category.trim().slice(0, 80),
      description: fields.description.trim().slice(0, 500),
      targetUrl: normalizedUrl,
      updatedAt: now,
    });
    batch.update(doc(db, 'publicRedirects', qr.slug), {
      productName: name,
      targetUrl: qr.status === 'active' ? normalizedUrl : '',
      updatedAt: now,
    });
    const histId = generateDocumentId('hist');
    batch.set(doc(db, 'redirectHistory', histId), {
      id: histId,
      ownerId: qr.ownerId,
      qrId: qr.id,
      slug: qr.slug,
      qrName: name,
      previousUrl: qr.targetUrl,
      newUrl: normalizedUrl,
      changedAt: now,
    });
  } else {
    batch.update(doc(db, 'qrCodes', qr.id), {
      name,
      internalCode: fields.internalCode.trim().slice(0, 64),
      category: fields.category.trim().slice(0, 80),
      description: fields.description.trim().slice(0, 500),
      updatedAt: now,
    });
    batch.update(doc(db, 'publicRedirects', qr.slug), {
      productName: name,
      updatedAt: now,
    });
  }

  batch.set(doc(db, 'activityLogs', logId), {
    id: logId,
    ownerId: qr.ownerId,
    action: 'QR Code editado',
    entityType: 'qrCode',
    entityName: name,
    details: 'Informações do produto atualizadas.',
    createdAt: now,
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `qrCodes/${qr.id}`);
  }
}

export async function updateQrAppearance(
  qr: QrCodeRecord,
  appearance: QrAppearance,
  saveAsDefault = true
): Promise<void> {
  const clean = sanitizeAppearance(appearance);
  const now = serverTimestamp();
  const logId = generateDocumentId('act');
  const batch = writeBatch(db);

  batch.update(doc(db, 'qrCodes', qr.id), {
    appearance: clean,
    updatedAt: now,
  });

  if (saveAsDefault) {
    batch.update(doc(db, 'users', qr.ownerId), {
      defaultAppearance: clean,
      updatedAt: now,
    });
  }

  const thicknessLabel = getModuleThicknessSpec(clean.moduleThickness).label;
  batch.set(doc(db, 'activityLogs', logId), {
    id: logId,
    ownerId: qr.ownerId,
    action: 'Aparência personalizada',
    entityType: 'qrCode',
    entityName: qr.name,
    details: `Modelo ${clean.model === 'rounded_corners' ? 'Cantos arredondados' : 'Clássico'} · Espessura ${thicknessLabel} salva.`,
    createdAt: now,
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `qrCodes/${qr.id}`);
  }
}

export async function setQrStatus(qr: QrCodeRecord, status: QrStatus): Promise<void> {
  const now = serverTimestamp();
  const logId = generateDocumentId('act');
  const batch = writeBatch(db);

  batch.update(doc(db, 'qrCodes', qr.id), {
    status,
    updatedAt: now,
  });

  // When disabled/archived, clear public targetUrl so previous destination is never exposed;
  // when reactivated, atomically restore qr.targetUrl so direct HTTP 307 resumes immediately.
  batch.update(doc(db, 'publicRedirects', qr.slug), {
    status,
    targetUrl: status === 'active' ? qr.targetUrl : '',
    updatedAt: now,
  });

  const actionLabel =
    status === 'active'
      ? 'QR Code ativado'
      : status === 'disabled'
        ? 'QR Code desativado'
        : 'QR Code arquivado';

  batch.set(doc(db, 'activityLogs', logId), {
    id: logId,
    ownerId: qr.ownerId,
    action: actionLabel,
    entityType: 'qrCode',
    entityName: qr.name,
    details:
      status === 'archived'
        ? `Registro arquivado logicamente. O slug /q/${qr.slug} retorna HTTP 404 e permanece reservado.`
        : `Status alterado para ${status === 'active' ? 'Ativo (HTTP 307 direto)' : 'Desativado (HTTP 404)'}.`,
    createdAt: now,
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `qrCodes/${qr.id}`);
  }
}

export async function createLogoRecord(input: {
  ownerId: string;
  name: string;
  secureUrl: string;
  publicId: string;
  format: 'png' | 'svg' | 'jpg' | 'jpeg';
  width: number;
  height: number;
  bytes: number;
  hasAlpha: boolean;
}): Promise<string> {
  const logoId = generateDocumentId('logo');
  const logId = generateDocumentId('act');
  const now = serverTimestamp();
  const batch = writeBatch(db);

  batch.set(doc(db, 'logos', logoId), {
    id: logoId,
    ownerId: input.ownerId,
    name: input.name.trim().slice(0, 120) || 'Logotipo',
    secureUrl: input.secureUrl.slice(0, 2048),
    publicId: input.publicId.slice(0, 256),
    format: input.format,
    width: Math.max(1, Math.round(input.width)),
    height: Math.max(1, Math.round(input.height)),
    bytes: Math.max(1, Math.round(input.bytes)),
    hasAlpha: Boolean(input.hasAlpha),
    createdAt: now,
    updatedAt: now,
  });

  batch.set(doc(db, 'activityLogs', logId), {
    id: logId,
    ownerId: input.ownerId,
    action: 'Logotipo adicionado',
    entityType: 'logo',
    entityName: input.name.trim().slice(0, 120),
    details: `${input.format.toUpperCase()} · ${input.width}×${input.height}px salvo no Cloudinary.`,
    createdAt: now,
  });

  try {
    await batch.commit();
    return logoId;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `logos/${logoId}`);
  }
}

export async function renameLogoRecord(logo: LogoAsset, newName: string): Promise<void> {
  const trimmed = newName.trim().slice(0, 120);
  if (!trimmed) throw new Error('Informe um nome válido para o logotipo.');
  const now = serverTimestamp();
  const logId = generateDocumentId('act');
  const batch = writeBatch(db);

  batch.update(doc(db, 'logos', logo.id), {
    name: trimmed,
    updatedAt: now,
  });

  batch.set(doc(db, 'activityLogs', logId), {
    id: logId,
    ownerId: logo.ownerId,
    action: 'Logotipo renomeado',
    entityType: 'logo',
    entityName: trimmed,
    details: `Nome anterior: ${logo.name}`,
    createdAt: now,
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `logos/${logo.id}`);
  }
}

export async function deleteLogoRecord(logo: LogoAsset): Promise<void> {
  const logId = generateDocumentId('act');
  try {
    await deleteDoc(doc(db, 'logos', logo.id));
    await setDoc(doc(db, 'activityLogs', logId), {
      id: logId,
      ownerId: logo.ownerId,
      action: 'Logotipo excluído',
      entityType: 'logo',
      entityName: logo.name,
      details: `Asset ${logo.publicId} removido da biblioteca.`,
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `logos/${logo.id}`);
  }
}

export async function logBackupAction(ownerId: string, action: string, details: string): Promise<void> {
  const logId = generateDocumentId('act');
  try {
    await setDoc(doc(db, 'activityLogs', logId), {
      id: logId,
      ownerId,
      action: action.slice(0, 80),
      entityType: 'backup',
      entityName: 'Backup JSON',
      details: details.slice(0, 300),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `activityLogs/${logId}`);
  }
}

// === Real-time Owner Subscriptions ===

export function subscribeUserProfile(
  uid: string,
  onData: (profile: Partial<UserProfile>) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const path = `users/${uid}`;
  return onSnapshot(
    doc(db, 'users', uid),
    (snap) => {
      if (!snap.exists()) return;
      const d = snap.data();
      onData({
        displayName: String(d.displayName || 'Usuário'),
        email: String(d.email || ''),
        theme: d.theme === 'dark' ? 'dark' : 'light',
        customBaseUrl: String(d.customBaseUrl || ''),
        defaultAppearance: sanitizeAppearance(
          (d.defaultAppearance as Partial<QrAppearance>) || DEFAULT_QR_APPEARANCE,
          'reinforced'
        ),
        updatedAt: tsToDate(d.updatedAt),
      });
    },
    (err) => {
      if (onError) onError(err);
      else handleFirestoreError(err, OperationType.GET, path);
    }
  );
}

export function subscribeOwnerQrCodes(
  uid: string,
  onData: (items: QrCodeRecord[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(collection(db, 'qrCodes'), where('ownerId', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const items: QrCodeRecord[] = snap.docs
        .map((docSnap) => {
          const d = docSnap.data();
          return {
            id: docSnap.id,
            ownerId: String(d.ownerId || ''),
            name: String(d.name || ''),
            internalCode: String(d.internalCode || ''),
            category: String(d.category || ''),
            description: String(d.description || ''),
            slug: String(d.slug || ''),
            targetUrl: String(d.targetUrl || ''),
            status: (d.status as QrStatus) || 'active',
            // Legacy QR codes created before moduleThickness default to 'standard' so existing codes are never altered automatically
            appearance: sanitizeAppearance(
              (d.appearance as Partial<QrAppearance>) || DEFAULT_QR_APPEARANCE,
              'standard'
            ),
            scanCount: 0,
            lastScannedAt: null,
            createdAt: tsToDate(d.createdAt),
            updatedAt: tsToDate(d.updatedAt),
          };
        })
        .sort((a, b) => (b.createdAt?.getTime() || 0) - (a.createdAt?.getTime() || 0));
      onData(items);
    },
    (err) => {
      if (onError) onError(err);
      else handleFirestoreError(err, OperationType.LIST, 'qrCodes');
    }
  );
}

export function subscribeOwnerScanCounters(
  uid: string,
  onData: (map: Record<string, { totalScans: number; lastScannedAt: Date | null }>) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(collection(db, 'qrScanCounters'), where('ownerId', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const map: Record<string, { totalScans: number; lastScannedAt: Date | null }> = {};
      for (const docSnap of snap.docs) {
        const d = docSnap.data();
        map[String(d.slug || docSnap.id)] = {
          totalScans: Number(d.totalScans || 0),
          lastScannedAt: tsToDate(d.lastScannedAt),
        };
      }
      onData(map);
    },
    (err) => {
      if (onError) onError(err);
      else handleFirestoreError(err, OperationType.LIST, 'qrScanCounters');
    }
  );
}

export function subscribeOwnerLogos(
  uid: string,
  onData: (items: LogoAsset[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(collection(db, 'logos'), where('ownerId', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const items: LogoAsset[] = snap.docs
        .map((docSnap) => {
          const d = docSnap.data();
          return {
            id: docSnap.id,
            ownerId: String(d.ownerId || ''),
            name: String(d.name || ''),
            secureUrl: String(d.secureUrl || ''),
            publicId: String(d.publicId || ''),
            format: (d.format as LogoAsset['format']) || 'png',
            width: Number(d.width || 0),
            height: Number(d.height || 0),
            bytes: Number(d.bytes || 0),
            hasAlpha: Boolean(d.hasAlpha),
            createdAt: tsToDate(d.createdAt),
            updatedAt: tsToDate(d.updatedAt),
          };
        })
        .sort((a, b) => (b.createdAt?.getTime() || 0) - (a.createdAt?.getTime() || 0));
      onData(items);
    },
    (err) => {
      if (onError) onError(err);
      else handleFirestoreError(err, OperationType.LIST, 'logos');
    }
  );
}

export function subscribeOwnerRedirectHistory(
  uid: string,
  onData: (items: RedirectHistoryRecord[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(collection(db, 'redirectHistory'), where('ownerId', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const items: RedirectHistoryRecord[] = snap.docs
        .map((docSnap) => {
          const d = docSnap.data();
          return {
            id: docSnap.id,
            ownerId: String(d.ownerId || ''),
            qrId: String(d.qrId || ''),
            slug: String(d.slug || ''),
            qrName: String(d.qrName || ''),
            previousUrl: String(d.previousUrl || ''),
            newUrl: String(d.newUrl || ''),
            changedAt: tsToDate(d.changedAt),
          };
        })
        .sort((a, b) => (b.changedAt?.getTime() || 0) - (a.changedAt?.getTime() || 0));
      onData(items);
    },
    (err) => {
      if (onError) onError(err);
      else handleFirestoreError(err, OperationType.LIST, 'redirectHistory');
    }
  );
}

export function subscribeOwnerScanEvents(
  uid: string,
  onData: (items: ScanEventRecord[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(collection(db, 'scanEvents'), where('ownerId', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const items: ScanEventRecord[] = snap.docs
        .map((docSnap) => {
          const d = docSnap.data();
          return {
            id: docSnap.id,
            ownerId: String(d.ownerId || ''),
            qrId: String(d.qrId || ''),
            slug: String(d.slug || ''),
            deviceCategory: (d.deviceCategory as ScanEventRecord['deviceCategory']) || 'unknown',
            country: String(d.country || 'Não identificado'),
            region: String(d.region || 'Não identificado'),
            dayKey: String(d.dayKey || ''),
            scannedAt: tsToDate(d.scannedAt),
          };
        })
        .sort((a, b) => (b.scannedAt?.getTime() || 0) - (a.scannedAt?.getTime() || 0));
      onData(items);
    },
    (err) => {
      if (onError) onError(err);
      else handleFirestoreError(err, OperationType.LIST, 'scanEvents');
    }
  );
}

export function subscribeOwnerActivityLogs(
  uid: string,
  onData: (items: ActivityLogRecord[]) => void,
  onError?: (err: unknown) => void
): Unsubscribe {
  const q = query(collection(db, 'activityLogs'), where('ownerId', '==', uid));
  return onSnapshot(
    q,
    (snap) => {
      const items: ActivityLogRecord[] = snap.docs
        .map((docSnap) => {
          const d = docSnap.data();
          return {
            id: docSnap.id,
            ownerId: String(d.ownerId || ''),
            action: String(d.action || ''),
            entityType: (d.entityType as ActivityLogRecord['entityType']) || 'qrCode',
            entityName: String(d.entityName || ''),
            details: String(d.details || ''),
            createdAt: tsToDate(d.createdAt),
          };
        })
        .sort((a, b) => (b.createdAt?.getTime() || 0) - (a.createdAt?.getTime() || 0));
      onData(items);
    },
    (err) => {
      if (onError) onError(err);
      else handleFirestoreError(err, OperationType.LIST, 'activityLogs');
    }
  );
}

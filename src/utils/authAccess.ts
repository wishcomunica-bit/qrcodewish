export const UNAUTHORIZED_EMAIL_MESSAGE =
  'Este endereço de e-mail não possui autorização para acessar a plataforma. Entre em contato com o administrador.';

export const AUTH_VERIFICATION_NETWORK_ERROR_MESSAGE =
  'Não foi possível verificar a autorização da sua conta no Firebase neste momento. Verifique sua conexão e tente novamente.';

export const BOOTSTRAP_ADMIN_EMAIL = 'jacksonkennedyedit@gmail.com';

const EMAIL_DOC_ID_REGEX = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/;

export type AuthorizationReason =
  | 'allowlist_active'
  | 'bootstrap_admin'
  | 'missing_email'
  | 'unverified_email'
  | 'invalid_email'
  | 'not_in_allowlist'
  | 'inactive_allowlist'
  | 'permission_denied'
  | 'verification_error';

export interface AuthorizationDecision {
  authorized: boolean;
  email: string;
  reason: AuthorizationReason;
  message: string | null;
}

export function normalizeAuthEmail(rawEmail: string | null | undefined): string {
  return String(rawEmail || '').trim().toLowerCase();
}

export function isValidNormalizedEmail(email: string): boolean {
  return email.length >= 3 && email.length <= 254 && EMAIL_DOC_ID_REGEX.test(email);
}

/**
 * Pure authorization evaluator mirroring `firestore.rules` `isAuthorizedUser()`.
 * Always fail-closed: only verified emails explicitly active in `authorizedUsers/{email}`
 * (or the bootstrap admin when no explicit document exists yet) are granted access.
 */
export function evaluateEmailAuthorization(params: {
  email?: string | null;
  emailVerified?: boolean;
  docExists: boolean;
  docActive?: unknown;
  bootstrapAdminEmail?: string;
}): AuthorizationDecision {
  const normalized = normalizeAuthEmail(params.email);
  const bootstrapEmail = normalizeAuthEmail(params.bootstrapAdminEmail ?? BOOTSTRAP_ADMIN_EMAIL);

  if (!normalized) {
    return {
      authorized: false,
      email: '',
      reason: 'missing_email',
      message: UNAUTHORIZED_EMAIL_MESSAGE,
    };
  }

  if (params.emailVerified !== true) {
    return {
      authorized: false,
      email: normalized,
      reason: 'unverified_email',
      message: UNAUTHORIZED_EMAIL_MESSAGE,
    };
  }

  if (!isValidNormalizedEmail(normalized)) {
    return {
      authorized: false,
      email: normalized,
      reason: 'invalid_email',
      message: UNAUTHORIZED_EMAIL_MESSAGE,
    };
  }

  if (params.docExists) {
    if (params.docActive === true) {
      return {
        authorized: true,
        email: normalized,
        reason: 'allowlist_active',
        message: null,
      };
    }
    return {
      authorized: false,
      email: normalized,
      reason: 'inactive_allowlist',
      message: UNAUTHORIZED_EMAIL_MESSAGE,
    };
  }

  if (bootstrapEmail && normalized === bootstrapEmail) {
    return {
      authorized: true,
      email: normalized,
      reason: 'bootstrap_admin',
      message: null,
    };
  }

  return {
    authorized: false,
    email: normalized,
    reason: 'not_in_allowlist',
    message: UNAUTHORIZED_EMAIL_MESSAGE,
  };
}

export function isPermissionDeniedError(err: unknown): boolean {
  if (err && typeof err === 'object' && 'code' in err) {
    const code = String((err as { code?: unknown }).code || '').toLowerCase();
    if (code.includes('permission-denied')) return true;
  }
  const msg = err instanceof Error ? err.message : String(err || '');
  const lower = msg.toLowerCase();
  return (
    lower.includes('permission-denied') ||
    lower.includes('missing or insufficient permissions')
  );
}

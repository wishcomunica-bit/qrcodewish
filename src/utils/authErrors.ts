export type AuthMethod = 'redirect' | 'popup';

export interface AuthErrorContext {
  hostname?: string;
  inIframe?: boolean;
  projectId?: string;
  authDomain?: string;
  method?: AuthMethod;
}

export interface AuthErrorResolution {
  code: string;
  message: string;
  canTryPopupFallback: boolean;
  canTryRedirectFallback: boolean;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const AUTH_REDIRECT_PENDING_KEY = 'qr_code_dinamico_auth_redirect_ts';
export const AUTH_REDIRECT_TTL_MS = 5 * 60 * 1000;

/**
 * Trims whitespace and strips accidental wrapping single/double quotes
 * (e.g. when environment variables are pasted with quotes into hosting panels).
 */
export function cleanEnvValue(raw: string | undefined | null): string {
  const trimmed = String(raw || '').trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

/**
 * Normalizes a Firebase authDomain value by removing quotes, protocols, and trailing paths.
 */
export function cleanAuthDomain(raw: string | undefined | null): string {
  const cleaned = cleanEnvValue(raw);
  if (!cleaned) return '';
  return cleaned.replace(/^https?:\/\//i, '').replace(/\/.*$/, '').trim();
}

/**
 * Extracts a normalized Firebase Auth error code from an unknown thrown value.
 */
export function extractFirebaseAuthErrorCode(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err && typeof (err as { code?: unknown }).code === 'string') {
    return String((err as { code: string }).code).trim().toLowerCase();
  }
  const msg = err instanceof Error ? err.message : String(err || '');
  const match = msg.match(/\((auth\/[a-z0-9-]+)\)/i) || msg.match(/(auth\/[a-z0-9-]+)/i);
  return match ? match[1].toLowerCase() : 'auth/unknown';
}

/**
 * Detects whether the current page is embedded inside an iframe (such as AI Studio preview).
 * Google blocks OAuth pages from rendering inside cross-origin iframes (X-Frame-Options),
 * so redirect login is used in top-level browsers (desktop & mobile) while popup is kept for iframes.
 */
export function isEmbeddedInIframe(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

/**
 * Selects the primary Google sign-in method:
 * Always uses direct pop-up (`signInWithPopup`) over the current page without redirecting.
 */
export function choosePrimaryAuthMethod(_inIframe = isEmbeddedInIframe()): AuthMethod {
  return 'popup';
}

function getSafeSessionStorage(storage?: StorageLike | null): StorageLike | null {
  if (storage !== undefined) return storage;
  if (typeof window === 'undefined') return null;
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

export function markAuthRedirectPending(storage?: StorageLike | null, now = Date.now()): void {
  const store = getSafeSessionStorage(storage);
  if (!store) return;
  try {
    store.setItem(AUTH_REDIRECT_PENDING_KEY, String(now));
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}

export function hasRecentAuthRedirectPending(storage?: StorageLike | null, now = Date.now()): boolean {
  const store = getSafeSessionStorage(storage);
  if (!store) return false;
  try {
    const raw = store.getItem(AUTH_REDIRECT_PENDING_KEY);
    if (!raw) return false;
    const ts = Number(raw);
    if (!Number.isFinite(ts)) return false;
    return now >= ts && now - ts <= AUTH_REDIRECT_TTL_MS;
  } catch {
    return false;
  }
}

export function clearAuthRedirectPending(storage?: StorageLike | null): void {
  const store = getSafeSessionStorage(storage);
  if (!store) return;
  try {
    store.removeItem(AUTH_REDIRECT_PENDING_KEY);
  } catch {
    // Ignore storage access errors
  }
}

/**
 * Builds an explicit diagnostic message when Google redirect returns to the app
 * without preserving the session (common when browsers block third-party storage/cookies
 * between the app domain and *.firebaseapp.com).
 */
export function buildEmptyRedirectReturnMessage(): string {
  return 'O retorno do login com Google não manteve a sessão no navegador. Habilite cookies para este site e tente novamente.';
}

/**
 * Translates Firebase Authentication error codes into clear Portuguese messages
 * without exposing internal project IDs, domains, or backend topology.
 */
export function resolveFirebaseAuthError(
  err: unknown,
  context: AuthErrorContext = {}
): AuthErrorResolution {
  const inIframe = context.inIframe !== undefined ? context.inIframe : isEmbeddedInIframe();
  const code = extractFirebaseAuthErrorCode(err);
  const rawMessage = err instanceof Error ? err.message : String(err || '');

  if (code.includes('requests-from-referer') || /requests-from-referer/i.test(rawMessage)) {
    return {
      code,
      message: 'Este domínio não está liberado para autenticação no momento. Contate o administrador.',
      canTryPopupFallback: false,
      canTryRedirectFallback: false,
    };
  }

  switch (code) {
    case 'auth/popup-closed-by-user':
      return {
        code,
        message: 'Login cancelado: a janela do Google foi fechada antes da conclusão. Tente novamente.',
        canTryPopupFallback: false,
        canTryRedirectFallback: !inIframe,
      };

    case 'auth/cancelled-popup-request':
      return {
        code,
        message: 'Já existe uma autenticação em andamento. Aguarde a conclusão ou feche a outra janela antes de tentar novamente.',
        canTryPopupFallback: false,
        canTryRedirectFallback: !inIframe,
      };

    case 'auth/popup-blocked':
      return {
        code,
        message: 'O navegador bloqueou a janela pop-up do Google. Permita pop-ups para este site e tente novamente.',
        canTryPopupFallback: false,
        canTryRedirectFallback: false,
      };

    case 'auth/operation-not-supported-in-this-environment':
      return {
        code,
        message: inIframe
          ? 'Este ambiente restringiu o método de login solicitado. Tente novamente ou abra o painel em uma nova aba.'
          : 'Este navegador não suportou o método de autenticação atual. Verifique se cookies e pop-ups estão habilitados.',
        canTryPopupFallback: context.method === 'redirect',
        canTryRedirectFallback: !inIframe && context.method === 'popup',
      };

    case 'auth/unauthorized-domain':
      return {
        code,
        message: 'Este domínio ainda não está autorizado para autenticação. Contate o administrador.',
        canTryPopupFallback: false,
        canTryRedirectFallback: false,
      };

    case 'auth/operation-not-allowed':
      return {
        code,
        message: 'O login com Google não está habilitado no momento. Contate o administrador.',
        canTryPopupFallback: false,
        canTryRedirectFallback: false,
      };

    case 'auth/invalid-api-key':
    case 'auth/api-key-not-valid':
    case 'auth/configuration-not-found':
      return {
        code,
        message: 'Serviço de autenticação indisponível no momento. Contate o administrador.',
        canTryPopupFallback: false,
        canTryRedirectFallback: false,
      };

    case 'auth/network-request-failed':
      return {
        code,
        message: 'Falha de rede ao comunicar com o serviço de autenticação. Verifique sua conexão e tente novamente.',
        canTryPopupFallback: context.method === 'redirect',
        canTryRedirectFallback: !inIframe && context.method === 'popup',
      };

    case 'auth/web-storage-unsupported':
    case 'auth/missing-initial-state':
      return {
        code,
        message: 'O navegador bloqueou o armazenamento ou cookies necessários para concluir o login. Habilite cookies para este site e tente novamente.',
        canTryPopupFallback: true,
        canTryRedirectFallback: false,
      };

    case 'auth/internal-error':
      return {
        code,
        message: 'Erro interno ao concluir o login com Google. Verifique se cookies e pop-ups estão habilitados e tente novamente.',
        canTryPopupFallback: !inIframe && context.method !== 'popup',
        canTryRedirectFallback: !inIframe && context.method === 'popup',
      };

    case 'auth/user-disabled':
      return {
        code,
        message: 'Esta conta foi desativada. Contate o administrador.',
        canTryPopupFallback: false,
        canTryRedirectFallback: false,
      };

    case 'auth/account-exists-with-different-credential':
      return {
        code,
        message: 'Já existe uma conta cadastrada com este e-mail usando outro método de autenticação.',
        canTryPopupFallback: false,
        canTryRedirectFallback: false,
      };

    default:
      return {
        code,
        message: 'Não foi possível concluir o login com Google. Tente novamente em instantes.',
        canTryPopupFallback: !inIframe && context.method === 'redirect',
        canTryRedirectFallback: !inIframe && context.method === 'popup',
      };
  }
}

/**
 * Translates post-authentication profile loading errors into clean, user-friendly Portuguese messages
 * without exposing internal database paths or raw stack details.
 */
export function resolveProfileLoadError(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err || '');
  let innerError = raw;
  try {
    const parsed = JSON.parse(raw) as { error?: string };
    if (parsed && typeof parsed.error === 'string') {
      innerError = parsed.error;
    }
  } catch {
    // Raw message is not JSON-wrapped
  }

  const lower = innerError.toLowerCase();
  if (lower.includes('permission-denied') || lower.includes('missing or insufficient permissions')) {
    return 'Acesso negado ao carregar os dados da conta. Verifique se seu e-mail está autorizado pelo administrador.';
  }
  if (lower.includes('offline') || lower.includes('unavailable')) {
    return 'Não foi possível conectar ao servidor no momento. Verifique sua conexão e tente novamente.';
  }
  return 'Não foi possível carregar os dados da sua conta no momento. Tente novamente em instantes.';
}

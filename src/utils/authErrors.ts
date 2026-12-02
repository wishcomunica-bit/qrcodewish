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
 * - Top-level browsers (desktop & mobile, e.g. qrcodewish.vercel.app): 'redirect' (avoids popup blockers)
 * - Embedded iframe preview: 'popup' (required because Google denies OAuth inside iframes)
 */
export function choosePrimaryAuthMethod(inIframe = isEmbeddedInIframe()): AuthMethod {
  return inIframe ? 'popup' : 'redirect';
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
export function buildEmptyRedirectReturnMessage(hostname?: string, authDomain?: string): string {
  const hostPart = hostname ? ` (${hostname})` : '';
  const authPart = authDomain ? ` e "${authDomain}"` : '';
  return `O retorno do login com Google não manteve a sessão no navegador${hostPart}. Isso costuma ocorrer quando cookies de terceiros estão bloqueados entre este domínio${authPart}. Tente usar a opção "Entrar com janela popup" abaixo ou habilite cookies para este site.`;
}

function formatDiagnosticSuffix(code: string, ctx: AuthErrorContext): string {
  const parts: string[] = [code];
  if (ctx.projectId) parts.push(`projeto: ${ctx.projectId}`);
  if (ctx.hostname) parts.push(`domínio: ${ctx.hostname}`);
  return `[${parts.join(' | ')}]`;
}

/**
 * Translates Firebase Authentication error codes into specific, transparent Portuguese messages
 * without hiding the real underlying error code or configuration context.
 */
export function resolveFirebaseAuthError(
  err: unknown,
  context: AuthErrorContext = {}
): AuthErrorResolution {
  const hostname =
    context.hostname !== undefined
      ? context.hostname
      : typeof window !== 'undefined'
        ? window.location.hostname
        : '';
  const inIframe = context.inIframe !== undefined ? context.inIframe : isEmbeddedInIframe();
  const projectId = context.projectId || '';
  const authDomain = context.authDomain || '';
  const code = extractFirebaseAuthErrorCode(err);
  const rawMessage = err instanceof Error ? err.message : String(err || '');
  const suffix = formatDiagnosticSuffix(code, { hostname, projectId, authDomain, inIframe });

  if (code.includes('requests-from-referer') || /requests-from-referer/i.test(rawMessage)) {
    return {
      code,
      message: `A chave de API do Firebase está bloqueada por restrição de domínio (HTTP referer) no Google Cloud Console. Libere "${hostname || 'este domínio'}" nas credenciais da chave de API. ${suffix}`,
      canTryPopupFallback: false,
      canTryRedirectFallback: false,
    };
  }

  switch (code) {
    case 'auth/popup-closed-by-user':
      return {
        code,
        message: `Login cancelado: a janela do Google foi fechada antes da conclusão. Tente novamente. ${suffix}`,
        canTryPopupFallback: false,
        canTryRedirectFallback: !inIframe,
      };

    case 'auth/cancelled-popup-request':
      return {
        code,
        message: `Já existe uma autenticação em andamento. Aguarde a conclusão ou feche a outra janela antes de tentar novamente. ${suffix}`,
        canTryPopupFallback: false,
        canTryRedirectFallback: !inIframe,
      };

    case 'auth/popup-blocked':
      return {
        code,
        message: inIframe
          ? `O navegador bloqueou a janela popup do Google. Permita popups para este endereço e tente novamente. ${suffix}`
          : `O navegador bloqueou a janela popup do Google. Use o botão principal "Entrar com Google" (redirecionamento) ou libere popups neste site. ${suffix}`,
        canTryPopupFallback: false,
        canTryRedirectFallback: !inIframe,
      };

    case 'auth/operation-not-supported-in-this-environment':
      return {
        code,
        message: inIframe
          ? `Este ambiente embarcado restringiu o método de login solicitado. Tente novamente ou abra o painel em uma nova aba. ${suffix}`
          : `Este navegador não suportou o método atual de autenticação (verifique HTTPS e armazenamento local/cookies). ${suffix}`,
        canTryPopupFallback: context.method === 'redirect',
        canTryRedirectFallback: !inIframe && context.method === 'popup',
      };

    case 'auth/unauthorized-domain':
      return {
        code,
        message: hostname
          ? `Domínio "${hostname}" não autorizado no Firebase Auth${projectId ? ` (projeto ativo: "${projectId}"${authDomain ? `, authDomain: "${authDomain}"` : ''})` : ''}. Confirme que "${hostname}" está em Firebase Console → Authentication → Settings → Authorized domains nesse mesmo projeto. ${suffix}`
          : `Este domínio não está autorizado no Firebase Auth (Authentication → Settings → Authorized domains). ${suffix}`,
        canTryPopupFallback: false,
        canTryRedirectFallback: false,
      };

    case 'auth/operation-not-allowed':
      return {
        code,
        message: `O provedor Google não está ativado no Firebase Authentication${projectId ? ` (projeto "${projectId}")` : ''}. Ative em Firebase Console → Authentication → Sign-in method → Google e salve com um e-mail de suporte. ${suffix}`,
        canTryPopupFallback: false,
        canTryRedirectFallback: false,
      };

    case 'auth/invalid-api-key':
    case 'auth/api-key-not-valid':
    case 'auth/configuration-not-found':
      return {
        code,
        message: `Configuração inválida do Firebase Authentication${projectId ? ` para o projeto "${projectId}"` : ''}. Verifique a API Key e confirme se o Authentication está inicializado no console. ${suffix}`,
        canTryPopupFallback: false,
        canTryRedirectFallback: false,
      };

    case 'auth/network-request-failed':
      return {
        code,
        message: `Falha de rede ao comunicar com o Google/Firebase. Verifique sua conexão ou desative bloqueadores de conteúdo/extensões para este site. ${suffix}`,
        canTryPopupFallback: context.method === 'redirect',
        canTryRedirectFallback: !inIframe && context.method === 'popup',
      };

    case 'auth/web-storage-unsupported':
    case 'auth/missing-initial-state':
      return {
        code,
        message: `O navegador bloqueou o armazenamento local ou cookies necessários para concluir o redirecionamento do Google. Habilite cookies para este site ou tente entrar por janela popup. ${suffix}`,
        canTryPopupFallback: true,
        canTryRedirectFallback: false,
      };

    case 'auth/internal-error':
      return {
        code,
        message: inIframe
          ? `Erro interno de autenticação no navegador (${code}). Permita cookies de terceiros/popups ou abra o aplicativo diretamente em uma nova aba. ${suffix}`
          : `Erro interno do Firebase Auth ao concluir o login. Verifique cookies de terceiros, o authDomain ("${authDomain || 'não informado'}") e tente a alternativa abaixo. ${suffix}`,
        canTryPopupFallback: !inIframe && context.method !== 'popup',
        canTryRedirectFallback: !inIframe && context.method === 'popup',
      };

    case 'auth/user-disabled':
      return {
        code,
        message: `Esta conta Google foi desativada no Firebase Authentication. Contate o administrador do projeto. ${suffix}`,
        canTryPopupFallback: false,
        canTryRedirectFallback: false,
      };

    case 'auth/account-exists-with-different-credential':
      return {
        code,
        message: `Já existe uma conta cadastrada com este e-mail usando outro método de autenticação no Firebase. ${suffix}`,
        canTryPopupFallback: false,
        canTryRedirectFallback: false,
      };

    default: {
      const cleanedDetail = rawMessage
        .replace(/^Firebase:\s*/i, '')
        .trim()
        .slice(0, 180);
      return {
        code,
        message: cleanedDetail
          ? `Falha na autenticação com Google: ${cleanedDetail} ${suffix}`
          : `Não foi possível concluir o login com Google. ${suffix}`,
        canTryPopupFallback: !inIframe && context.method === 'redirect',
        canTryRedirectFallback: !inIframe && context.method === 'popup',
      };
    }
  }
}

/**
 * Translates post-authentication profile loading errors from Firestore into a clear message
 * without masking the real underlying cause.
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
    return 'Login Google concluído, mas o Firestore negou acesso ao perfil do usuário (permission-denied). Verifique se as regras do Firestore estão publicadas e se sua conta possui e-mail verificado.';
  }
  if (lower.includes('not-found') || lower.includes('database') && lower.includes('does not exist')) {
    return `Login Google concluído, mas o banco Firestore configurado não foi encontrado (${innerError.slice(0, 140)}).`;
  }
  if (lower.includes('offline') || lower.includes('unavailable')) {
    return 'Login Google concluído, mas não foi possível conectar ao Firestore no momento (cliente offline ou serviço indisponível). Tente novamente.';
  }
  return `Login Google concluído, mas ocorreu um erro ao carregar seu perfil no Firestore: ${innerError.slice(0, 180)}`;
}

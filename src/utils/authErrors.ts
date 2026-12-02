export interface AuthErrorResolution {
  code: string;
  message: string;
  shouldFallbackToRedirect: boolean;
}

/**
 * Trims whitespace and strips accidental wrapping single/double quotes
 * (e.g. when environment variables are pasted with quotes into Vercel UI).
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
 * Extracts a normalized Firebase Auth error code from an unknown thrown value.
 */
export function extractFirebaseAuthErrorCode(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err && typeof (err as { code?: unknown }).code === 'string') {
    return String((err as { code: string }).code).trim();
  }
  const msg = err instanceof Error ? err.message : String(err || '');
  const match = msg.match(/\((auth\/[a-z0-9-]+)\)/i) || msg.match(/(auth\/[a-z0-9-]+)/i);
  return match ? match[1].toLowerCase() : 'auth/unknown';
}

/**
 * Detects whether the current page is embedded inside an iframe (such as AI Studio preview).
 * Inside an iframe, `signInWithPopup` must be used instead of `signInWithRedirect`.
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
 * Translates Firebase Authentication error codes into clear, actionable Portuguese messages
 * and determines whether falling back to `signInWithRedirect` is appropriate.
 */
export function resolveFirebaseAuthError(
  err: unknown,
  currentHostname = typeof window !== 'undefined' ? window.location.hostname : '',
  inIframe = isEmbeddedInIframe()
): AuthErrorResolution {
  const code = extractFirebaseAuthErrorCode(err);

  switch (code) {
    case 'auth/popup-closed-by-user':
      return {
        code,
        message: 'Login cancelado: a janela do Google foi fechada antes da conclusão. Tente novamente.',
        shouldFallbackToRedirect: false,
      };

    case 'auth/cancelled-popup-request':
      return {
        code,
        message: 'Já existe uma solicitação de login aberta. Feche a outra janela e clique novamente.',
        shouldFallbackToRedirect: false,
      };

    case 'auth/popup-blocked':
    case 'auth/operation-not-supported-in-this-environment':
      return {
        code,
        message: inIframe
          ? 'O navegador bloqueou o popup do Google. Permita popups para este endereço e tente novamente.'
          : 'O navegador bloqueou o popup do Google. Clique em "Entrar por redirecionamento" abaixo ou libere popups para este site.',
        shouldFallbackToRedirect: !inIframe,
      };

    case 'auth/unauthorized-domain':
      return {
        code,
        message: currentHostname
          ? `Domínio "${currentHostname}" não autorizado no Firebase Auth. Adicione "${currentHostname}" em Firebase Console → Authentication → Settings → Authorized domains.`
          : 'Este domínio ainda não está autorizado no Firebase Auth (Authentication → Settings → Authorized domains).',
        shouldFallbackToRedirect: false,
      };

    case 'auth/operation-not-allowed':
      return {
        code,
        message:
          'O login com Google não está ativado no seu projeto Firebase. Ative em Firebase Console → Authentication → Sign-in method → Google.',
        shouldFallbackToRedirect: false,
      };

    case 'auth/invalid-api-key':
    case 'auth/api-key-not-valid':
    case 'auth/configuration-not-found':
      return {
        code,
        message:
          'Configuração do Firebase Auth inválida. Verifique as variáveis VITE_FIREBASE_* na Vercel (sem espaços ou aspas extras) e confirme se o Authentication está ativado.',
        shouldFallbackToRedirect: false,
      };

    case 'auth/network-request-failed':
      return {
        code,
        message:
          'Falha de conexão com o servidor de autenticação do Google. Verifique sua internet ou desative bloqueadores para este site.',
        shouldFallbackToRedirect: false,
      };

    case 'auth/web-storage-unsupported':
    case 'auth/internal-error':
      return {
        code,
        message: inIframe
          ? `O navegador restringiu cookies/popups no preview (${code}). Permita popups/cookies de terceiros ou abra o aplicativo em uma nova aba.`
          : `Não foi possível concluir o login via popup (${code}). Tente a opção "Entrar por redirecionamento" abaixo.`,
        shouldFallbackToRedirect: !inIframe,
      };

    default:
      return {
        code,
        message: `Não foi possível concluir o login com Google (${code}). Verifique se popups estão permitidos e se o domínio está autorizado no Firebase.`,
        shouldFallbackToRedirect: false,
      };
  }
}

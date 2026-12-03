import { OFFICIAL_LOGO_URL } from '../types';

interface LoginViewProps {
  onSignIn: () => void;
  signingIn: boolean;
  signingInLabel?: string;
  error: string | null;
}

export function LoginView({
  onSignIn,
  signingIn,
  signingInLabel = 'Autenticando...',
  error,
}: LoginViewProps) {
  return (
    <main className="min-h-screen bg-[#F8F9FB] dark:bg-[#09090B] flex items-center justify-center p-6">
      <section
        aria-label="Acesso à plataforma"
        className="w-full max-w-[400px] rounded-2xl bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E] overflow-hidden shadow-sm"
      >
        {/* Original brand logo on pure-black surface */}
        <div className="bg-black px-8 py-9 flex items-center justify-center">
          <img
            src={OFFICIAL_LOGO_URL}
            alt="WISH"
            referrerPolicy="no-referrer"
            className="h-10 sm:h-11 w-auto object-contain select-none"
          />
        </div>
        <div className="h-[2px] brand-gradient-bar" aria-hidden="true" />

        {/* Minimalist access panel */}
        <div className="p-8 space-y-5">
          <h1 className="text-lg font-semibold tracking-tight text-center text-[#0F1117] dark:text-white">
            Acesso à plataforma
          </h1>

          {error && (
            <div
              role="alert"
              className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300 leading-relaxed break-words text-center"
            >
              {error}
            </div>
          )}

          <button
            type="button"
            onClick={onSignIn}
            disabled={signingIn}
            aria-busy={signingIn}
            className="w-full min-h-[46px] flex items-center justify-center gap-3 px-5 py-3 rounded-xl text-sm font-semibold text-white bg-[#1060F0] hover:bg-[#0D50CE] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1060F0] disabled:opacity-60 disabled:cursor-not-allowed transition-colors cursor-pointer whitespace-nowrap"
          >
            <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
              <path
                fill="currentColor"
                d="M21.35 11.1h-9.18v2.92h5.27c-.23 1.48-1.69 4.35-5.27 4.35-3.17 0-5.76-2.62-5.76-5.87s2.59-5.87 5.76-5.87c1.81 0 3.02.77 3.71 1.43l2.53-2.44C16.79 4.08 14.69 3.1 12.17 3.1 6.97 3.1 2.75 7.31 2.75 12.5s4.22 9.4 9.42 9.4c5.43 0 9.04-3.82 9.04-9.2 0-.62-.07-1.09-.16-1.6z"
              />
            </svg>
            <span>{signingIn ? signingInLabel : 'Entrar com Google'}</span>
          </button>
        </div>
      </section>
    </main>
  );
}

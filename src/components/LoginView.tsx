import { ShieldCheck, QrCode, RefreshCw, Layers, Sun, Moon } from 'lucide-react';
import { OFFICIAL_LOGO_URL, type ThemeMode } from '../types';

interface LoginViewProps {
  onSignIn: () => void;
  onSignInPopupFallback?: () => void;
  signingIn: boolean;
  signingInLabel?: string;
  error: string | null;
  showPopupFallback?: boolean;
  theme: ThemeMode;
  onToggleTheme: () => void;
}

export function LoginView({
  onSignIn,
  onSignInPopupFallback,
  signingIn,
  signingInLabel = 'Autenticando...',
  error,
  showPopupFallback = false,
  theme,
  onToggleTheme,
}: LoginViewProps) {
  return (
    <div className="min-h-screen bg-[#F8F9FB] dark:bg-[#09090B] flex flex-col">
      {/* Top pure-black brand header bar */}
      <header className="bg-black border-b border-white/10">
        <div className="max-w-6xl mx-auto px-6 py-4 flex items-center justify-between gap-4">
          <img
            src={OFFICIAL_LOGO_URL}
            alt="QR CODE DINÂMICO"
            referrerPolicy="no-referrer"
            className="h-9 sm:h-10 w-auto object-contain select-none"
          />
          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Ativar tema claro' : 'Ativar tema escuro'}
            className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium text-neutral-300 hover:text-white bg-white/10 hover:bg-white/15 transition-colors whitespace-nowrap"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            <span>{theme === 'dark' ? 'Tema claro' : 'Tema escuro'}</span>
          </button>
        </div>
        <div className="h-[2px] brand-gradient-bar" aria-hidden="true" />
      </header>

      {/* Main Split Content */}
      <main className="flex-1 flex items-center justify-center p-6 sm:p-10">
        <div className="w-full max-w-5xl grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          {/* Left: Product Positioning */}
          <div className="lg:col-span-7 order-2 lg:order-1 space-y-6">
            <p className="text-xs font-semibold tracking-wide text-[#6030D0] dark:text-[#9D7BFF]">
              QR CODE DINÂMICO · Infraestrutura para embalagens e impressos
            </p>
            <h1 className="text-3xl sm:text-4xl font-bold tracking-tight text-[#0F1117] dark:text-white leading-[1.15]">
              QR Codes permanentes feitos para durar na impressão
            </h1>
            <p className="text-base text-[#475467] dark:text-[#A1A7B8] leading-relaxed max-w-xl">
              Gere endereços exclusivos que nunca mudam no material impresso, atualize o link de
              destino em segundos sem reimprimir rótulos e exporte arquivos vetoriais prontos para
              gráfica com validação automática de leitura.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-5 pt-2 border-t border-[#E4E7EC] dark:border-[#23252E]">
              <div className="space-y-1.5">
                <RefreshCw className="w-4 h-4 text-[#1060F0]" />
                <h2 className="text-sm font-semibold text-[#0F1117] dark:text-white">
                  Destino dinâmico
                </h2>
                <p className="text-xs text-[#667085] dark:text-[#8E95A5] leading-relaxed">
                  Redirecionamento HTTP 307 sem cache permanente com histórico completo de alterações.
                </p>
              </div>
              <div className="space-y-1.5">
                <Layers className="w-4 h-4 text-[#6030D0]" />
                <h2 className="text-sm font-semibold text-[#0F1117] dark:text-white">
                  Exportação vetorial
                </h2>
                <p className="text-xs text-[#667085] dark:text-[#8E95A5] leading-relaxed">
                  PNG até 1200 DPI, SVG vetorial real, EPS PostScript e PDF em milímetros ou centímetros.
                </p>
              </div>
              <div className="space-y-1.5">
                <ShieldCheck className="w-4 h-4 text-[#C000C0]" />
                <h2 className="text-sm font-semibold text-[#0F1117] dark:text-white">
                  Segurança gráfica
                </h2>
                <p className="text-xs text-[#667085] dark:text-[#8E95A5] leading-relaxed">
                  Verificação automática de leitura via jsQR, contraste WCAG e correção de erros nível H.
                </p>
              </div>
            </div>
          </div>

          {/* Right: Authentication Card (above the fold on mobile) */}
          <div className="lg:col-span-5 order-1 lg:order-2">
            <div className="rounded-2xl bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E] overflow-hidden shadow-sm">
              <div className="h-[3px] brand-gradient-bar" aria-hidden="true" />

              <div className="p-6 sm:p-8 space-y-6">
                <div className="flex items-start justify-between gap-3">
                  <div className="space-y-1.5">
                    <h2 className="text-xl font-bold text-[#0F1117] dark:text-white">
                      Acessar painel administrativo
                    </h2>
                    <p className="text-sm text-[#667085] dark:text-[#8E95A5]">
                      Entre com sua conta Google autenticada pelo Firebase para gerenciar seus QR Codes e relatórios.
                    </p>
                  </div>
                  <QrCode className="w-5 h-5 text-[#1060F0] shrink-0 mt-1" />
                </div>

                {error && (
                  <div
                    role="alert"
                    className="p-3.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-700 dark:text-red-300 leading-relaxed break-words"
                  >
                    {error}
                  </div>
                )}

                <div className="space-y-2.5">
                  <button
                    type="button"
                    onClick={onSignIn}
                    disabled={signingIn}
                    aria-busy={signingIn}
                    className="w-full flex items-center justify-center gap-3 px-4 py-3 rounded-lg text-sm font-semibold text-white bg-[#1060F0] hover:bg-[#0D50CE] disabled:opacity-60 disabled:cursor-not-allowed transition-colors cursor-pointer"
                  >
                    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
                      <path
                        fill="currentColor"
                        d="M21.35 11.1h-9.18v2.92h5.27c-.23 1.48-1.69 4.35-5.27 4.35-3.17 0-5.76-2.62-5.76-5.87s2.59-5.87 5.76-5.87c1.81 0 3.02.77 3.71 1.43l2.53-2.44C16.79 4.08 14.69 3.1 12.17 3.1 6.97 3.1 2.75 7.31 2.75 12.5s4.22 9.4 9.42 9.4c5.43 0 9.04-3.82 9.04-9.2 0-.62-.07-1.09-.16-1.6z"
                      />
                    </svg>
                    <span>{signingIn ? signingInLabel : 'Entrar com Google'}</span>
                  </button>

                  {onSignInPopupFallback && (showPopupFallback || Boolean(error)) && (
                    <button
                      type="button"
                      onClick={onSignInPopupFallback}
                      disabled={signingIn}
                      className="w-full px-4 py-2.5 rounded-lg text-xs font-medium text-[#1060F0] dark:text-[#60A5FA] border border-[#1060F0]/30 hover:bg-[#1060F0]/5 disabled:opacity-60 disabled:cursor-not-allowed transition-colors cursor-pointer"
                    >
                      Entrar com janela popup
                    </button>
                  )}
                </div>

                <p className="text-xs text-[#667085] dark:text-[#8E95A5] leading-relaxed">
                  Seus dados, preferências visuais, histórico de redirecionamentos e estatísticas são isolados por conta no Firebase Firestore.
                </p>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}

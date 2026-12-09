import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      message: error?.message || 'Erro inesperado ao carregar a aplicação.',
    };
  }

  componentDidCatch() {
    console.error('Erro inesperado capturado pela interface.');
  }

  render() {
    if (this.state.hasError) {
      let friendlyMsg = 'Ocorreu um erro inesperado ao carregar a plataforma. Recarregue a página e tente novamente.';
      try {
        const parsed = JSON.parse(this.state.message) as { error?: string };
        if (parsed?.error) {
          const lower = parsed.error.toLowerCase();
          if (lower.includes('quota exceeded')) {
            friendlyMsg =
              'Limite diário de acessos atingido. A cota é redefinida automaticamente no próximo dia.';
          } else if (lower.includes('permission-denied') || lower.includes('missing or insufficient permissions')) {
            friendlyMsg =
              'Você não possui permissão para realizar esta operação. Faça login novamente com uma conta autorizada.';
          }
        }
      } catch {
        // Keep clean generic message
      }

      return (
        <div className="min-h-screen flex items-center justify-center bg-[#F8F9FB] dark:bg-[#09090B] p-6">
          <div className="w-full max-w-lg rounded-xl bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E] p-8">
            <div className="flex items-center gap-3 text-red-600 dark:text-red-400 mb-3">
              <AlertTriangle className="w-5 h-5 shrink-0" />
              <h1 className="text-lg font-semibold">Ocorreu um erro na aplicação</h1>
            </div>
            <p className="text-sm text-[#475467] dark:text-[#A1A7B8] leading-relaxed mb-6 break-words">
              {friendlyMsg}
            </p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium text-white bg-[#1060F0] hover:bg-[#0D50CE] transition-colors"
            >
              <RefreshCw className="w-4 h-4" />
              Recarregar plataforma
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}

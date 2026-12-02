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

  componentDidCatch(error: Error) {
    console.error('ErrorBoundary caught error:', error);
  }

  render() {
    if (this.state.hasError) {
      let friendlyMsg = this.state.message;
      try {
        const parsed = JSON.parse(this.state.message) as { error?: string; path?: string; operationType?: string };
        if (parsed?.error) {
          if (parsed.error.toLowerCase().includes('quota exceeded')) {
            friendlyMsg =
              'Limite diário de leituras do Firestore atingido. A cota é redefinida automaticamente no próximo dia.';
          } else {
            friendlyMsg = `Erro de acesso ao banco de dados (${parsed.operationType || 'operação'} em ${parsed.path || 'Firestore'}): ${parsed.error}`;
          }
        }
      } catch {
        // Keep raw message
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

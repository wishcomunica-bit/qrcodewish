import {
  LayoutDashboard,
  QrCode,
  PlusCircle,
  Image as ImageIcon,
  BarChart3,
  Settings,
  Sun,
  Moon,
  LogOut,
  X,
} from 'lucide-react';
import { OFFICIAL_LOGO_URL, type AppPage, type ThemeMode } from '../types';

interface SidebarProps {
  activePage: AppPage;
  onNavigate: (page: AppPage) => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  userName: string;
  userEmail: string;
  onSignOut: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  activeQrCount: number;
}

const NAV_ITEMS: Array<{ id: AppPage; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'qrcodes', label: 'Meus QR Codes', icon: QrCode },
  { id: 'create', label: 'Criar QR Code', icon: PlusCircle },
  { id: 'logos', label: 'Biblioteca de logotipos', icon: ImageIcon },
  { id: 'reports', label: 'Relatórios', icon: BarChart3 },
  { id: 'settings', label: 'Configurações', icon: Settings },
];

export function Sidebar({
  activePage,
  onNavigate,
  theme,
  onToggleTheme,
  userName,
  userEmail,
  onSignOut,
  mobileOpen,
  onCloseMobile,
  activeQrCount,
}: SidebarProps) {
  const handleSelect = (page: AppPage) => {
    onNavigate(page);
    onCloseMobile();
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-white dark:bg-[#111216] border-r border-[#E4E7EC] dark:border-[#23252E]">
      {/* Pure Black Brand Area preserving official logo proportions untouched */}
      <div className="bg-black px-5 py-5 flex items-center justify-between shrink-0">
        <button
          type="button"
          onClick={() => handleSelect('dashboard')}
          aria-label="Ir para o Dashboard QR CODE DINÂMICO"
          className="flex items-center focus-visible:outline-2 focus-visible:outline-[#1060F0] rounded"
        >
          <img
            src={OFFICIAL_LOGO_URL}
            alt="QR CODE DINÂMICO"
            referrerPolicy="no-referrer"
            className="h-9 w-auto object-contain select-none"
          />
        </button>
        <button
          type="button"
          onClick={onCloseMobile}
          aria-label="Fechar menu lateral"
          className="lg:hidden p-1.5 rounded-lg text-neutral-400 hover:text-white hover:bg-white/10 transition-colors"
        >
          <X className="w-5 h-5" />
        </button>
      </div>
      {/* Subtle 2px brand gradient hairline directly from logo colors */}
      <div className="h-[2px] brand-gradient-bar shrink-0" aria-hidden="true" />

      {/* Main Navigation */}
      <nav aria-label="Navegação principal" className="flex-1 px-3 py-5 space-y-1 overflow-y-auto">
        {NAV_ITEMS.map((item) => {
          const Icon = item.icon;
          const isActive = activePage === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelect(item.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-[#1060F0] text-white'
                  : 'text-[#475467] dark:text-[#A1A7B8] hover:bg-[#F2F4F7] dark:hover:bg-[#1C1E26] hover:text-[#0F1117] dark:hover:text-white'
              }`}
            >
              <span className="flex items-center gap-3 min-w-0">
                <Icon
                  className={`w-[18px] h-[18px] shrink-0 ${
                    isActive ? 'text-white' : 'text-[#667085] dark:text-[#8E95A5]'
                  }`}
                />
                <span className="truncate">{item.label}</span>
              </span>
              {item.id === 'qrcodes' && activeQrCount > 0 && (
                <span
                  className={`text-xs font-mono tabular-nums ${
                    isActive ? 'text-white/90' : 'text-[#667085] dark:text-[#8E95A5]'
                  }`}
                >
                  {activeQrCount}
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {/* Footer: Theme Toggle & Authenticated Account */}
      <div className="p-3 border-t border-[#E4E7EC] dark:border-[#23252E] space-y-2 shrink-0">
        <button
          type="button"
          onClick={onToggleTheme}
          className="w-full flex items-center justify-between px-3.5 py-2 rounded-lg text-xs font-medium text-[#475467] dark:text-[#A1A7B8] hover:bg-[#F2F4F7] dark:hover:bg-[#1C1E26] transition-colors"
        >
          <span className="flex items-center gap-2.5">
            {theme === 'dark' ? (
              <Sun className="w-4 h-4 text-[#C000C0]" />
            ) : (
              <Moon className="w-4 h-4 text-[#6030D0]" />
            )}
            <span>{theme === 'dark' ? 'Alternar para tema claro' : 'Alternar para tema escuro'}</span>
          </span>
        </button>

        <div className="px-3.5 py-2.5 rounded-lg bg-[#F8F9FB] dark:bg-[#181A22] border border-[#E4E7EC] dark:border-[#23252E]">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-[#0F1117] dark:text-[#F4F5F7] truncate">
                {userName}
              </p>
              <p className="text-[11px] text-[#667085] dark:text-[#8E95A5] truncate">
                {userEmail}
              </p>
            </div>
            <button
              type="button"
              onClick={onSignOut}
              title="Sair da conta"
              aria-label="Sair da conta"
              className="p-1.5 rounded-md text-[#667085] hover:text-red-600 dark:text-[#8E95A5] dark:hover:text-red-400 hover:bg-white dark:hover:bg-[#23252E] transition-colors shrink-0"
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Desktop Fixed Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 h-screen sticky top-0">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer Overlay */}
      {mobileOpen && (
        <div className="fixed inset-0 z-40 lg:hidden flex">
          <div
            className="fixed inset-0 bg-black/50 backdrop-blur-[1px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-72 max-w-[85vw] h-full shadow-2xl">
            {sidebarContent}
          </aside>
        </div>
      )}
    </>
  );
}

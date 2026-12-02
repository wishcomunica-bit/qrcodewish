import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  type User,
} from 'firebase/auth';
import { Menu } from 'lucide-react';
import { auth, googleProvider } from './lib/firebase';
import { isEmbeddedInIframe, resolveFirebaseAuthError } from './utils/authErrors';
import {
  DEFAULT_QR_APPEARANCE,
  OFFICIAL_LOGO_URL,
  type ActivityLogRecord,
  type AppPage,
  type LogoAsset,
  type PublicInfrastructureConfig,
  type QrAppearance,
  type QrCodeRecord,
  type RedirectHistoryRecord,
  type ScanEventRecord,
  type ThemeMode,
  type UserProfile,
} from './types';
import {
  ensureUserProfile,
  subscribeOwnerActivityLogs,
  subscribeOwnerLogos,
  subscribeOwnerQrCodes,
  subscribeOwnerRedirectHistory,
  subscribeOwnerScanCounters,
  subscribeOwnerScanEvents,
  subscribeUserProfile,
  updateUserTheme,
} from './services/firestoreService';
import { ErrorBoundary } from './components/ErrorBoundary';
import { ToastContainer, type ToastItem } from './components/ToastContainer';
import { Sidebar } from './components/Sidebar';
import { LoginView } from './components/LoginView';
import { DashboardPage } from './components/DashboardPage';
import { MyQrCodesPage } from './components/MyQrCodesPage';
import { CreateQrWizardPage } from './components/CreateQrWizardPage';
import { LogoLibraryPage } from './components/LogoLibraryPage';
import { ReportsPage } from './components/ReportsPage';
import { SettingsPage } from './components/SettingsPage';

function MainApp() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const [theme, setTheme] = useState<ThemeMode>(() => {
    if (typeof window !== 'undefined' && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      return 'dark';
    }
    return 'light';
  });

  const [activePage, setActivePage] = useState<AppPage>('dashboard');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Real-time Firestore state
  const [rawQrCodes, setRawQrCodes] = useState<QrCodeRecord[]>([]);
  const [scanCounters, setScanCounters] = useState<
    Record<string, { totalScans: number; lastScannedAt: Date | null }>
  >({});
  const [logos, setLogos] = useState<LogoAsset[]>([]);
  const [redirectHistory, setRedirectHistory] = useState<RedirectHistoryRecord[]>([]);
  const [scanEvents, setScanEvents] = useState<ScanEventRecord[]>([]);
  const [activityLogs, setActivityLogs] = useState<ActivityLogRecord[]>([]);
  const [infraConfig, setInfraConfig] = useState<PublicInfrastructureConfig | null>(null);

  // Cross-page contextual state
  const [appearanceOverride, setAppearanceOverride] = useState<QrAppearance | null>(null);
  const [reportQrId, setReportQrId] = useState('');
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const pushToast = useCallback((type: ToastItem['type'], message: string) => {
    const id = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    setToasts((prev) => [...prev, { id, type, message }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 5000);
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Sync Tailwind dark class on <html>
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') root.classList.add('dark');
    else root.classList.remove('dark');
  }, [theme]);

  // Fetch non-secret server runtime infrastructure config
  useEffect(() => {
    fetch('/api/config/public')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: PublicInfrastructureConfig | null) => {
        if (data) setInfraConfig(data);
      })
      .catch(() => {});
  }, []);

  // Complete pending redirect sign-in (top-level browsers outside iframe) and surface any redirect error
  useEffect(() => {
    if (isEmbeddedInIframe()) return;
    getRedirectResult(auth).catch((err) => {
      const resolved = resolveFirebaseAuthError(err);
      console.error('Firebase Auth redirect error:', resolved.code, err);
      setAuthError(resolved.message);
    });
  }, []);

  // Firebase Auth listener
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      setUser(fbUser);
      if (fbUser) {
        try {
          const loaded = await ensureUserProfile(fbUser);
          setProfile(loaded);
          setTheme(loaded.theme);
        } catch (err) {
          console.error('Erro ao inicializar perfil do usuário:', err);
          setAuthError('Não foi possível carregar seu perfil no Firestore.');
        }
      } else {
        setProfile(null);
        setRawQrCodes([]);
        setScanCounters({});
        setLogos([]);
        setRedirectHistory([]);
        setScanEvents([]);
        setActivityLogs([]);
      }
      setAuthReady(true);
    });
    return () => unsub();
  }, []);

  // Attach owner-scoped Firestore real-time listeners strictly AFTER auth is ready
  useEffect(() => {
    if (!authReady || !user) return;
    const uid = user.uid;

    const unsubs = [
      subscribeUserProfile(uid, (partial) => {
        setProfile((prev) => (prev ? { ...prev, ...partial } : prev));
        if (partial.theme) setTheme(partial.theme);
      }),
      subscribeOwnerQrCodes(uid, setRawQrCodes),
      subscribeOwnerScanCounters(uid, setScanCounters),
      subscribeOwnerLogos(uid, setLogos),
      subscribeOwnerRedirectHistory(uid, setRedirectHistory),
      subscribeOwnerScanEvents(uid, setScanEvents),
      subscribeOwnerActivityLogs(uid, setActivityLogs),
    ];

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [authReady, user]);

  // Merge scan counters into QR Code records
  const qrCodes = useMemo<QrCodeRecord[]>(() => {
    return rawQrCodes.map((qr) => {
      const counter = scanCounters[qr.slug];
      return {
        ...qr,
        scanCount: counter?.totalScans ?? qr.scanCount,
        lastScannedAt: counter?.lastScannedAt ?? qr.lastScannedAt,
      };
    });
  }, [rawQrCodes, scanCounters]);

  const effectiveBaseUrl = useMemo(() => {
    if (profile?.customBaseUrl) return profile.customBaseUrl.replace(/\/+$/, '');
    if (infraConfig?.publicQrBaseUrl) return infraConfig.publicQrBaseUrl.replace(/\/+$/, '');
    if (typeof window !== 'undefined') return window.location.origin;
    return 'http://localhost:3000';
  }, [profile?.customBaseUrl, infraConfig?.publicQrBaseUrl]);

  const handleSignIn = async () => {
    setAuthError(null);
    setSigningIn(true);
    try {
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const resolved = resolveFirebaseAuthError(err);
      console.error('Firebase Auth signInWithPopup error:', resolved.code, err);

      if (resolved.shouldFallbackToRedirect && !isEmbeddedInIframe()) {
        try {
          await signInWithRedirect(auth, googleProvider);
          return;
        } catch (redirectErr) {
          const redirectResolved = resolveFirebaseAuthError(redirectErr);
          console.error('Firebase Auth signInWithRedirect fallback error:', redirectResolved.code, redirectErr);
          setAuthError(redirectResolved.message);
          return;
        }
      }

      setAuthError(resolved.message);
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignInRedirect = async () => {
    if (isEmbeddedInIframe()) return;
    setAuthError(null);
    setSigningIn(true);
    try {
      await signInWithRedirect(auth, googleProvider);
    } catch (err) {
      const resolved = resolveFirebaseAuthError(err);
      console.error('Firebase Auth signInWithRedirect error:', resolved.code, err);
      setAuthError(resolved.message);
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    await signOut(auth);
    setActivePage('dashboard');
  };

  const handleToggleTheme = async () => {
    const next: ThemeMode = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    if (user && profile) {
      setProfile({ ...profile, theme: next });
      await updateUserTheme(user.uid, next).catch(() => {});
    }
  };

  const handleThemeSelect = async (next: ThemeMode) => {
    setTheme(next);
    if (user && profile) {
      setProfile({ ...profile, theme: next });
      await updateUserTheme(user.uid, next).catch(() => {});
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#F8F9FB] dark:bg-[#09090B] gap-4 p-6">
        <div className="bg-black px-5 py-3 rounded-xl">
          <img
            src={OFFICIAL_LOGO_URL}
            alt="QR CODE DINÂMICO"
            referrerPolicy="no-referrer"
            className="h-8 w-auto object-contain"
          />
        </div>
        <p className="text-sm text-[#667085] dark:text-[#8E95A5]">
          Conectando ao Firebase Firestore...
        </p>
      </div>
    );
  }

  if (!user || !profile) {
    return (
      <LoginView
        onSignIn={handleSignIn}
        onSignInRedirect={!isEmbeddedInIframe() ? handleSignInRedirect : undefined}
        signingIn={signingIn}
        error={authError}
        theme={theme}
        onToggleTheme={handleToggleTheme}
      />
    );
  }

  const activeQrCount = qrCodes.filter((q) => q.status !== 'archived').length;

  return (
    <div className="min-h-screen bg-[#F8F9FB] dark:bg-[#09090B] text-[#0F1117] dark:text-[#F4F5F7] flex flex-col lg:flex-row">
      {/* Mobile Header Bar (Pure black logo surface + menu toggle, compact <= 15% height) */}
      <header className="lg:hidden sticky top-0 z-30 bg-black text-white border-b border-white/10">
        <div className="flex items-center justify-between px-4 py-3">
          <img
            src={OFFICIAL_LOGO_URL}
            alt="QR CODE DINÂMICO"
            referrerPolicy="no-referrer"
            className="h-7 w-auto object-contain"
          />
          <button
            type="button"
            onClick={() => setMobileMenuOpen(true)}
            aria-label="Abrir menu de navegação"
            className="p-2 rounded-lg text-neutral-300 hover:text-white hover:bg-white/10 transition-colors"
          >
            <Menu className="w-5 h-5" />
          </button>
        </div>
        <div className="h-[2px] brand-gradient-bar" aria-hidden="true" />
      </header>

      {/* Fixed Desktop Sidebar / Mobile Drawer */}
      <Sidebar
        activePage={activePage}
        onNavigate={(p) => setActivePage(p)}
        theme={theme}
        onToggleTheme={handleToggleTheme}
        userName={profile.displayName}
        userEmail={profile.email}
        onSignOut={handleSignOut}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        activeQrCount={activeQrCount}
      />

      {/* Main Content Workspace */}
      <main className="flex-1 min-w-0 px-4 sm:px-6 lg:px-8 py-6 lg:py-8">
        <div className="max-w-[1320px] mx-auto">
          {activePage === 'dashboard' && (
            <DashboardPage
              qrCodes={qrCodes}
              scanEvents={scanEvents}
              redirectHistory={redirectHistory}
              activityLogs={activityLogs}
              onNavigate={setActivePage}
              onInspectQrStats={(qrId) => {
                setReportQrId(qrId);
                setActivePage('reports');
              }}
            />
          )}

          {activePage === 'qrcodes' && (
            <MyQrCodesPage
              qrCodes={qrCodes}
              logos={logos}
              redirectHistory={redirectHistory}
              baseUrl={effectiveBaseUrl}
              onNavigateCreate={() => setActivePage('create')}
              onDuplicateAppearance={(app) => {
                setAppearanceOverride(app);
                setActivePage('create');
                pushToast('success', 'Configuração visual duplicada no editor de criação.');
              }}
              onInspectStats={(qrId) => {
                setReportQrId(qrId);
                setActivePage('reports');
              }}
              onNavigateLogos={() => setActivePage('logos')}
              onToast={pushToast}
            />
          )}

          {activePage === 'create' && (
            <CreateQrWizardPage
              ownerId={user.uid}
              baseUrl={effectiveBaseUrl}
              defaultAppearance={profile.defaultAppearance || DEFAULT_QR_APPEARANCE}
              initialAppearanceOverride={appearanceOverride}
              onClearAppearanceOverride={() => setAppearanceOverride(null)}
              logos={logos}
              onNavigateToLogos={() => setActivePage('logos')}
              onNavigateToList={() => setActivePage('qrcodes')}
              onNavigateToSettings={() => setActivePage('settings')}
              onToast={(type, msg) => {
                pushToast(type, msg);
              }}
            />
          )}

          {activePage === 'logos' && (
            <LogoLibraryPage
              ownerId={user.uid}
              logos={logos}
              qrCodes={qrCodes}
              infraConfig={infraConfig}
              onUseLogoInNewQr={(logo) => {
                setAppearanceOverride({
                  ...(profile.defaultAppearance || DEFAULT_QR_APPEARANCE),
                  logoId: logo.id,
                  logoUrl: logo.secureUrl,
                  errorCorrection: 'H',
                });
                setActivePage('create');
                pushToast('success', `Logotipo "${logo.name}" selecionado no editor.`);
              }}
              onToast={pushToast}
            />
          )}

          {activePage === 'reports' && (
            <ReportsPage
              qrCodes={qrCodes}
              scanEvents={scanEvents}
              selectedQrId={reportQrId}
              onSelectQrId={setReportQrId}
            />
          )}

          {activePage === 'settings' && (
            <SettingsPage
              profile={profile}
              theme={theme}
              onThemeChange={handleThemeSelect}
              infraConfig={infraConfig}
              effectiveBaseUrl={effectiveBaseUrl}
              qrCodes={qrCodes}
              logos={logos}
              redirectHistory={redirectHistory}
              activityLogs={activityLogs}
              onNavigateLogos={() => setActivePage('logos')}
              onProfileSaved={(updated) =>
                setProfile((prev) => (prev ? { ...prev, ...updated } : prev))
              }
              onToast={pushToast}
            />
          )}
        </div>
      </main>

      <ToastContainer toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <MainApp />
    </ErrorBoundary>
  );
}

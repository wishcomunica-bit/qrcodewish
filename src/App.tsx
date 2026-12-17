import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import { Menu } from 'lucide-react';
import {
  auth,
  ensureAuthPersistence,
  FIREBASE_RUNTIME_INFO,
  googleProvider,
} from './lib/firebase';
import {
  clearAuthRedirectPending,
  isEmbeddedInIframe,
  resolveFirebaseAuthError,
  resolveProfileLoadError,
} from './utils/authErrors';
import {
  UNAUTHORIZED_EMAIL_MESSAGE,
  isPermissionDeniedError,
} from './utils/authAccess';
import { resolveOfficialQrBaseUrl } from './utils/validation';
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
  subscribeUserAuthorization,
  subscribeUserProfile,
  updateUserTheme,
  verifyUserAuthorization,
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
  const [isAuthorized, setIsAuthorized] = useState(false);
  const [verifyingAccess, setVerifyingAccess] = useState(false);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [signingInLabel, setSigningInLabel] = useState('Autenticando...');
  const [authError, setAuthError] = useState<string | null>(null);
  const authInFlightRef = useRef(false);
  const verifiedUidRef = useRef<string | null>(null);
  const pendingVerificationRef = useRef<{ uid: string; promise: Promise<void> } | null>(null);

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

  const userUid = user?.uid ?? '';
  const userEmail = user?.email ?? '';
  const userEmailVerified = Boolean(user?.emailVerified);
  const hasProfile = Boolean(profile);

  // Fetch runtime infrastructure config strictly AFTER verified allowlist authorization succeeds
  useEffect(() => {
    if (!authReady || !userUid || !isAuthorized) return;
    const currentUser = auth.currentUser;
    if (!currentUser || currentUser.uid !== userUid) return;
    let active = true;
    currentUser
      .getIdToken()
      .then((token) =>
        fetch('/api/config/public', {
          headers: { Authorization: `Bearer ${token}` },
        })
      )
      .then((res) => (res.ok ? res.json() : null))
      .then((data: PublicInfrastructureConfig | null) => {
        if (active && data) setInfraConfig(data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [authReady, userUid, isAuthorized]);

  // Reset in-flight auth lock if page is restored from browser bfcache
  useEffect(() => {
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        authInFlightRef.current = false;
        setSigningIn(false);
      }
    };
    window.addEventListener('pageshow', handlePageShow);
    return () => window.removeEventListener('pageshow', handlePageShow);
  }, []);

  const clearAuthenticatedData = useCallback(() => {
    verifiedUidRef.current = null;
    pendingVerificationRef.current = null;
    setIsAuthorized(false);
    setUser(null);
    setProfile(null);
    setInfraConfig(null);
    setRawQrCodes([]);
    setScanCounters({});
    setLogos([]);
    setRedirectHistory([]);
    setScanEvents([]);
    setActivityLogs([]);
  }, []);

  const revokeUnauthorizedSession = useCallback(
    async (message: string) => {
      clearAuthRedirectPending();
      authInFlightRef.current = false;
      clearAuthenticatedData();
      setSigningIn(false);
      setVerifyingAccess(false);
      setAuthError(message);
      setActivePage('dashboard');
      try {
        await signOut(auth);
      } catch (err) {
        console.error('Erro ao encerrar sessão não autorizada:', err);
      }
    },
    [clearAuthenticatedData]
  );

  // Coordinated Firebase Auth lifecycle: persistence -> onAuthStateChanged -> strict Firebase email allowlist gate
  useEffect(() => {
    let active = true;
    clearAuthRedirectPending();
    void ensureAuthPersistence();

    const verifyAndLoadAuthorizedUser = (fbUser: User): Promise<void> => {
      if (verifiedUidRef.current === fbUser.uid) {
        return Promise.resolve();
      }
      if (pendingVerificationRef.current && pendingVerificationRef.current.uid === fbUser.uid) {
        return pendingVerificationRef.current.promise;
      }

      const task = (async () => {
        if (!active) return;
        setVerifyingAccess(true);
        setIsAuthorized(false);

        const decision = await verifyUserAuthorization(fbUser);
        if (!active) return;

        if (!decision.authorized) {
          await revokeUnauthorizedSession(decision.message || UNAUTHORIZED_EMAIL_MESSAGE);
          return;
        }

        try {
          const loaded = await ensureUserProfile(fbUser);
          if (!active) return;
          verifiedUidRef.current = fbUser.uid;
          setUser(fbUser);
          setProfile(loaded);
          setIsAuthorized(true);
          setTheme(loaded.theme);
          setAuthError(null);
        } catch (err) {
          if (!active) return;
          if (isPermissionDeniedError(err)) {
            await revokeUnauthorizedSession(UNAUTHORIZED_EMAIL_MESSAGE);
            return;
          }
          verifiedUidRef.current = null;
          setIsAuthorized(false);
          setUser(null);
          setProfile(null);
          console.error('Erro ao inicializar perfil do usuário no Firestore:', err);
          setAuthError(resolveProfileLoadError(err));
          await signOut(auth).catch(() => {});
        } finally {
          if (active) {
            setVerifyingAccess(false);
          }
        }
      })().finally(() => {
        if (pendingVerificationRef.current?.uid === fbUser.uid) {
          pendingVerificationRef.current = null;
        }
      });

      pendingVerificationRef.current = { uid: fbUser.uid, promise: task };
      return task;
    };

    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      if (!active) return;

      if (fbUser) {
        authInFlightRef.current = false;
        setSigningIn(false);
        await verifyAndLoadAuthorizedUser(fbUser);
      } else {
        clearAuthenticatedData();
        setVerifyingAccess(false);
      }

      if (active) {
        setAuthReady(true);
      }
    });

    return () => {
      active = false;
      unsub();
    };
  }, [clearAuthenticatedData, revokeUnauthorizedSession]);

  // Attach owner-scoped Firestore real-time listeners strictly AFTER auth AND allowlist authorization succeed.
  // CRITICAL: Depend ONLY on primitive session flags (never `profile` or `user` object references) so profile
  // snapshots never tear down and re-subscribe listeners in a loop or exhaust Firestore read quota.
  useEffect(() => {
    if (!authReady || !userUid || !isAuthorized || !hasProfile) return;
    const uid = userUid;
    let revoked = false;
    let quotaErrorLogged = false;

    const handleRevocation = (message: string) => {
      if (revoked) return;
      revoked = true;
      void revokeUnauthorizedSession(message);
    };

    const handleListenerError = (err: unknown) => {
      if (isPermissionDeniedError(err)) {
        handleRevocation(UNAUTHORIZED_EMAIL_MESSAGE);
      } else {
        const code =
          typeof err === 'object' && err !== null && 'code' in err
            ? String((err as { code?: unknown }).code || '')
            : '';
        if (code.includes('resource-exhausted')) {
          if (!quotaErrorLogged) {
            quotaErrorLogged = true;
            console.error('Cota diária do Firestore excedida (resource-exhausted).', err);
          }
          return;
        }
        console.error('Erro no listener do Firestore:', err);
      }
    };

    const unsubs = [
      subscribeUserAuthorization(userEmail, userEmailVerified, handleRevocation),
      subscribeUserProfile(
        uid,
        (partial) => {
          setProfile((prev) => {
            if (!prev) return prev;
            const sameDisplayName =
              partial.displayName === undefined || partial.displayName === prev.displayName;
            const sameEmail = partial.email === undefined || partial.email === prev.email;
            const sameTheme = partial.theme === undefined || partial.theme === prev.theme;
            const sameBaseUrl =
              partial.customBaseUrl === undefined || partial.customBaseUrl === prev.customBaseUrl;
            const sameAppearance =
              partial.defaultAppearance === undefined ||
              JSON.stringify(partial.defaultAppearance) === JSON.stringify(prev.defaultAppearance);
            if (sameDisplayName && sameEmail && sameTheme && sameBaseUrl && sameAppearance) {
              return prev;
            }
            return { ...prev, ...partial };
          });
          if (partial.theme) setTheme(partial.theme);
        },
        handleListenerError
      ),
      subscribeOwnerQrCodes(uid, setRawQrCodes, handleListenerError),
      subscribeOwnerScanCounters(uid, setScanCounters, handleListenerError),
      subscribeOwnerLogos(uid, setLogos, handleListenerError),
      subscribeOwnerRedirectHistory(uid, setRedirectHistory, handleListenerError),
      subscribeOwnerScanEvents(uid, setScanEvents, handleListenerError),
      subscribeOwnerActivityLogs(uid, setActivityLogs, handleListenerError),
    ];

    return () => {
      unsubs.forEach((u) => u());
    };
  }, [authReady, userUid, userEmail, userEmailVerified, isAuthorized, hasProfile, revokeUnauthorizedSession]);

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
    return resolveOfficialQrBaseUrl([
      profile?.customBaseUrl,
      infraConfig?.publicQrBaseUrl,
    ]);
  }, [profile?.customBaseUrl, infraConfig?.publicQrBaseUrl]);

  const handleSignIn = async () => {
    if (authInFlightRef.current || signingIn || verifyingAccess) return;
    authInFlightRef.current = true;
    setAuthError(null);
    setSigningIn(true);
    setSigningInLabel('Abrindo janela do Google...');

    try {
      // Trigger signInWithPopup synchronously inside the user click gesture so browsers allow the pop-up directly
      await signInWithPopup(auth, googleProvider);
      setActivePage('dashboard');
    } catch (err) {
      const resolved = resolveFirebaseAuthError(err, {
        hostname: window.location.hostname,
        inIframe: isEmbeddedInIframe(),
        projectId: FIREBASE_RUNTIME_INFO.projectId,
        authDomain: FIREBASE_RUNTIME_INFO.authDomain,
        method: 'popup',
      });
      console.error('Firebase Auth popup error:', resolved.code, err);
      setAuthError(resolved.message);
    } finally {
      authInFlightRef.current = false;
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    clearAuthRedirectPending();
    setAuthError(null);
    clearAuthenticatedData();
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
            alt="WISH"
            referrerPolicy="no-referrer"
            className="h-8 w-auto object-contain"
          />
        </div>
        <p className="text-sm text-[#667085] dark:text-[#8E95A5]">
          {verifyingAccess ? 'Verificando autorização...' : 'Carregando...'}
        </p>
      </div>
    );
  }

  if (!user || !isAuthorized || !profile) {
    return (
      <LoginView
        onSignIn={handleSignIn}
        signingIn={signingIn || verifyingAccess}
        signingInLabel={verifyingAccess ? 'Verificando autorização...' : signingInLabel}
        error={authError}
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
              existingSlugs={rawQrCodes.map((q) => q.slug)}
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

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  getRedirectResult,
  onAuthStateChanged,
  signInWithPopup,
  signInWithRedirect,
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
  buildEmptyRedirectReturnMessage,
  choosePrimaryAuthMethod,
  clearAuthRedirectPending,
  hasRecentAuthRedirectPending,
  isEmbeddedInIframe,
  markAuthRedirectPending,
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
  const [resolvingRedirect, setResolvingRedirect] = useState<boolean>(
    () => !isEmbeddedInIframe() && hasRecentAuthRedirectPending()
  );
  const [authError, setAuthError] = useState<string | null>(null);
  const [showPopupFallback, setShowPopupFallback] = useState(false);
  const authInFlightRef = useRef(false);
  const verifiedUidRef = useRef<string | null>(null);
  const pendingVerificationRef = useRef<{ uid: string; promise: Promise<void> } | null>(null);
  const hadPendingRedirectRef = useRef<boolean>(
    !isEmbeddedInIframe() && hasRecentAuthRedirectPending()
  );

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

  // Reset in-flight auth lock if user navigates back from Google OAuth page via browser bfcache
  useEffect(() => {
    const handlePageShow = (event: PageTransitionEvent) => {
      if (event.persisted) {
        authInFlightRef.current = false;
        setSigningIn(false);
        setResolvingRedirect(false);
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
      hadPendingRedirectRef.current = false;
      authInFlightRef.current = false;
      clearAuthenticatedData();
      setSigningIn(false);
      setVerifyingAccess(false);
      setShowPopupFallback(false);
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

  // Coordinated Firebase Auth lifecycle: persistence -> getRedirectResult + onAuthStateChanged -> strict allowlist gate
  useEffect(() => {
    let active = true;
    const inIframe = isEmbeddedInIframe();
    let authStateSettled = false;
    let redirectSettled = inIframe;
    let redirectErrorRecorded = false;
    let authorizationDenied = false;
    let authenticatedUser: User | null = null;
    let redirectTimeoutId: ReturnType<typeof setTimeout> | null = null;

    const verifyAndLoadAuthorizedUser = (fbUser: User, redirectToDashboard = false): Promise<void> => {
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
          authorizationDenied = true;
          authenticatedUser = null;
          await revokeUnauthorizedSession(decision.message || UNAUTHORIZED_EMAIL_MESSAGE);
          return;
        }

        try {
          const loaded = await ensureUserProfile(fbUser);
          if (!active) return;
          verifiedUidRef.current = fbUser.uid;
          authenticatedUser = fbUser;
          setUser(fbUser);
          setProfile(loaded);
          setIsAuthorized(true);
          setTheme(loaded.theme);
          setAuthError(null);
          setShowPopupFallback(false);
          if (redirectToDashboard) {
            setActivePage('dashboard');
          }
        } catch (err) {
          if (!active) return;
          if (isPermissionDeniedError(err)) {
            authorizationDenied = true;
            authenticatedUser = null;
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

    const finalizeStartupIfReady = () => {
      if (!active || !authStateSettled || !redirectSettled) return;
      if (
        hadPendingRedirectRef.current &&
        !authenticatedUser &&
        !auth.currentUser &&
        !authorizationDenied
      ) {
        hadPendingRedirectRef.current = false;
        clearAuthRedirectPending();
        if (!redirectErrorRecorded) {
          setAuthError(
            buildEmptyRedirectReturnMessage(
              window.location.hostname,
              FIREBASE_RUNTIME_INFO.authDomain
            )
          );
          setShowPopupFallback(true);
        }
      }
      setResolvingRedirect(false);
      setAuthReady(true);
    };

    const persistenceReady = ensureAuthPersistence();

    if (!inIframe) {
      const redirectResultWithTimeout = persistenceReady.then(() =>
        Promise.race([
          getRedirectResult(auth),
          new Promise<null>((resolve) => {
            redirectTimeoutId = setTimeout(() => resolve(null), 8000);
          }),
        ])
      );

      redirectResultWithTimeout
        .then(async (result) => {
          if (!active) return;
          if (result?.user) {
            hadPendingRedirectRef.current = false;
            clearAuthRedirectPending();
            authInFlightRef.current = false;
            setSigningIn(false);
            await verifyAndLoadAuthorizedUser(result.user, true);
          }
        })
        .catch((err) => {
          if (!active) return;
          redirectErrorRecorded = true;
          hadPendingRedirectRef.current = false;
          clearAuthRedirectPending();
          authInFlightRef.current = false;
          setSigningIn(false);
          const resolved = resolveFirebaseAuthError(err, {
            hostname: window.location.hostname,
            inIframe: false,
            projectId: FIREBASE_RUNTIME_INFO.projectId,
            authDomain: FIREBASE_RUNTIME_INFO.authDomain,
            method: 'redirect',
          });
          console.error('Firebase Auth getRedirectResult error:', resolved.code, err);
          setAuthError(resolved.message);
          if (resolved.canTryPopupFallback) {
            setShowPopupFallback(true);
          }
        })
        .finally(() => {
          if (redirectTimeoutId !== null) {
            clearTimeout(redirectTimeoutId);
            redirectTimeoutId = null;
          }
          if (!active) return;
          redirectSettled = true;
          finalizeStartupIfReady();
        });
    }

    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      if (!active) return;

      if (fbUser) {
        hadPendingRedirectRef.current = false;
        clearAuthRedirectPending();
        authInFlightRef.current = false;
        setSigningIn(false);
        await verifyAndLoadAuthorizedUser(fbUser, false);
      } else {
        authenticatedUser = null;
        clearAuthenticatedData();
        setVerifyingAccess(false);
      }

      authStateSettled = true;
      finalizeStartupIfReady();
    });

    return () => {
      active = false;
      if (redirectTimeoutId !== null) {
        clearTimeout(redirectTimeoutId);
      }
      unsub();
    };
  }, [clearAuthenticatedData, revokeUnauthorizedSession]);

  // Attach owner-scoped Firestore real-time listeners strictly AFTER auth AND allowlist authorization succeed
  useEffect(() => {
    if (!authReady || !user || !isAuthorized || !profile) return;
    const uid = user.uid;
    let revoked = false;

    const handleRevocation = (message: string) => {
      if (revoked) return;
      revoked = true;
      void revokeUnauthorizedSession(message);
    };

    const handleListenerError = (err: unknown) => {
      if (isPermissionDeniedError(err)) {
        handleRevocation(UNAUTHORIZED_EMAIL_MESSAGE);
      } else {
        console.error('Erro no listener do Firestore:', err);
      }
    };

    const unsubs = [
      subscribeUserAuthorization(user.email || '', user.emailVerified, handleRevocation),
      subscribeUserProfile(
        uid,
        (partial) => {
          setProfile((prev) => (prev ? { ...prev, ...partial } : prev));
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
  }, [authReady, user, isAuthorized, profile, revokeUnauthorizedSession]);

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
    if (authInFlightRef.current || signingIn || resolvingRedirect) return;
    authInFlightRef.current = true;
    setAuthError(null);
    setSigningIn(true);

    const inIframe = isEmbeddedInIframe();
    const method = choosePrimaryAuthMethod(inIframe);

    try {
      await ensureAuthPersistence();

      if (method === 'redirect') {
        setSigningInLabel('Redirecionando para o Google...');
        markAuthRedirectPending();
        await signInWithRedirect(auth, googleProvider);
        // Browser navigates to Google; keep lock active until unload or bfcache restore
        return;
      }

      setSigningInLabel('Autenticando...');
      await signInWithPopup(auth, googleProvider);
      authInFlightRef.current = false;
      setSigningIn(false);
    } catch (err) {
      if (method === 'redirect') {
        clearAuthRedirectPending();
      }
      const resolved = resolveFirebaseAuthError(err, {
        hostname: window.location.hostname,
        inIframe,
        projectId: FIREBASE_RUNTIME_INFO.projectId,
        authDomain: FIREBASE_RUNTIME_INFO.authDomain,
        method,
      });
      console.error(`Firebase Auth ${method} error:`, resolved.code, err);
      setAuthError(resolved.message);
      if (resolved.canTryPopupFallback) {
        setShowPopupFallback(true);
      }
      authInFlightRef.current = false;
      setSigningIn(false);
    }
  };

  const handleSignInPopupFallback = async () => {
    if (authInFlightRef.current || signingIn || resolvingRedirect) return;
    authInFlightRef.current = true;
    setAuthError(null);
    setSigningIn(true);
    setSigningInLabel('Abrindo janela do Google...');
    clearAuthRedirectPending();

    try {
      await ensureAuthPersistence();
      await signInWithPopup(auth, googleProvider);
    } catch (err) {
      const resolved = resolveFirebaseAuthError(err, {
        hostname: window.location.hostname,
        inIframe: isEmbeddedInIframe(),
        projectId: FIREBASE_RUNTIME_INFO.projectId,
        authDomain: FIREBASE_RUNTIME_INFO.authDomain,
        method: 'popup',
      });
      console.error('Firebase Auth popup fallback error:', resolved.code, err);
      setAuthError(resolved.message);
    } finally {
      authInFlightRef.current = false;
      setSigningIn(false);
    }
  };

  const handleSignOut = async () => {
    clearAuthRedirectPending();
    setAuthError(null);
    setShowPopupFallback(false);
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

  if (!authReady || resolvingRedirect) {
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
          {verifyingAccess
            ? 'Verificando autorização da conta...'
            : resolvingRedirect
              ? 'Concluindo autenticação com Google...'
              : 'Conectando ao Firebase Firestore...'}
        </p>
      </div>
    );
  }

  if (!user || !isAuthorized || !profile) {
    const isUnauthorizedMessage = authError === UNAUTHORIZED_EMAIL_MESSAGE;
    return (
      <LoginView
        onSignIn={handleSignIn}
        onSignInPopupFallback={
          !isEmbeddedInIframe() && !isUnauthorizedMessage ? handleSignInPopupFallback : undefined
        }
        signingIn={signingIn || verifyingAccess}
        signingInLabel={verifyingAccess ? 'Verificando autorização...' : signingInLabel}
        error={authError}
        showPopupFallback={showPopupFallback && !isUnauthorizedMessage}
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

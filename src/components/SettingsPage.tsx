import { useState } from 'react';
import {
  Save,
  Download,
  Upload,
  CheckCircle2,
  AlertTriangle,
  Sun,
  Moon,
  Server,
  Globe,
  Shield,
  Image as ImageIcon,
  History,
} from 'lucide-react';
import type {
  ActivityLogRecord,
  LogoAsset,
  PublicInfrastructureConfig,
  QrAppearance,
  QrCodeRecord,
  RedirectHistoryRecord,
  ThemeMode,
  UserProfile,
} from '../types';
import {
  analyzeQrBaseUrl,
  formatDateTimeBr,
  formatPermanentQrUrl,
  sanitizeAppearance,
} from '../utils/validation';
import { logBackupAction, updateUserSettings } from '../services/firestoreService';
import { triggerBlobDownload } from '../utils/qrEngine';
import { QrAppearanceEditor } from './QrAppearanceEditor';

interface SettingsPageProps {
  profile: UserProfile;
  theme: ThemeMode;
  onThemeChange: (next: ThemeMode) => void;
  infraConfig: PublicInfrastructureConfig | null;
  effectiveBaseUrl: string;
  qrCodes: QrCodeRecord[];
  logos: LogoAsset[];
  redirectHistory: RedirectHistoryRecord[];
  activityLogs: ActivityLogRecord[];
  onNavigateLogos: () => void;
  onProfileSaved: (updated: Partial<UserProfile>) => void;
  onToast: (type: 'success' | 'error' | 'warning', message: string) => void;
}

export function SettingsPage({
  profile,
  theme,
  onThemeChange,
  infraConfig,
  effectiveBaseUrl,
  qrCodes,
  logos,
  redirectHistory,
  activityLogs,
  onNavigateLogos,
  onProfileSaved,
  onToast,
}: SettingsPageProps) {
  const [displayName, setDisplayName] = useState(profile.displayName);
  const [customBaseUrl, setCustomBaseUrl] = useState(profile.customBaseUrl);
  const [defaultAppearance, setDefaultAppearance] = useState<QrAppearance>(
    profile.defaultAppearance
  );
  const [saving, setSaving] = useState(false);
  const [backupInspectSummary, setBackupInspectSummary] = useState<string | null>(null);

  const handleSaveSettings = async () => {
    setSaving(true);
    try {
      await updateUserSettings(profile.uid, {
        displayName,
        customBaseUrl,
        theme,
        defaultAppearance,
      });
      onProfileSaved({
        displayName: displayName.trim() || profile.displayName,
        customBaseUrl: customBaseUrl.trim().replace(/\/+$/, ''),
        theme,
        defaultAppearance,
      });
      onToast('success', 'Configurações e aparência padrão salvas no Firestore.');
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Erro ao salvar configurações.');
    } finally {
      setSaving(false);
    }
  };

  const handleExportBackup = async () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      platform: 'QR CODE DINÂMICO',
      version: 1,
      account: {
        displayName: profile.displayName,
        email: profile.email,
        theme,
        customBaseUrl: profile.customBaseUrl,
        defaultAppearance: profile.defaultAppearance,
      },
      qrCodes: qrCodes.map((q) => ({
        ...q,
        createdAt: q.createdAt?.toISOString() || null,
        updatedAt: q.updatedAt?.toISOString() || null,
        lastScannedAt: q.lastScannedAt?.toISOString() || null,
      })),
      logos: logos.map((l) => ({
        ...l,
        createdAt: l.createdAt?.toISOString() || null,
        updatedAt: l.updatedAt?.toISOString() || null,
      })),
      redirectHistory: redirectHistory.map((h) => ({
        ...h,
        changedAt: h.changedAt?.toISOString() || null,
      })),
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    triggerBlobDownload(blob, `backup-qr-code-dinamico-${new Date().toISOString().slice(0, 10)}.json`);
    await logBackupAction(
      profile.uid,
      'Backup exportado',
      `${qrCodes.length} QR Code(s) e ${logos.length} logotipo(s) exportados em JSON.`
    ).catch(() => {});
    onToast('success', 'Backup completo em JSON baixado com sucesso.');
  };

  const handleInspectBackupFile = async (file: File | null) => {
    if (!file) return;
    try {
      const text = await file.text();
      const data = JSON.parse(text) as {
        platform?: string;
        exportedAt?: string;
        qrCodes?: unknown[];
        logos?: unknown[];
        account?: { defaultAppearance?: QrAppearance; customBaseUrl?: string };
      };
      if (data.platform !== 'QR CODE DINÂMICO') {
        onToast('error', 'Arquivo inválido: não é um backup exportado pelo QR CODE DINÂMICO.');
        return;
      }

      if (data.account?.defaultAppearance) {
        setDefaultAppearance(sanitizeAppearance(data.account.defaultAppearance, 'reinforced'));
      }
      if (typeof data.account?.customBaseUrl === 'string') {
        setCustomBaseUrl(data.account.customBaseUrl);
      }

      setBackupInspectSummary(
        `Backup validado (${data.exportedAt ? formatDateTimeBr(new Date(data.exportedAt)) : 'data indisponível'}): ${data.qrCodes?.length || 0} QR Code(s) e ${data.logos?.length || 0} logotipo(s). Preferências visuais carregadas para salvar.`
      );
      await logBackupAction(
        profile.uid,
        'Backup verificado',
        `Arquivo ${file.name} validado (${data.qrCodes?.length || 0} QR Codes).`
      ).catch(() => {});
      onToast('success', 'Arquivo de backup validado e preferências restauradas no formulário.');
    } catch {
      onToast('error', 'Não foi possível ler o arquivo JSON de backup.');
    }
  };

  return (
    <div className="space-y-8 max-w-6xl">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#0F1117] dark:text-white">
            Configurações
          </h1>
          <p className="text-sm text-[#667085] dark:text-[#8E95A5] mt-1">
            Gerencie dados da conta, tema, aparência padrão dos novos QR Codes, domínio permanente e backups.
          </p>
        </div>

        <button
          type="button"
          disabled={saving}
          onClick={handleSaveSettings}
          className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg text-sm font-semibold text-white bg-[#1060F0] hover:bg-[#0D50CE] disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Save className="w-4 h-4" />
          {saving ? 'Salvando...' : 'Salvar configurações'}
        </button>
      </div>

      {/* Account, Security & Theme */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="p-6 rounded-xl bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E] space-y-4">
          <div className="flex items-center gap-2">
            <Shield className="w-4 h-4 text-[#1060F0]" />
            <h2 className="text-base font-semibold text-[#0F1117] dark:text-white">
              Dados da conta e acesso
            </h2>
          </div>

          <div className="space-y-3">
            <div>
              <label
                htmlFor="settings-name"
                className="block text-xs font-medium text-[#475467] dark:text-[#A1A7B8] mb-1"
              >
                Nome de exibição
              </label>
              <input
                id="settings-name"
                type="text"
                maxLength={120}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                className="w-full px-3.5 py-2 rounded-lg border border-[#D0D5DD] dark:border-[#2A2D38] bg-white dark:bg-[#16181F] text-sm text-[#0F1117] dark:text-white"
              />
            </div>

            <div>
              <span className="block text-xs font-medium text-[#475467] dark:text-[#A1A7B8] mb-1">
                E-mail autenticado (Firebase Auth)
              </span>
              <p className="px-3.5 py-2 rounded-lg bg-[#F8F9FB] dark:bg-[#16181F] border border-[#E4E7EC] dark:border-[#23252E] text-sm font-mono text-[#475467] dark:text-[#A1A7B8]">
                {profile.email}
              </p>
            </div>

            <div className="p-3.5 rounded-lg bg-[#F8F9FB] dark:bg-[#16181F] border border-[#E4E7EC] dark:border-[#23252E] text-xs text-[#667085] dark:text-[#8E95A5] leading-relaxed">
              <strong className="text-[#0F1117] dark:text-white block mb-0.5">
                Alteração de senha e segurança
              </strong>
              Sua conta utiliza autenticação federada Google via Firebase Authentication. Para
              alterar sua senha ou gerenciar verificação em duas etapas, utilize as configurações de
              segurança da sua conta Google.
            </div>
          </div>
        </section>

        {/* Theme + Domain Configuration */}
        <section className="p-6 rounded-xl bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E] space-y-5">
          <div className="space-y-3">
            <h2 className="text-base font-semibold text-[#0F1117] dark:text-white">
              Preferência de tema
            </h2>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => onThemeChange('light')}
                className={`flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg border text-sm font-medium transition-colors ${
                  theme === 'light'
                    ? 'border-[#1060F0] bg-[#1060F0]/8 text-[#1060F0]'
                    : 'border-[#E4E7EC] dark:border-[#2A2D38] text-[#475467] dark:text-[#A1A7B8]'
                }`}
              >
                <Sun className="w-4 h-4" />
                Tema claro
              </button>
              <button
                type="button"
                onClick={() => onThemeChange('dark')}
                className={`flex items-center justify-center gap-2 py-2.5 px-4 rounded-lg border text-sm font-medium transition-colors ${
                  theme === 'dark'
                    ? 'border-[#1060F0] bg-[#1060F0]/15 text-white'
                    : 'border-[#E4E7EC] dark:border-[#2A2D38] text-[#475467] dark:text-[#A1A7B8]'
                }`}
              >
                <Moon className="w-4 h-4" />
                Tema escuro
              </button>
            </div>
          </div>

          <div className="pt-4 border-t border-[#EAECF0] dark:border-[#23252E] space-y-2.5">
            <div className="flex items-center gap-2">
              <Globe className="w-4 h-4 text-[#6030D0]" />
              <h2 className="text-sm font-semibold text-[#0F1117] dark:text-white">
                Domínio próprio curto dos QR Codes
              </h2>
            </div>
            <label
              htmlFor="settings-domain"
              className="block text-xs text-[#667085] dark:text-[#8E95A5]"
            >
              Domínio próprio ou oficial da Vercel usado na geração dos QR Codes (padrão{' '}
              <code className="font-mono text-[#0F1117] dark:text-white">
                https://clique-aqui-agora.vercel.app/q/qr1
              </code>
              )
            </label>
            <input
              id="settings-domain"
              type="url"
              value={customBaseUrl}
              onChange={(e) => setCustomBaseUrl(e.target.value)}
              placeholder="https://qr.seudominio.com ou https://seu-projeto.vercel.app"
              className="w-full px-3.5 py-2 rounded-lg border border-[#D0D5DD] dark:border-[#2A2D38] bg-white dark:bg-[#16181F] text-sm font-mono text-[#0F1117] dark:text-white focus:outline-none focus:border-[#1060F0]"
            />
            {(() => {
              const activeDomain = (customBaseUrl.trim() || effectiveBaseUrl).replace(/\/+$/, '');
              const diag = analyzeQrBaseUrl(activeDomain, 'qr1');
              const sampleUrl = formatPermanentQrUrl(activeDomain, 'qr1');
              const statusLabel = diag.isCustomDomain
                ? 'Domínio próprio ativo'
                : diag.isOfficialVercelDomain
                  ? 'Domínio oficial Vercel (temporário)'
                  : diag.isAiStudioPreview
                    ? 'Preview AI Studio (não imprimir)'
                    : 'Domínio temporário';
              const statusColor = diag.isCustomDomain
                ? 'text-emerald-700 dark:text-emerald-400'
                : diag.isOfficialVercelDomain
                  ? 'text-[#1060F0] dark:text-[#60A5FA]'
                  : diag.isAiStudioPreview
                    ? 'text-red-600 dark:text-red-400'
                    : 'text-amber-700 dark:text-amber-400';

              return (
                <div className="p-3 rounded-lg bg-[#F8F9FB] dark:bg-[#16181F] border border-[#E4E7EC] dark:border-[#23252E] space-y-1.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[#667085] dark:text-[#8E95A5]">
                      Exemplo gravado no QR Code:
                    </span>
                    <span className={`font-semibold ${statusColor}`}>{statusLabel}</span>
                  </div>
                  <code className="block font-mono font-semibold text-[#1060F0] break-all">
                    {sampleUrl}
                  </code>
                  {diag.recommendation && (
                    <p
                      className={`text-[11px] leading-relaxed pt-1 ${
                        diag.isAiStudioPreview
                          ? 'text-red-700 dark:text-red-300'
                          : diag.isOfficialVercelDomain
                            ? 'text-[#475467] dark:text-[#A1A7B8]'
                            : 'text-amber-800 dark:text-amber-300'
                      }`}
                    >
                      {diag.recommendation}
                    </p>
                  )}
                </div>
              );
            })()}
            <p className="text-[11px] text-[#667085] dark:text-[#8E95A5]">
              Na produção (Vercel), enquanto não houver domínio próprio, o sistema usa
              automaticamente o domínio oficial da Vercel. Quando tiver domínio próprio, defina-o
              aqui e na variável <code className="font-mono">PUBLIC_QR_BASE_URL</code> (consulte{' '}
              <code className="font-mono">DEPLOY_VERCEL.md</code>).
            </p>
          </div>
        </section>
      </div>

      {/* Default QR Appearance (Auto-saved preference editor) */}
      <section className="p-6 rounded-xl bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E] space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-[#0F1117] dark:text-white">
              Aparência padrão dos próximos QR Codes
            </h2>
            <p className="text-xs text-[#667085] dark:text-[#8E95A5] mt-0.5">
              Carregada automaticamente ao abrir o assistente de criação. Alterar este padrão não modifica QR Codes já existentes.
            </p>
          </div>
          <button
            type="button"
            onClick={onNavigateLogos}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E4E7EC] dark:border-[#2A2D38] text-xs font-medium text-[#0F1117] dark:text-white hover:bg-[#F2F4F7] dark:hover:bg-[#1C1E26]"
          >
            <ImageIcon className="w-3.5 h-3.5 text-[#1060F0]" />
            Gerenciar biblioteca de logotipos ({logos.length})
          </button>
        </div>

        <QrAppearanceEditor
          value={defaultAppearance}
          onChange={setDefaultAppearance}
          previewUrl={formatPermanentQrUrl(
            (customBaseUrl.trim() || effectiveBaseUrl).replace(/\/+$/, ''),
            'qr1'
          )}
          logos={logos}
          onNavigateToLogos={onNavigateLogos}
        />
      </section>

      {/* Infrastructure & Backup */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <section className="p-6 rounded-xl bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E] space-y-4">
          <div className="flex items-center gap-2">
            <Server className="w-4 h-4 text-[#1060F0]" />
            <h2 className="text-base font-semibold text-[#0F1117] dark:text-white">
              Informações de infraestrutura
            </h2>
          </div>

          <dl className="divide-y divide-[#EAECF0] dark:divide-[#23252E] text-xs">
            <div className="py-2.5 flex justify-between gap-2">
              <dt className="text-[#667085] dark:text-[#8E95A5]">Projeto Firebase</dt>
              <dd className="font-mono text-[#0F1117] dark:text-white">
                {infraConfig?.firebaseProjectId || 'Conectado'}
              </dd>
            </div>
            <div className="py-2.5 flex justify-between gap-2">
              <dt className="text-[#667085] dark:text-[#8E95A5]">Banco Firestore</dt>
              <dd className="font-mono text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {infraConfig?.firestoreDatabaseId || 'Ativo'}
              </dd>
            </div>
            <div className="py-2.5 flex justify-between gap-2">
              <dt className="text-[#667085] dark:text-[#8E95A5]">Armazenamento Cloudinary</dt>
              <dd className="font-mono">
                {infraConfig?.cloudinaryConfigured ? (
                  <span className="text-emerald-700 dark:text-emerald-400 inline-flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Conectado ({infraConfig.cloudinaryCloudName})
                  </span>
                ) : (
                  <span className="text-amber-700 dark:text-amber-400 inline-flex items-center gap-1">
                    <AlertTriangle className="w-3.5 h-3.5" />
                    Pendente de variáveis CLOUDINARY_*
                  </span>
                )}
              </dd>
            </div>
            <div className="py-2.5 flex justify-between gap-2">
              <dt className="text-[#667085] dark:text-[#8E95A5]">Redirecionamento público</dt>
              <dd className="font-mono text-[#0F1117] dark:text-white">HTTP 307 · no-store</dd>
            </div>
          </dl>
        </section>

        <section className="p-6 rounded-xl bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E] space-y-4">
          <h2 className="text-base font-semibold text-[#0F1117] dark:text-white">
            Backup e recuperação
          </h2>
          <p className="text-xs text-[#667085] dark:text-[#8E95A5] leading-relaxed">
            Exporte todos os seus QR Codes, histórico de destinos, referências de logotipos e
            preferências em um arquivo JSON estruturado para auditoria ou recuperação.
          </p>

          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={handleExportBackup}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold text-white bg-[#1060F0] hover:bg-[#0D50CE]"
            >
              <Download className="w-4 h-4" />
              Exportar backup JSON
            </button>

            <label className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-medium border border-[#E4E7EC] dark:border-[#2A2D38] text-[#0F1117] dark:text-white hover:bg-[#F2F4F7] dark:hover:bg-[#1C1E26] cursor-pointer">
              <Upload className="w-4 h-4" />
              Validar / Restaurar preferências JSON
              <input
                type="file"
                accept=".json,application/json"
                onChange={(e) => void handleInspectBackupFile(e.target.files?.[0] || null)}
                className="hidden"
              />
            </label>
          </div>

          {backupInspectSummary && (
            <p className="text-xs text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/30 p-3 rounded-lg">
              {backupInspectSummary}
            </p>
          )}
        </section>
      </div>

      {/* Full Activity History */}
      <section className="p-6 rounded-xl bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E] space-y-4">
        <div className="flex items-center gap-2">
          <History className="w-4 h-4 text-[#C000C0]" />
          <h2 className="text-base font-semibold text-[#0F1117] dark:text-white">
            Histórico completo de atividades
          </h2>
        </div>

        {activityLogs.length === 0 ? (
          <p className="text-xs text-[#667085] dark:text-[#8E95A5] py-6 text-center">
            Nenhuma atividade administrativa registrada ainda.
          </p>
        ) : (
          <ul className="divide-y divide-[#EAECF0] dark:divide-[#23252E] text-xs">
            {activityLogs.slice(0, 30).map((log) => (
              <li key={log.id} className="py-3 flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <span className="font-semibold text-[#0F1117] dark:text-white">{log.action}</span>
                  <span className="text-[#667085] dark:text-[#8E95A5]"> · {log.entityName}</span>
                  <p className="text-[#667085] dark:text-[#8E95A5] mt-0.5">{log.details}</p>
                </div>
                <span className="font-mono tabular-nums text-[#667085] shrink-0">
                  {formatDateTimeBr(log.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

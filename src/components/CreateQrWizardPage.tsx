import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  ShieldCheck,
  AlertCircle,
  AlertTriangle,
  Globe,
} from 'lucide-react';
import type {
  LogoAsset,
  QrAppearance,
  QrCodeRecord,
  ReadabilityResult,
} from '../types';
import {
  analyzeQrBaseUrl,
  formatPermanentQrUrl,
  getModuleThicknessSpec,
  sanitizeAppearance,
  validateTargetUrl,
} from '../utils/validation';
import { createDynamicQrCode } from '../services/firestoreService';
import { QrAppearanceEditor } from './QrAppearanceEditor';
import { QrPreviewCanvas } from './QrPreviewCanvas';
import { ExportQrModal } from './ExportQrModal';

interface CreateQrWizardPageProps {
  ownerId: string;
  baseUrl: string;
  defaultAppearance: QrAppearance;
  initialAppearanceOverride: QrAppearance | null;
  onClearAppearanceOverride: () => void;
  logos: LogoAsset[];
  onNavigateToLogos: () => void;
  onNavigateToList: () => void;
  onNavigateToSettings?: () => void;
  onToast: (type: 'success' | 'error' | 'warning', message: string) => void;
}

const STEPS = [
  { num: 1, title: 'Identificação' },
  { num: 2, title: 'Link de destino' },
  { num: 3, title: 'Personalização' },
  { num: 4, title: 'Pré-visualização' },
  { num: 5, title: 'Geração' },
];

export function CreateQrWizardPage({
  ownerId,
  baseUrl,
  defaultAppearance,
  initialAppearanceOverride,
  onClearAppearanceOverride,
  logos,
  onNavigateToLogos,
  onNavigateToList,
  onNavigateToSettings,
  onToast,
}: CreateQrWizardPageProps) {
  const [step, setStep] = useState(1);

  // Step 1: Identification
  const [name, setName] = useState('');
  const [internalCode, setInternalCode] = useState('');
  const [category, setCategory] = useState('');
  const [description, setDescription] = useState('');

  // Step 2: Destination URL
  const [targetUrl, setTargetUrl] = useState('');
  const [configureLater, setConfigureLater] = useState(false);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);

  // Step 3: Appearance (automatically loads last saved user preference or duplicated style!)
  const [appearance, setAppearance] = useState<QrAppearance>(() =>
    sanitizeAppearance(initialAppearanceOverride || defaultAppearance)
  );
  const [readability, setReadability] = useState<ReadabilityResult | null>(null);

  // Step 5: Generated result
  const [creating, setCreating] = useState(false);
  const [createdQr, setCreatedQr] = useState<QrCodeRecord | null>(null);
  const [showExportModal, setShowExportModal] = useState(false);

  useEffect(() => {
    if (initialAppearanceOverride) {
      setAppearance(sanitizeAppearance(initialAppearanceOverride));
      onClearAppearanceOverride();
    }
  }, [initialAppearanceOverride, onClearAppearanceOverride]);

  const previewUrl = formatPermanentQrUrl(baseUrl, createdQr?.slug || 'aB3x9');
  const domainDiag = analyzeQrBaseUrl(baseUrl, 'aB3x9');

  const validateStep1 = (): boolean => {
    if (!name.trim()) {
      setNameError('Informe o nome do produto ou item físico.');
      return false;
    }
    setNameError(null);
    return true;
  };

  const validateStep2 = (): boolean => {
    if (configureLater) {
      setUrlError(null);
      return true;
    }
    const res = validateTargetUrl(targetUrl, false);
    if (!res.valid) {
      setUrlError(res.error || 'Informe uma URL HTTP ou HTTPS válida.');
      return false;
    }
    setUrlError(null);
    setTargetUrl(res.normalized);
    return true;
  };

  const handleNext = () => {
    if (step === 1 && !validateStep1()) return;
    if (step === 2 && !validateStep2()) return;
    if (step === 3 && readability && !readability.readable) {
      onToast(
        'warning',
        'A configuração visual atual falhou no teste de leitura (jsQR). Ajuste a espessura dos módulos, o contraste ou o tamanho da logo antes de prosseguir.'
      );
      return;
    }
    setStep((s) => Math.min(4, s + 1));
  };

  const handleGenerate = async () => {
    if (!validateStep1() || !validateStep2()) {
      setStep(1);
      return;
    }
    setCreating(true);
    try {
      const cleanApp = sanitizeAppearance(appearance);
      const finalTarget = configureLater ? '' : validateTargetUrl(targetUrl, true).normalized;
      const { id, slug } = await createDynamicQrCode({
        ownerId,
        name: name.trim(),
        internalCode: internalCode.trim(),
        category: category.trim(),
        description: description.trim(),
        targetUrl: finalTarget,
        appearance: cleanApp,
      });

      setCreatedQr({
        id,
        ownerId,
        name: name.trim(),
        internalCode: internalCode.trim(),
        category: category.trim(),
        description: description.trim(),
        slug,
        targetUrl: finalTarget,
        status: 'active',
        appearance: cleanApp,
        scanCount: 0,
        lastScannedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      setStep(5);
      onToast(
        'success',
        'QR Code dinâmico criado no Firestore e aparência salva como padrão para os próximos códigos.'
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Erro ao criar QR Code.');
    } finally {
      setCreating(false);
    }
  };

  const handleCopyPermanent = async () => {
    if (!createdQr) return;
    const url = formatPermanentQrUrl(baseUrl, createdQr.slug);
    await navigator.clipboard.writeText(url);
    onToast('success', 'Endereço permanente copiado para a área de transferência.');
  };

  const handleResetWizard = () => {
    setStep(1);
    setName('');
    setInternalCode('');
    setCategory('');
    setDescription('');
    setTargetUrl('');
    setConfigureLater(false);
    setCreatedQr(null);
    // Keeps current appearance automatically as the newly saved user preference!
  };

  return (
    <div className="space-y-6 max-w-6xl">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[#0F1117] dark:text-white">
          Criar QR Code dinâmico
        </h1>
        <p className="text-sm text-[#667085] dark:text-[#8E95A5] mt-1">
          O QR Code armazenará apenas o endereço permanente exclusivo. Você poderá alterar o link
          de destino a qualquer momento sem reimprimir o material.
        </p>
      </div>

      {/* Stepper */}
      <ol
        aria-label="Etapas de criação"
        className="grid grid-cols-2 sm:grid-cols-5 gap-2 p-1.5 rounded-xl bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E]"
      >
        {STEPS.map((s) => {
          const isCurrent = step === s.num;
          const isDone = step > s.num;
          return (
            <li
              key={s.num}
              className={`flex items-center gap-2 px-3 py-2 rounded-lg text-xs font-medium transition-colors ${
                isCurrent
                  ? 'bg-[#1060F0] text-white'
                  : isDone
                    ? 'text-emerald-700 dark:text-emerald-400 bg-emerald-50/70 dark:bg-emerald-950/30'
                    : 'text-[#667085] dark:text-[#8E95A5]'
              }`}
            >
              <span className="font-mono font-bold tabular-nums">{s.num}.</span>
              <span className="truncate">{s.title}</span>
            </li>
          );
        })}
      </ol>

      {/* Main Step Card */}
      <div className="p-6 sm:p-8 rounded-xl bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E]">
        {/* STEP 1: IDENTIFICATION */}
        {step === 1 && (
          <div className="max-w-2xl space-y-5">
            <div>
              <h2 className="text-lg font-semibold text-[#0F1117] dark:text-white">
                Etapa 1 — Identificação do produto
              </h2>
              <p className="text-xs text-[#667085] dark:text-[#8E95A5] mt-1">
                Defina como este QR Code será identificado no painel e nos arquivos exportados.
              </p>
            </div>

            <div className="space-y-4">
              <div>
                <label
                  htmlFor="qr-name"
                  className="block text-sm font-medium text-[#0F1117] dark:text-white mb-1.5"
                >
                  Nome do produto *
                </label>
                <input
                  id="qr-name"
                  type="text"
                  required
                  maxLength={140}
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (nameError) setNameError(null);
                  }}
                  placeholder="Ex.: Embalagem Café Especial 500g — Linha Ouro"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-[#D0D5DD] dark:border-[#2A2D38] bg-white dark:bg-[#16181F] text-sm text-[#0F1117] dark:text-white focus:outline-none focus:border-[#1060F0]"
                />
                {nameError && (
                  <p role="alert" className="text-xs text-red-600 dark:text-red-400 mt-1.5">
                    {nameError}
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label
                    htmlFor="qr-code"
                    className="block text-sm font-medium text-[#0F1117] dark:text-white mb-1.5"
                  >
                    Código interno (opcional)
                  </label>
                  <input
                    id="qr-code"
                    type="text"
                    maxLength={64}
                    value={internalCode}
                    onChange={(e) => setInternalCode(e.target.value)}
                    placeholder="Ex.: SKU-2026-041"
                    className="w-full px-3.5 py-2.5 rounded-lg border border-[#D0D5DD] dark:border-[#2A2D38] bg-white dark:bg-[#16181F] text-sm font-mono text-[#0F1117] dark:text-white focus:outline-none focus:border-[#1060F0]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="qr-category"
                    className="block text-sm font-medium text-[#0F1117] dark:text-white mb-1.5"
                  >
                    Categoria (opcional)
                  </label>
                  <input
                    id="qr-category"
                    type="text"
                    maxLength={80}
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    placeholder="Ex.: Embalagens, Etiquetas, Catálogos"
                    className="w-full px-3.5 py-2.5 rounded-lg border border-[#D0D5DD] dark:border-[#2A2D38] bg-white dark:bg-[#16181F] text-sm text-[#0F1117] dark:text-white focus:outline-none focus:border-[#1060F0]"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="qr-desc"
                  className="block text-sm font-medium text-[#0F1117] dark:text-white mb-1.5"
                >
                  Descrição (opcional)
                </label>
                <textarea
                  id="qr-desc"
                  rows={3}
                  maxLength={500}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Anotações sobre lote, gráfica, campanha ou aplicação física do QR Code."
                  className="w-full px-3.5 py-2.5 rounded-lg border border-[#D0D5DD] dark:border-[#2A2D38] bg-white dark:bg-[#16181F] text-sm text-[#0F1117] dark:text-white focus:outline-none focus:border-[#1060F0]"
                />
              </div>
            </div>
          </div>
        )}

        {/* STEP 2: DESTINATION URL */}
        {step === 2 && (
          <div className="max-w-2xl space-y-6">
            <div className="space-y-4">
              <div>
                <h2 className="text-lg font-semibold text-[#0F1117] dark:text-white">
                  Etapa 2 — Link de destino
                </h2>
                <p className="text-xs text-[#667085] dark:text-[#8E95A5] mt-1">
                  Informe qualquer URL HTTP ou HTTPS válida (site, loja, WhatsApp, PDF hospedado ou
                  catálogo). Ao escanear um QR Code ativo, o endpoint permanente responde
                  imediatamente com redirecionamento HTTP 307 direto para esta URL.
                </p>
              </div>

              <div>
                <label
                  htmlFor="qr-target-url"
                  className="block text-sm font-medium text-[#0F1117] dark:text-white mb-1.5"
                >
                  URL de destino atual
                </label>
                <input
                  id="qr-target-url"
                  type="url"
                  disabled={configureLater}
                  value={targetUrl}
                  onChange={(e) => {
                    setTargetUrl(e.target.value);
                    if (urlError) setUrlError(null);
                  }}
                  placeholder="https://seusite.com.br/produto"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-[#D0D5DD] dark:border-[#2A2D38] bg-white dark:bg-[#16181F] text-sm font-mono text-[#0F1117] dark:text-white focus:outline-none focus:border-[#1060F0] disabled:opacity-50"
                />
                {urlError && (
                  <div
                    role="alert"
                    className="flex items-start gap-2 text-xs text-red-600 dark:text-red-400 mt-2"
                  >
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{urlError}</span>
                  </div>
                )}
              </div>

              <label className="inline-flex items-center gap-2.5 text-sm text-[#475467] dark:text-[#A1A7B8] cursor-pointer">
                <input
                  type="checkbox"
                  checked={configureLater}
                  onChange={(e) => {
                    setConfigureLater(e.target.checked);
                    if (e.target.checked) setUrlError(null);
                  }}
                  className="w-4 h-4 accent-[#1060F0]"
                />
                <span>Criar agora sem link de destino e configurar depois</span>
              </label>
            </div>

            <div className="p-4 rounded-xl bg-[#F8F9FB] dark:bg-[#16181F] border border-[#E4E7EC] dark:border-[#23252E] space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#0F1117] dark:text-white">
                <Globe className="w-4 h-4 text-[#1060F0] shrink-0" />
                <span>Endereço curto permanente e redirecionamento direto</span>
              </div>

              <div className="px-3 py-2 rounded-lg bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E]">
                <code className="text-xs font-mono font-semibold text-[#1060F0] break-all">
                  {formatPermanentQrUrl(baseUrl, 'aB3x9')}
                </code>
              </div>

              <p className="text-xs text-[#667085] dark:text-[#8E95A5] leading-relaxed">
                QR Code ativo: redirecionamento HTTP 307 direto em um único salto no servidor (sem
                página intermediária, sem JavaScript e sem cache). QR Code desativado ou sem
                destino: resposta HTTP 404 Not Found sem redirecionamento e sem expor URLs anteriores.
              </p>

              {domainDiag.recommendation && (
                <div
                  className={`flex items-start gap-2.5 p-3 rounded-lg border text-xs ${
                    domainDiag.isAiStudioPreview
                      ? 'bg-red-50 dark:bg-red-950/30 border-red-200 dark:border-red-800/60 text-red-900 dark:text-red-200'
                      : domainDiag.isOfficialVercelDomain
                        ? 'bg-blue-50 dark:bg-blue-950/30 border-blue-200 dark:border-blue-800/60 text-blue-900 dark:text-blue-200'
                        : 'bg-amber-50 dark:bg-amber-950/30 border-amber-200 dark:border-amber-800/60 text-amber-900 dark:text-amber-200'
                  }`}
                >
                  <AlertTriangle
                    className={`w-4 h-4 shrink-0 mt-0.5 ${
                      domainDiag.isAiStudioPreview
                        ? 'text-red-600 dark:text-red-400'
                        : domainDiag.isOfficialVercelDomain
                          ? 'text-[#1060F0] dark:text-[#60A5FA]'
                          : 'text-amber-600 dark:text-amber-400'
                    }`}
                  />
                  <div className="space-y-2">
                    <p className="leading-relaxed">{domainDiag.recommendation}</p>
                    {onNavigateToSettings && (
                      <button
                        type="button"
                        onClick={onNavigateToSettings}
                        className="inline-flex items-center gap-1.5 font-semibold text-[#1060F0] dark:text-[#60A5FA] hover:underline cursor-pointer"
                      >
                        {domainDiag.isAiStudioPreview
                          ? 'Definir domínio da Vercel ou domínio próprio'
                          : 'Configurar domínio próprio'}
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* STEP 3: APPEARANCE EDITOR */}
        {step === 3 && (
          <div className="space-y-4">
            <div>
              <h2 className="text-lg font-semibold text-[#0F1117] dark:text-white">
                Etapa 3 — Personalização visual
              </h2>
              <p className="text-xs text-[#667085] dark:text-[#8E95A5] mt-1">
                Suas últimas preferências visuais foram carregadas automaticamente. Ao confirmar a
                criação, esta aparência passa a ser o novo padrão para os próximos QR Codes.
              </p>
            </div>

            <QrAppearanceEditor
              value={appearance}
              onChange={setAppearance}
              previewUrl={previewUrl}
              logos={logos}
              onNavigateToLogos={onNavigateToLogos}
              onReadabilityChange={setReadability}
            />
          </div>
        )}

        {/* STEP 4: ENLARGED PREVIEW */}
        {step === 4 && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-6 flex flex-col items-center justify-center p-6 rounded-xl bg-[#F8F9FB] dark:bg-[#16181F] border border-[#E4E7EC] dark:border-[#23252E]">
              <QrPreviewCanvas
                content={previewUrl}
                appearance={appearance}
                size={310}
                showReadabilityBadge
                onReadabilityChange={setReadability}
              />
            </div>

            <div className="lg:col-span-6 space-y-5">
              <div>
                <h2 className="text-lg font-semibold text-[#0F1117] dark:text-white">
                  Etapa 4 — Conferência final antes da geração
                </h2>
                <p className="text-xs text-[#667085] dark:text-[#8E95A5] mt-1">
                  Verifique todos os detalhes. Após confirmar, o identificador permanente{' '}
                  <span className="font-mono">/q/slug</span> será gerado no Firestore e não poderá ser alterado.
                </p>
              </div>

              <dl className="divide-y divide-[#EAECF0] dark:divide-[#23252E] text-sm">
                <div className="py-2.5 flex justify-between gap-4">
                  <dt className="text-[#667085] dark:text-[#8E95A5]">Produto</dt>
                  <dd className="font-semibold text-[#0F1117] dark:text-white text-right">{name}</dd>
                </div>
                {internalCode && (
                  <div className="py-2.5 flex justify-between gap-4">
                    <dt className="text-[#667085] dark:text-[#8E95A5]">Código interno</dt>
                    <dd className="font-mono text-[#0F1117] dark:text-white">{internalCode}</dd>
                  </div>
                )}
                {category && (
                  <div className="py-2.5 flex justify-between gap-4">
                    <dt className="text-[#667085] dark:text-[#8E95A5]">Categoria</dt>
                    <dd className="text-[#0F1117] dark:text-white">{category}</dd>
                  </div>
                )}
                <div className="py-2.5 flex justify-between gap-4">
                  <dt className="text-[#667085] dark:text-[#8E95A5]">Link de destino</dt>
                  <dd className="font-mono text-xs text-[#1060F0] truncate max-w-[280px] text-right">
                    {configureLater ? 'Sem destino configurado' : targetUrl}
                  </dd>
                </div>
                <div className="py-2.5 flex justify-between gap-4">
                  <dt className="text-[#667085] dark:text-[#8E95A5]">Redirecionamento</dt>
                  <dd className="text-[#0F1117] dark:text-white text-right">
                    HTTP 307 direto (sem cache)
                  </dd>
                </div>
                <div className="py-2.5 flex justify-between gap-4">
                  <dt className="text-[#667085] dark:text-[#8E95A5]">Modelo visual</dt>
                  <dd className="text-[#0F1117] dark:text-white">
                    {appearance.model === 'rounded_corners'
                      ? 'Cantos arredondados (interior clássico)'
                      : 'Clássico'}
                  </dd>
                </div>
                <div className="py-2.5 flex justify-between gap-4">
                  <dt className="text-[#667085] dark:text-[#8E95A5]">Espessura dos módulos</dt>
                  <dd className="text-[#0F1117] dark:text-white font-medium">
                    {getModuleThicknessSpec(appearance.moduleThickness).label}
                  </dd>
                </div>
                <div className="py-2.5 flex justify-between gap-4">
                  <dt className="text-[#667085] dark:text-[#8E95A5]">Correção / Margem</dt>
                  <dd className="font-mono text-[#0F1117] dark:text-white">
                    Nível {appearance.logoUrl ? 'H' : appearance.errorCorrection} · {appearance.marginModules} módulos
                  </dd>
                </div>
              </dl>

              <div className="flex items-start gap-2.5 p-3.5 rounded-lg bg-[#1060F0]/5 dark:bg-[#1060F0]/12 text-xs text-[#0F1117] dark:text-[#D0D5DD]">
                <ShieldCheck className="w-4 h-4 text-[#1060F0] shrink-0 mt-0.5" />
                <span>
                  O QR Code conterá apenas o endereço permanente curto{' '}
                  <code className="font-mono text-[#1060F0]">{previewUrl}</code> (sem parâmetros ou
                  tokens internos). Quando ativo, redireciona via HTTP 307 diretamente para o
                  destino; quando desativado, retorna HTTP 404 sem redirecionamento.
                </span>
              </div>
            </div>
          </div>
        )}

        {/* STEP 5: GENERATED & READY TO DOWNLOAD */}
        {step === 5 && createdQr && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
            <div className="lg:col-span-5 flex flex-col items-center p-6 rounded-xl bg-[#F8F9FB] dark:bg-[#16181F] border border-[#E4E7EC] dark:border-[#23252E]">
              <QrPreviewCanvas
                content={formatPermanentQrUrl(baseUrl, createdQr.slug)}
                appearance={createdQr.appearance}
                size={270}
                showReadabilityBadge
              />
            </div>

            <div className="lg:col-span-7 space-y-5">
              <div className="flex items-center gap-2.5 text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="w-5 h-5" />
                <span className="text-sm font-semibold">
                  QR Code dinâmico gerado e salvo no Firestore
                </span>
              </div>

              <h2 className="text-xl font-bold text-[#0F1117] dark:text-white">{createdQr.name}</h2>

              <div className="p-4 rounded-xl bg-[#F8F9FB] dark:bg-[#16181F] border border-[#E4E7EC] dark:border-[#23252E] space-y-2">
                <span className="text-xs font-medium text-[#667085] dark:text-[#8E95A5]">
                  Endereço permanente (conteúdo gravado no QR Code)
                </span>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <code className="text-sm font-mono font-semibold text-[#1060F0] break-all">
                    {formatPermanentQrUrl(baseUrl, createdQr.slug)}
                  </code>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleCopyPermanent}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E4E7EC] dark:border-[#2A2D38] text-xs font-medium text-[#0F1117] dark:text-white hover:bg-white dark:hover:bg-[#23252E]"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      Copiar
                    </button>
                    <a
                      href={formatPermanentQrUrl(baseUrl, createdQr.slug)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E4E7EC] dark:border-[#2A2D38] text-xs font-medium text-[#0F1117] dark:text-white hover:bg-white dark:hover:bg-[#23252E]"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Testar link
                    </a>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowExportModal(true)}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-semibold text-white bg-[#1060F0] hover:bg-[#0D50CE] transition-colors cursor-pointer"
                >
                  <Download className="w-4 h-4" />
                  Baixar arquivos (PNG, SVG, EPS, PDF)
                </button>
                <button
                  type="button"
                  onClick={handleResetWizard}
                  className="px-4 py-2.5 rounded-lg text-sm font-medium border border-[#E4E7EC] dark:border-[#2A2D38] text-[#0F1117] dark:text-white hover:bg-[#F2F4F7] dark:hover:bg-[#1C1E26] transition-colors"
                >
                  Criar outro QR Code
                </button>
                <button
                  type="button"
                  onClick={onNavigateToList}
                  className="px-4 py-2.5 rounded-lg text-sm font-medium text-[#6030D0] dark:text-[#9D7BFF] hover:underline"
                >
                  Ver Meus QR Codes
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Wizard Footer Navigation (Steps 1–4) */}
        {step < 5 && (
          <div className="mt-8 pt-5 border-t border-[#E4E7EC] dark:border-[#23252E] flex items-center justify-between gap-3">
            <button
              type="button"
              disabled={step === 1}
              onClick={() => setStep((s) => Math.max(1, s - 1))}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-medium text-[#475467] dark:text-[#A1A7B8] hover:bg-[#F2F4F7] dark:hover:bg-[#1C1E26] disabled:opacity-40 transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              Voltar
            </button>

            {step < 4 ? (
              <button
                type="button"
                onClick={handleNext}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-semibold text-white bg-[#1060F0] hover:bg-[#0D50CE] transition-colors cursor-pointer"
              >
                <span>Avançar</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                disabled={creating || (readability !== null && !readability.readable)}
                onClick={handleGenerate}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-semibold text-white bg-[#1060F0] hover:bg-[#0D50CE] disabled:opacity-50 transition-colors cursor-pointer"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>{creating ? 'Salvando no Firestore...' : 'Confirmar e gerar QR Code'}</span>
              </button>
            )}
          </div>
        )}
      </div>

      {showExportModal && createdQr && (
        <ExportQrModal
          qr={createdQr}
          baseUrl={baseUrl}
          onClose={() => setShowExportModal(false)}
          onExported={(fmt) => onToast('success', `Arquivo ${fmt} baixado com sucesso.`)}
        />
      )}
    </div>
  );
}

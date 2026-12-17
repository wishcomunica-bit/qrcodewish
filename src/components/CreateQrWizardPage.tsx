import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  ShieldCheck,
  AlertTriangle,
  Globe,
  Info,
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
} from '../utils/validation';
import {
  VERCEL_DESTINATION_NOTICE,
  buildVercelRedirectSnippet,
  getAvailableVercelQrSlots,
  getNextSequentialQrSlot,
  getVercelQrDestination,
  isSlugConfiguredInVercel,
} from '../utils/vercelQrCatalog';
import { createDynamicQrCode } from '../services/firestoreService';
import { QrAppearanceEditor } from './QrAppearanceEditor';
import { QrPreviewCanvas } from './QrPreviewCanvas';
import { ExportQrModal } from './ExportQrModal';

interface CreateQrWizardPageProps {
  ownerId: string;
  baseUrl: string;
  existingSlugs: string[];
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
  { num: 2, title: 'Código e destino' },
  { num: 3, title: 'Personalização' },
  { num: 4, title: 'Pré-visualização' },
  { num: 5, title: 'Geração' },
];

export function CreateQrWizardPage({
  ownerId,
  baseUrl,
  existingSlugs,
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

  // Step 2: Sequential Vercel slot (qr1..qr10 from vercel.json, then qr11, qr12...)
  const availableVercelSlots = useMemo(
    () => getAvailableVercelQrSlots(existingSlugs),
    [existingSlugs]
  );
  const nextSequentialSlot = useMemo(
    () => getNextSequentialQrSlot(existingSlugs),
    [existingSlugs]
  );
  const [selectedSlug, setSelectedSlug] = useState<string>(() => nextSequentialSlot.slug);
  const [nameError, setNameError] = useState<string | null>(null);

  // Keep selectedSlug synchronized with available slots when existingSlugs updates
  useEffect(() => {
    if (availableVercelSlots.length > 0) {
      const stillAvailable = availableVercelSlots.some((slot) => slot.slug === selectedSlug);
      if (!stillAvailable) {
        setSelectedSlug(availableVercelSlots[0].slug);
      }
    } else if (selectedSlug !== nextSequentialSlot.slug) {
      setSelectedSlug(nextSequentialSlot.slug);
    }
  }, [availableVercelSlots, nextSequentialSlot.slug, selectedSlug]);

  const activeSlot = useMemo(() => {
    const matched = availableVercelSlots.find((slot) => slot.slug === selectedSlug);
    return matched || nextSequentialSlot;
  }, [availableVercelSlots, selectedSlug, nextSequentialSlot]);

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

  const activeSlug = createdQr?.slug || activeSlot.slug;
  const previewUrl = formatPermanentQrUrl(baseUrl, activeSlug);
  const domainDiag = analyzeQrBaseUrl(baseUrl, activeSlug);

  const validateStep1 = (): boolean => {
    if (!name.trim()) {
      setNameError('Informe o nome do produto ou item físico.');
      return false;
    }
    setNameError(null);
    return true;
  };

  const handleNext = () => {
    if (step === 1 && !validateStep1()) return;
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
    if (!validateStep1()) {
      setStep(1);
      return;
    }
    setCreating(true);
    try {
      const cleanApp = sanitizeAppearance(appearance);
      const { id, slug, targetUrl: storedTarget } = await createDynamicQrCode({
        ownerId,
        name: name.trim(),
        internalCode: internalCode.trim(),
        category: category.trim(),
        description: description.trim(),
        preferredSlug: activeSlot.slug,
        existingSlugs,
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
        targetUrl: storedTarget,
        status: 'active',
        appearance: cleanApp,
        scanCount: 0,
        lastScannedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      });
      setStep(5);
      if (isSlugConfiguredInVercel(slug)) {
        onToast(
          'success',
          `QR Code /q/${slug} criado com sucesso e aparência salva como padrão para os próximos códigos.`
        );
      } else {
        onToast(
          'warning',
          `QR Code /q/${slug} criado. Adicione /q/${slug} no vercel.json e publique novamente antes de imprimir.`
        );
      }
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

  const handleCopySnippet = async (slug: string) => {
    await navigator.clipboard.writeText(buildVercelRedirectSnippet(slug));
    onToast('success', `Trecho do vercel.json para /q/${slug} copiado.`);
  };

  const handleResetWizard = () => {
    setStep(1);
    setName('');
    setInternalCode('');
    setCategory('');
    setDescription('');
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
          O QR Code utiliza os códigos sequenciais configurados no vercel.json (/q/qr1 até /q/qr10 e
          próximos na sequência), mantendo o redirecionamento direto pela Vercel.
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

        {/* STEP 2: SEQUENTIAL CODE & READ-ONLY VERCEL.JSON DESTINATION */}
        {step === 2 && (
          <div className="max-w-2xl space-y-6">
            <div className="space-y-4">
              <div>
                <h2 className="text-lg font-semibold text-[#0F1117] dark:text-white">
                  Etapa 2 — Código curto e destino (vercel.json)
                </h2>
                <p className="text-xs text-[#667085] dark:text-[#8E95A5] mt-1">
                  O redirecionamento é feito diretamente pela Vercel com os códigos sequenciais{' '}
                  <code className="font-mono">/q/qr1</code> até{' '}
                  <code className="font-mono">/q/qr10</code> (e próximos na sequência).
                </p>
              </div>

              {availableVercelSlots.length > 0 ? (
                <div>
                  <label
                    htmlFor="qr-slot-select"
                    className="block text-sm font-medium text-[#0F1117] dark:text-white mb-1.5"
                  >
                    Código curto disponível no vercel.json
                  </label>
                  <select
                    id="qr-slot-select"
                    value={activeSlot.slug}
                    onChange={(e) => setSelectedSlug(e.target.value)}
                    className="w-full px-3.5 py-2.5 rounded-lg border border-[#D0D5DD] dark:border-[#2A2D38] bg-white dark:bg-[#16181F] text-sm font-mono text-[#0F1117] dark:text-white focus:outline-none focus:border-[#1060F0]"
                  >
                    {availableVercelSlots.map((slot) => (
                      <option key={slot.slug} value={slot.slug}>
                        {slot.slug} ({slot.source}) — {slot.destination}
                      </option>
                    ))}
                  </select>
                </div>
              ) : (
                <div className="space-y-3">
                  <div>
                    <label
                      htmlFor="qr-slot-overflow"
                      className="block text-sm font-medium text-[#0F1117] dark:text-white mb-1.5"
                    >
                      Próximo código na sequência
                    </label>
                    <input
                      id="qr-slot-overflow"
                      type="text"
                      readOnly
                      disabled
                      value={`${activeSlot.slug} (${activeSlot.source})`}
                      className="w-full px-3.5 py-2.5 rounded-lg border border-[#D0D5DD] dark:border-[#2A2D38] bg-[#F8F9FB] dark:bg-[#16181F] text-sm font-mono text-[#0F1117] dark:text-white opacity-90"
                    />
                  </div>

                  <div
                    role="alert"
                    className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 space-y-3 text-xs text-amber-900 dark:text-amber-200"
                  >
                    <div className="flex items-start gap-2.5">
                      <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                      <div className="space-y-1">
                        <p className="font-semibold">
                          Atenção: adicione <code className="font-mono">{activeSlot.source}</code>{' '}
                          no vercel.json antes de imprimir
                        </p>
                        <p className="leading-relaxed">
                          Todos os 10 códigos pré-configurados no <code className="font-mono">vercel.json</code>{' '}
                          (qr1 até qr10) já foram utilizados. Este QR Code será criado como{' '}
                          <code className="font-mono font-semibold">{activeSlot.slug}</code>.
                          Inclua a entrada abaixo em <code className="font-mono">"redirects"</code>{' '}
                          no <code className="font-mono">vercel.json</code> e publique novamente
                          antes de imprimir.
                        </p>
                      </div>
                    </div>
                    <pre className="p-3 rounded-lg bg-white/90 dark:bg-[#111216] border border-amber-200/80 dark:border-amber-800/50 text-[11px] font-mono text-[#0F1117] dark:text-white overflow-x-auto">
                      {buildVercelRedirectSnippet(activeSlot.slug)}
                    </pre>
                    <button
                      type="button"
                      onClick={() => void handleCopySnippet(activeSlot.slug)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      Copiar trecho para o vercel.json
                    </button>
                  </div>
                </div>
              )}

              <div>
                <label
                  htmlFor="qr-target-readonly"
                  className="block text-sm font-medium text-[#0F1117] dark:text-white mb-1.5"
                >
                  Destino atual no vercel.json (somente consulta)
                </label>
                <input
                  id="qr-target-readonly"
                  type="text"
                  readOnly
                  disabled
                  value={
                    activeSlot.inVercelJson && activeSlot.destination
                      ? activeSlot.destination
                      : 'Ainda não cadastrado no vercel.json'
                  }
                  className="w-full px-3.5 py-2.5 rounded-lg border border-[#D0D5DD] dark:border-[#2A2D38] bg-[#F8F9FB] dark:bg-[#16181F] text-sm font-mono text-[#475467] dark:text-[#A1A7B8] cursor-not-allowed"
                />
                <p className="flex items-center gap-1.5 text-xs text-[#667085] dark:text-[#8E95A5] mt-2">
                  <Info className="w-3.5 h-3.5 text-[#1060F0] shrink-0" />
                  <span>{VERCEL_DESTINATION_NOTICE}</span>
                </p>
              </div>
            </div>

            <div className="p-4 rounded-xl bg-[#F8F9FB] dark:bg-[#16181F] border border-[#E4E7EC] dark:border-[#23252E] space-y-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#0F1117] dark:text-white">
                <Globe className="w-4 h-4 text-[#1060F0] shrink-0" />
                <span>Endereço curto gravado no QR Code</span>
              </div>

              <div className="px-3 py-2 rounded-lg bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E]">
                <code className="text-xs font-mono font-semibold text-[#1060F0] break-all">
                  {formatPermanentQrUrl(baseUrl, activeSlot.slug)}
                </code>
              </div>

              <p className="text-xs text-[#667085] dark:text-[#8E95A5] leading-relaxed">
                Redirecionamento temporário HTTP 307 (<code className="font-mono">permanent: false</code>)
                direto pela Vercel, sem consulta ao banco. Códigos não cadastrados no{' '}
                <code className="font-mono">vercel.json</code> retornam HTTP 404.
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
                  <span className="font-mono">/q/{activeSlot.slug}</span> será salvo no painel.
                </p>
              </div>

              <dl className="divide-y divide-[#EAECF0] dark:divide-[#23252E] text-sm">
                <div className="py-2.5 flex justify-between gap-4">
                  <dt className="text-[#667085] dark:text-[#8E95A5]">Produto</dt>
                  <dd className="font-semibold text-[#0F1117] dark:text-white text-right">{name}</dd>
                </div>
                <div className="py-2.5 flex justify-between gap-4">
                  <dt className="text-[#667085] dark:text-[#8E95A5]">Código do QR</dt>
                  <dd className="font-mono font-semibold text-[#1060F0]">/q/{activeSlot.slug}</dd>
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
                  <dt className="text-[#667085] dark:text-[#8E95A5]">Destino no vercel.json</dt>
                  <dd className="font-mono text-xs text-[#1060F0] truncate max-w-[280px] text-right">
                    {activeSlot.inVercelJson && activeSlot.destination
                      ? activeSlot.destination
                      : 'Adicionar no vercel.json antes de imprimir'}
                  </dd>
                </div>
                <div className="py-2.5 flex justify-between gap-4">
                  <dt className="text-[#667085] dark:text-[#8E95A5]">Redirecionamento</dt>
                  <dd className="text-[#0F1117] dark:text-white text-right">
                    Vercel HTTP 307 (permanent: false)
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
                  <code className="font-mono text-[#1060F0]">{previewUrl}</code>.{' '}
                  {VERCEL_DESTINATION_NOTICE}
                </span>
              </div>

              {!activeSlot.inVercelJson && (
                <div
                  role="alert"
                  className="flex items-start gap-2.5 p-3.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-900 dark:text-amber-200"
                >
                  <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                  <span>
                    O código <code className="font-mono font-semibold">{activeSlot.source}</code>{' '}
                    ainda não existe no <code className="font-mono">vercel.json</code>. Adicione-o e
                    publique novamente antes de imprimir este QR Code.
                  </span>
                </div>
              )}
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
                  QR Code dinâmico gerado e salvo no painel
                </span>
              </div>

              <h2 className="text-xl font-bold text-[#0F1117] dark:text-white">{createdQr.name}</h2>

              <div className="p-4 rounded-xl bg-[#F8F9FB] dark:bg-[#16181F] border border-[#E4E7EC] dark:border-[#23252E] space-y-3">
                <div className="space-y-1.5">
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

                <div className="pt-2.5 border-t border-[#E4E7EC] dark:border-[#23252E] space-y-1">
                  <span className="text-xs font-medium text-[#667085] dark:text-[#8E95A5] block">
                    Destino atual no vercel.json (somente consulta)
                  </span>
                  <p className="text-xs font-mono text-[#0F1117] dark:text-white break-all">
                    {getVercelQrDestination(createdQr.slug) ||
                      'Ainda não cadastrado no vercel.json'}
                  </p>
                  <p className="text-[11px] text-[#667085] dark:text-[#8E95A5]">
                    {VERCEL_DESTINATION_NOTICE}
                  </p>
                </div>
              </div>

              {!isSlugConfiguredInVercel(createdQr.slug) && (
                <div
                  role="alert"
                  className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 space-y-2.5 text-xs text-amber-900 dark:text-amber-200"
                >
                  <div className="flex items-start gap-2">
                    <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                    <p className="leading-relaxed">
                      <strong>Importante antes de imprimir:</strong> o código{' '}
                      <code className="font-mono font-semibold">/q/{createdQr.slug}</code> ainda
                      não está no <code className="font-mono">vercel.json</code>. Adicione a regra
                      abaixo e publique novamente na Vercel para que o redirecionamento funcione.
                    </p>
                  </div>
                  <pre className="p-2.5 rounded-lg bg-white/90 dark:bg-[#111216] border border-amber-200/80 dark:border-amber-800/50 text-[11px] font-mono text-[#0F1117] dark:text-white overflow-x-auto">
                    {buildVercelRedirectSnippet(createdQr.slug)}
                  </pre>
                  <button
                    type="button"
                    onClick={() => void handleCopySnippet(createdQr.slug)}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    Copiar trecho para o vercel.json
                  </button>
                </div>
              )}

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

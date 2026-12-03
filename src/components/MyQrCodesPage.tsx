import { useMemo, useState } from 'react';
import JSZip from 'jszip';
import {
  Search,
  LayoutGrid,
  Table as TableIcon,
  PlusCircle,
  Eye,
  Pencil,
  Link2,
  Palette,
  Download,
  BarChart3,
  History,
  Power,
  CopyPlus,
  Trash2,
  Copy,
  ExternalLink,
  X,
  Archive,
  CheckSquare,
  Square,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react';
import type {
  LogoAsset,
  QrAppearance,
  QrCodeRecord,
  RedirectHistoryRecord,
  ReadabilityResult,
} from '../types';
import {
  calculatePrintPixels,
  formatDateBr,
  formatDateTimeBr,
  formatPermanentQrUrl,
  getModuleThicknessSpec,
  sanitizeFileName,
  validateTargetUrl,
} from '../utils/validation';
import {
  buildQrEps,
  buildQrPdfBlob,
  buildQrSvg,
  imageToDataUri,
  loadImageElement,
  renderQrToCanvas,
  triggerBlobDownload,
} from '../utils/qrEngine';
import {
  setQrStatus,
  updateQrAppearance,
  updateQrMetadata,
  updateQrTargetUrl,
} from '../services/firestoreService';
import { QrPreviewCanvas } from './QrPreviewCanvas';
import { QrAppearanceEditor } from './QrAppearanceEditor';
import { ExportQrModal } from './ExportQrModal';

interface MyQrCodesPageProps {
  qrCodes: QrCodeRecord[];
  logos: LogoAsset[];
  redirectHistory: RedirectHistoryRecord[];
  baseUrl: string;
  onNavigateCreate: () => void;
  onDuplicateAppearance: (appearance: QrAppearance) => void;
  onInspectStats: (qrId: string) => void;
  onNavigateLogos: () => void;
  onToast: (type: 'success' | 'error' | 'warning', message: string) => void;
}

type FilterKey = 'all' | 'active' | 'disabled' | 'no_target' | 'most_scanned' | 'recent';

const PAGE_SIZE = 12;

export function MyQrCodesPage({
  qrCodes,
  logos,
  redirectHistory,
  baseUrl,
  onNavigateCreate,
  onDuplicateAppearance,
  onInspectStats,
  onNavigateLogos,
  onToast,
}: MyQrCodesPageProps) {
  const [viewMode, setViewMode] = useState<'cards' | 'table'>('cards');
  const [filter, setFilter] = useState<FilterKey>('all');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);

  // Batch ZIP selection
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [batchFormat, setBatchFormat] = useState<'png' | 'svg' | 'eps' | 'pdf'>('png');
  const [batchExporting, setBatchExporting] = useState(false);

  // Active Modals
  const [viewQr, setViewQr] = useState<QrCodeRecord | null>(null);
  const [editQr, setEditQr] = useState<QrCodeRecord | null>(null);
  const [targetQr, setTargetQr] = useState<QrCodeRecord | null>(null);
  const [appearanceQr, setAppearanceQr] = useState<QrCodeRecord | null>(null);
  const [exportQr, setExportQr] = useState<QrCodeRecord | null>(null);
  const [historyQr, setHistoryQr] = useState<QrCodeRecord | null>(null);
  const [archiveConfirmQr, setArchiveConfirmQr] = useState<QrCodeRecord | null>(null);

  // Modal Form States
  const [targetInput, setTargetInput] = useState('');
  const [targetError, setTargetError] = useState<string | null>(null);
  const [savingAction, setSavingAction] = useState(false);

  const [editForm, setEditForm] = useState({
    name: '',
    internalCode: '',
    category: '',
    description: '',
    targetUrl: '',
  });
  const [editError, setEditError] = useState<string | null>(null);

  const [draftAppearance, setDraftAppearance] = useState<QrAppearance | null>(null);
  const [draftReadability, setDraftReadability] = useState<ReadabilityResult | null>(null);
  const [saveEditedAsDefault, setSaveEditedAsDefault] = useState(true);

  // Exclude archived records from operational list
  const operationalQrs = useMemo(
    () => qrCodes.filter((q) => q.status !== 'archived'),
    [qrCodes]
  );

  const filteredQrs = useMemo(() => {
    const qLower = search.trim().toLowerCase();
    let list = operationalQrs.filter((item) => {
      if (filter === 'active' && item.status !== 'active') return false;
      if (filter === 'disabled' && item.status !== 'disabled') return false;
      if (filter === 'no_target' && item.targetUrl.trim() !== '') return false;

      if (qLower) {
        const match =
          item.name.toLowerCase().includes(qLower) ||
          item.slug.toLowerCase().includes(qLower) ||
          item.internalCode.toLowerCase().includes(qLower) ||
          item.targetUrl.toLowerCase().includes(qLower);
        if (!match) return false;
      }
      return true;
    });

    if (filter === 'most_scanned') {
      list = [...list].sort((a, b) => b.scanCount - a.scanCount);
    } else if (filter === 'recent') {
      list = [...list].sort(
        (a, b) => (b.createdAt?.getTime() || 0) - (a.createdAt?.getTime() || 0)
      );
    }

    return list;
  }, [operationalQrs, filter, search]);

  const totalPages = Math.max(1, Math.ceil(filteredQrs.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginatedQrs = filteredQrs.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectPage = () => {
    const allSelected =
      paginatedQrs.length > 0 && paginatedQrs.every((q) => selectedIds.has(q.id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        paginatedQrs.forEach((q) => next.delete(q.id));
      } else {
        paginatedQrs.forEach((q) => next.add(q.id));
      }
      return next;
    });
  };

  const handleBatchZipDownload = async () => {
    const items = operationalQrs.filter((q) => selectedIds.has(q.id));
    if (items.length === 0) return;

    setBatchExporting(true);
    try {
      const zip = new JSZip();
      const dims = calculatePrintPixels(5, 5, 'cm', 600);

      for (const qr of items) {
        const url = formatPermanentQrUrl(baseUrl, qr.slug);
        const fileBase = `${sanitizeFileName(qr.name)}-${qr.slug}`;
        const logoImg = qr.appearance.logoUrl
          ? await loadImageElement(qr.appearance.logoUrl)
          : null;

        if (batchFormat === 'png') {
          const canvas = document.createElement('canvas');
          renderQrToCanvas(canvas, url, qr.appearance, {
            widthPx: dims.widthPx,
            heightPx: dims.heightPx,
            logoImage: logoImg,
          });
          const blob = await new Promise<Blob | null>((resolve) =>
            canvas.toBlob((b) => resolve(b), 'image/png', 1.0)
          );
          if (blob) zip.file(`${fileBase}-600dpi.png`, blob);
        } else if (batchFormat === 'svg') {
          const svg = buildQrSvg(url, qr.appearance, {
            widthMm: 50,
            heightMm: 50,
            logoDataUri: imageToDataUri(logoImg) || qr.appearance.logoUrl,
          });
          zip.file(`${fileBase}.svg`, svg);
        } else if (batchFormat === 'eps') {
          const eps = buildQrEps(url, qr.appearance, { widthMm: 50, heightMm: 50 });
          zip.file(`${fileBase}.eps`, eps);
        } else if (batchFormat === 'pdf') {
          const pdfBlob = buildQrPdfBlob(url, qr.appearance, {
            widthMm: 50,
            heightMm: 50,
            logoDataUri: imageToDataUri(logoImg),
          });
          zip.file(`${fileBase}.pdf`, pdfBlob);
        }
      }

      const zipBlob = await zip.generateAsync({ type: 'blob' });
      triggerBlobDownload(
        zipBlob,
        `qr-codes-lote-${batchFormat}-${new Date().toISOString().slice(0, 10)}.zip`
      );
      onToast(
        'success',
        `Arquivo ZIP gerado com ${items.length} QR Code(s) em ${batchFormat.toUpperCase()}.`
      );
    } catch {
      onToast('error', 'Não foi possível gerar o arquivo ZIP em lote.');
    } finally {
      setBatchExporting(false);
    }
  };

  const openChangeTarget = (qr: QrCodeRecord) => {
    setTargetQr(qr);
    setTargetInput(qr.targetUrl);
    setTargetError(null);
  };

  const handleSaveTarget = async () => {
    if (!targetQr) return;
    const check = validateTargetUrl(targetInput, true);
    if (!check.valid) {
      setTargetError(check.error || 'URL inválida.');
      return;
    }
    setSavingAction(true);
    try {
      await updateQrTargetUrl(targetQr, check.normalized);
      onToast('success', `Destino de "${targetQr.name}" atualizado sem alterar o QR Code físico.`);
      setTargetQr(null);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Erro ao atualizar destino.');
    } finally {
      setSavingAction(false);
    }
  };

  const openEditModal = (qr: QrCodeRecord) => {
    setEditQr(qr);
    setEditForm({
      name: qr.name,
      internalCode: qr.internalCode,
      category: qr.category,
      description: qr.description,
      targetUrl: qr.targetUrl,
    });
    setEditError(null);
  };

  const handleSaveEdit = async () => {
    if (!editQr) return;
    if (!editForm.name.trim()) {
      setEditError('O nome do produto é obrigatório.');
      return;
    }
    const urlCheck = validateTargetUrl(editForm.targetUrl, true);
    if (!urlCheck.valid) {
      setEditError(urlCheck.error || 'URL inválida.');
      return;
    }
    setSavingAction(true);
    try {
      await updateQrMetadata(editQr, {
        ...editForm,
        targetUrl: urlCheck.normalized,
      });
      onToast('success', 'Informações do QR Code atualizadas com sucesso.');
      setEditQr(null);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Erro ao salvar alterações.');
    } finally {
      setSavingAction(false);
    }
  };

  const openAppearanceModal = (qr: QrCodeRecord) => {
    setAppearanceQr(qr);
    setDraftAppearance({ ...qr.appearance });
    setDraftReadability(null);
    setSaveEditedAsDefault(true);
  };

  const handleSaveAppearance = async () => {
    if (!appearanceQr || !draftAppearance) return;
    if (draftReadability && !draftReadability.readable) {
      onToast('warning', 'Corrija os problemas de leitura detectados pelo jsQR antes de salvar.');
      return;
    }
    setSavingAction(true);
    try {
      await updateQrAppearance(appearanceQr, draftAppearance, saveEditedAsDefault);
      onToast('success', 'Aparência do QR Code atualizada com sucesso.');
      setAppearanceQr(null);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Erro ao atualizar aparência.');
    } finally {
      setSavingAction(false);
    }
  };

  const handleToggleStatus = async (qr: QrCodeRecord) => {
    const nextStatus = qr.status === 'active' ? 'disabled' : 'active';
    try {
      await setQrStatus(qr, nextStatus);
      onToast(
        'success',
        nextStatus === 'active'
          ? `"${qr.name}" reativado com redirecionamento direto HTTP 307.`
          : `"${qr.name}" desativado. O endereço /q/${qr.slug} agora retorna HTTP 404 sem redirecionamento.`
      );
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Erro ao alterar status.');
    }
  };

  const handleConfirmArchive = async () => {
    if (!archiveConfirmQr) return;
    setSavingAction(true);
    try {
      await setQrStatus(archiveConfirmQr, 'archived');
      setSelectedIds((prev) => {
        const next = new Set(prev);
        next.delete(archiveConfirmQr.id);
        return next;
      });
      onToast(
        'success',
        `"${archiveConfirmQr.name}" arquivado logicamente. O identificador /q/${archiveConfirmQr.slug} nunca será reutilizado.`
      );
      setArchiveConfirmQr(null);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Erro ao arquivar QR Code.');
    } finally {
      setSavingAction(false);
    }
  };

  const copyPermanentLink = async (slug: string) => {
    await navigator.clipboard.writeText(formatPermanentQrUrl(baseUrl, slug));
    onToast('success', 'Endereço permanente copiado.');
  };

  const getLogoName = (logoId: string) => {
    if (!logoId) return 'Sem logotipo';
    return logos.find((l) => l.id === logoId)?.name || 'Logotipo personalizado';
  };

  const qrSpecificHistory = useMemo(() => {
    if (!historyQr) return [];
    return redirectHistory.filter((h) => h.qrId === historyQr.id);
  }, [historyQr, redirectHistory]);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#0F1117] dark:text-white">
            Meus QR Codes
          </h1>
          <p className="text-sm text-[#667085] dark:text-[#8E95A5] mt-1">
            Gerencie destinos, personalize a aparência, exporte em lote e acompanhe cada código permanente.
          </p>
        </div>

        <button
          type="button"
          onClick={onNavigateCreate}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold text-white bg-[#1060F0] hover:bg-[#0D50CE] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <PlusCircle className="w-4 h-4" />
          Criar QR Code
        </button>
      </div>

      {/* Controls Bar: Search + Filters + View Switch */}
      <div className="p-4 rounded-xl bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E] space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search className="w-4 h-4 text-[#667085] absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              aria-label="Pesquisar QR Codes por nome, identificador ou link de destino"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(1);
              }}
              placeholder="Pesquisar por nome, slug, código interno ou URL..."
              className="w-full pl-10 pr-4 py-2 rounded-lg border border-[#E4E7EC] dark:border-[#2A2D38] bg-[#F8F9FB] dark:bg-[#16181F] text-sm text-[#0F1117] dark:text-white focus:outline-none focus:border-[#1060F0]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* View Mode Toggle */}
            <div className="inline-flex items-center p-1 rounded-lg bg-[#F2F4F7] dark:bg-[#181A22]">
              <button
                type="button"
                onClick={() => setViewMode('cards')}
                aria-label="Visualização em cartões"
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  viewMode === 'cards'
                    ? 'bg-white dark:bg-[#23252E] text-[#0F1117] dark:text-white shadow-xs'
                    : 'text-[#667085] dark:text-[#8E95A5]'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                Cartões
              </button>
              <button
                type="button"
                onClick={() => setViewMode('table')}
                aria-label="Visualização em tabela"
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap ${
                  viewMode === 'table'
                    ? 'bg-white dark:bg-[#23252E] text-[#0F1117] dark:text-white shadow-xs'
                    : 'text-[#667085] dark:text-[#8E95A5]'
                }`}
              >
                <TableIcon className="w-3.5 h-3.5" />
                Tabela
              </button>
            </div>
          </div>
        </div>

        {/* Filter Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-[#EAECF0] dark:border-[#23252E]">
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                { id: 'all', label: 'Todos' },
                { id: 'active', label: 'Ativos' },
                { id: 'disabled', label: 'Desativados' },
                { id: 'no_target', label: 'Sem destino' },
                { id: 'most_scanned', label: 'Mais acessados' },
                { id: 'recent', label: 'Recentemente criados' },
              ] as const
            ).map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => {
                  setFilter(f.id);
                  setPage(1);
                }}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  filter === f.id
                    ? 'bg-[#1060F0] text-white'
                    : 'text-[#475467] dark:text-[#A1A7B8] hover:bg-[#F2F4F7] dark:hover:bg-[#1C1E26]'
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {paginatedQrs.length > 0 && (
            <button
              type="button"
              onClick={toggleSelectPage}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#475467] dark:text-[#A1A7B8] hover:text-[#1060F0]"
            >
              {paginatedQrs.every((q) => selectedIds.has(q.id)) ? (
                <CheckSquare className="w-4 h-4 text-[#1060F0]" />
              ) : (
                <Square className="w-4 h-4" />
              )}
              Selecionar página
            </button>
          )}
        </div>

        {/* Batch ZIP Toolbar */}
        {selectedIds.size > 0 && (
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 rounded-lg bg-[#1060F0]/8 dark:bg-[#1060F0]/15 border border-[#1060F0]/25">
            <span className="text-xs font-semibold text-[#0F1117] dark:text-white">
              {selectedIds.size} QR Code(s) selecionado(s) para download em lote
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <select
                aria-label="Formato do download em lote"
                value={batchFormat}
                onChange={(e) => setBatchFormat(e.target.value as 'png' | 'svg' | 'eps' | 'pdf')}
                className="px-2.5 py-1.5 rounded-lg border border-[#D0D5DD] dark:border-[#2A2D38] bg-white dark:bg-[#16181F] text-xs text-[#0F1117] dark:text-white"
              >
                <option value="png">PNG (600 DPI · 5×5cm)</option>
                <option value="svg">SVG (Vetorial)</option>
                <option value="eps">EPS (PostScript)</option>
                <option value="pdf">PDF (Vetorial)</option>
              </select>
              <button
                type="button"
                disabled={batchExporting}
                onClick={handleBatchZipDownload}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold text-white bg-[#1060F0] hover:bg-[#0D50CE] disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5" />
                {batchExporting ? 'Compactando ZIP...' : 'Baixar ZIP'}
              </button>
              <button
                type="button"
                onClick={() => setSelectedIds(new Set())}
                className="text-xs text-[#667085] hover:text-[#0F1117] dark:hover:text-white px-2"
              >
                Limpar
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Empty State */}
      {filteredQrs.length === 0 ? (
        <div className="p-12 rounded-xl bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E] text-center space-y-3">
          <p className="text-base font-semibold text-[#0F1117] dark:text-white">
            {operationalQrs.length === 0
              ? 'Nenhum QR Code dinâmico criado ainda'
              : 'Nenhum QR Code encontrado para os filtros aplicados'}
          </p>
          <p className="text-sm text-[#667085] dark:text-[#8E95A5] max-w-md mx-auto">
            {operationalQrs.length === 0
              ? 'Crie seu primeiro QR Code dinâmico permanente e personalize a aparência para impressão.'
              : 'Ajuste o termo de busca ou limpe os filtros para visualizar todos os códigos.'}
          </p>
          {operationalQrs.length === 0 && (
            <button
              type="button"
              onClick={onNavigateCreate}
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-lg text-sm font-semibold text-white bg-[#1060F0] hover:bg-[#0D50CE] mt-2"
            >
              <PlusCircle className="w-4 h-4" />
              Criar primeiro QR Code
            </button>
          )}
        </div>
      ) : viewMode === 'cards' ? (
        /* CARDS VIEW */
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {paginatedQrs.map((qr) => {
            const permUrl = formatPermanentQrUrl(baseUrl, qr.slug);
            const isSelected = selectedIds.has(qr.id);
            return (
              <article
                key={qr.id}
                className={`rounded-xl bg-white dark:bg-[#111216] border transition-colors flex flex-col ${
                  isSelected
                    ? 'border-[#1060F0] ring-1 ring-[#1060F0]'
                    : 'border-[#E4E7EC] dark:border-[#23252E]'
                }`}
              >
                <div className="p-5 flex gap-4">
                  <div className="flex flex-col items-center gap-2 shrink-0">
                    <QrPreviewCanvas content={permUrl} appearance={qr.appearance} size={92} />
                    <button
                      type="button"
                      onClick={() => toggleSelect(qr.id)}
                      aria-label={`Selecionar ${qr.name} para lote`}
                      className="text-[11px] font-medium text-[#667085] dark:text-[#8E95A5] hover:text-[#1060F0] inline-flex items-center gap-1"
                    >
                      {isSelected ? (
                        <CheckSquare className="w-3.5 h-3.5 text-[#1060F0]" />
                      ) : (
                        <Square className="w-3.5 h-3.5" />
                      )}
                      Lote
                    </button>
                  </div>

                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <h2 className="text-sm font-bold text-[#0F1117] dark:text-white truncate">
                        {qr.name}
                      </h2>
                      <span
                        className={`text-xs font-semibold shrink-0 ${
                          qr.status === 'active'
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-[#667085] dark:text-[#8E95A5]'
                        }`}
                      >
                        {qr.status === 'active' ? 'Ativo' : 'Desativado'}
                      </span>
                    </div>

                    <div className="text-xs text-[#667085] dark:text-[#8E95A5] font-mono truncate">
                      /q/{qr.slug}
                      {qr.internalCode ? ` · ${qr.internalCode}` : ''}
                    </div>

                    <p className="text-xs text-[#475467] dark:text-[#A1A7B8] truncate">
                      {qr.targetUrl ? (
                        <span title={qr.targetUrl}>{qr.targetUrl}</span>
                      ) : (
                        <span className="text-amber-700 dark:text-amber-400">
                          Sem destino configurado
                        </span>
                      )}
                    </p>

                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#667085] dark:text-[#8E95A5] pt-1">
                      <span className="font-mono tabular-nums font-semibold text-[#0F1117] dark:text-white">
                        {qr.scanCount.toLocaleString('pt-BR')} leituras
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {qr.appearance.model === 'rounded_corners'
                          ? 'Cantos arredondados'
                          : 'Clássico'}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{getModuleThicknessSpec(qr.appearance.moduleThickness).label}</span>
                      <span aria-hidden="true">·</span>
                      <span>{getLogoName(qr.appearance.logoId)}</span>
                    </div>

                    <div className="text-[11px] text-[#667085] dark:text-[#8E95A5] font-mono tabular-nums">
                      Criado: {formatDateBr(qr.createdAt)} · Atualizado: {formatDateBr(qr.updatedAt)}
                    </div>
                  </div>
                </div>

                {/* Action Strip */}
                <div className="mt-auto px-4 py-3 border-t border-[#EAECF0] dark:border-[#23252E] flex flex-wrap items-center justify-between gap-1.5">
                  <div className="flex flex-wrap items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openChangeTarget(qr)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-semibold text-white bg-[#1060F0] hover:bg-[#0D50CE] transition-colors whitespace-nowrap"
                    >
                      <Link2 className="w-3.5 h-3.5" />
                      Alterar destino
                    </button>
                    <button
                      type="button"
                      onClick={() => setExportQr(qr)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-medium text-[#0F1117] dark:text-white border border-[#E4E7EC] dark:border-[#2A2D38] hover:bg-[#F2F4F7] dark:hover:bg-[#1C1E26] transition-colors whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      Baixar
                    </button>
                  </div>

                  <div className="flex items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => setViewQr(qr)}
                      title="Visualizar"
                      aria-label={`Visualizar ${qr.name}`}
                      className="p-1.5 rounded-md text-[#667085] hover:text-[#0F1117] dark:hover:text-white hover:bg-[#F2F4F7] dark:hover:bg-[#1C1E26]"
                    >
                      <Eye className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => openEditModal(qr)}
                      title="Editar informações"
                      aria-label={`Editar ${qr.name}`}
                      className="p-1.5 rounded-md text-[#667085] hover:text-[#0F1117] dark:hover:text-white hover:bg-[#F2F4F7] dark:hover:bg-[#1C1E26]"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => openAppearanceModal(qr)}
                      title="Personalizar aparência"
                      aria-label={`Personalizar aparência de ${qr.name}`}
                      className="p-1.5 rounded-md text-[#667085] hover:text-[#6030D0] hover:bg-[#F2F4F7] dark:hover:bg-[#1C1E26]"
                    >
                      <Palette className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onInspectStats(qr.id)}
                      title="Consultar estatísticas"
                      aria-label={`Consultar estatísticas de ${qr.name}`}
                      className="p-1.5 rounded-md text-[#667085] hover:text-[#1060F0] hover:bg-[#F2F4F7] dark:hover:bg-[#1C1E26]"
                    >
                      <BarChart3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setHistoryQr(qr)}
                      title="Consultar histórico de destinos"
                      aria-label={`Consultar histórico de ${qr.name}`}
                      className="p-1.5 rounded-md text-[#667085] hover:text-[#0F1117] dark:hover:text-white hover:bg-[#F2F4F7] dark:hover:bg-[#1C1E26]"
                    >
                      <History className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDuplicateAppearance(qr.appearance)}
                      title="Duplicar configuração visual"
                      aria-label={`Duplicar configuração visual de ${qr.name}`}
                      className="p-1.5 rounded-md text-[#667085] hover:text-[#C000C0] hover:bg-[#F2F4F7] dark:hover:bg-[#1C1E26]"
                    >
                      <CopyPlus className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleStatus(qr)}
                      title={qr.status === 'active' ? 'Desativar' : 'Ativar'}
                      aria-label={`${qr.status === 'active' ? 'Desativar' : 'Ativar'} ${qr.name}`}
                      className={`p-1.5 rounded-md hover:bg-[#F2F4F7] dark:hover:bg-[#1C1E26] ${
                        qr.status === 'active'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-[#667085]'
                      }`}
                    >
                      <Power className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setArchiveConfirmQr(qr)}
                      title="Excluir (arquivamento lógico)"
                      aria-label={`Excluir ${qr.name}`}
                      className="p-1.5 rounded-md text-[#667085] hover:text-red-600 dark:hover:text-red-400 hover:bg-[#F2F4F7] dark:hover:bg-[#1C1E26]"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        /* TABLE VIEW */
        <div className="rounded-xl bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E] overflow-x-auto">
          <table className="w-full text-left border-collapse min-w-[920px]">
            <thead>
              <tr className="border-b border-[#EAECF0] dark:border-[#23252E] text-xs font-semibold text-[#667085] dark:text-[#8E95A5]">
                <th className="py-3 px-4 w-10">
                  <button
                    type="button"
                    onClick={toggleSelectPage}
                    aria-label="Selecionar todos da página"
                  >
                    {paginatedQrs.every((q) => selectedIds.has(q.id)) ? (
                      <CheckSquare className="w-4 h-4 text-[#1060F0]" />
                    ) : (
                      <Square className="w-4 h-4" />
                    )}
                  </button>
                </th>
                <th className="py-3 px-4">Produto / Slug</th>
                <th className="py-3 px-4">Destino atual</th>
                <th className="py-3 px-4">Modelo / Logo</th>
                <th className="py-3 px-4">Status</th>
                <th className="py-3 px-4 text-right">Leituras</th>
                <th className="py-3 px-4">Atualização</th>
                <th className="py-3 px-4 text-right">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EAECF0] dark:divide-[#23252E] text-sm">
              {paginatedQrs.map((qr) => (
                <tr
                  key={qr.id}
                  className="hover:bg-[#F8F9FB] dark:hover:bg-[#16181F] transition-colors"
                >
                  <td className="py-3 px-4">
                    <button
                      type="button"
                      onClick={() => toggleSelect(qr.id)}
                      aria-label={`Selecionar ${qr.name}`}
                    >
                      {selectedIds.has(qr.id) ? (
                        <CheckSquare className="w-4 h-4 text-[#1060F0]" />
                      ) : (
                        <Square className="w-4 h-4 text-[#667085]" />
                      )}
                    </button>
                  </td>
                  <td className="py-3 px-4 max-w-[240px]">
                    <p className="font-semibold text-[#0F1117] dark:text-white truncate">
                      {qr.name}
                    </p>
                    <p className="text-xs font-mono text-[#1060F0] truncate">/q/{qr.slug}</p>
                  </td>
                  <td className="py-3 px-4 max-w-[230px]">
                    <p className="text-xs text-[#475467] dark:text-[#A1A7B8] truncate">
                      {qr.targetUrl || 'Sem destino configurado'}
                    </p>
                  </td>
                  <td className="py-3 px-4 text-xs text-[#475467] dark:text-[#A1A7B8] whitespace-nowrap">
                    {qr.appearance.model === 'rounded_corners' ? 'Cantos arredondados' : 'Clássico'}{' '}
                    · {getModuleThicknessSpec(qr.appearance.moduleThickness).label} ·{' '}
                    {getLogoName(qr.appearance.logoId)}
                  </td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    <span
                      className={`text-xs font-semibold ${
                        qr.status === 'active'
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-[#667085] dark:text-[#8E95A5]'
                      }`}
                    >
                      {qr.status === 'active' ? 'Ativo' : 'Desativado'}
                    </span>
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-[#0F1117] dark:text-white">
                    {qr.scanCount.toLocaleString('pt-BR')}
                  </td>
                  <td className="py-3 px-4 text-xs font-mono tabular-nums text-[#667085] whitespace-nowrap">
                    {formatDateBr(qr.updatedAt)}
                  </td>
                  <td className="py-3 px-4">
                    <div className="flex items-center justify-end gap-1">
                      <button
                        type="button"
                        onClick={() => openChangeTarget(qr)}
                        title="Alterar destino"
                        aria-label={`Alterar destino de ${qr.name}`}
                        className="p-1.5 rounded-md text-[#1060F0] hover:bg-[#1060F0]/10"
                      >
                        <Link2 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setExportQr(qr)}
                        title="Baixar QR Code"
                        aria-label={`Baixar ${qr.name}`}
                        className="p-1.5 rounded-md text-[#475467] dark:text-[#A1A7B8] hover:bg-[#F2F4F7] dark:hover:bg-[#23252E]"
                      >
                        <Download className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setViewQr(qr)}
                        title="Visualizar"
                        aria-label={`Visualizar ${qr.name}`}
                        className="p-1.5 rounded-md text-[#667085] hover:bg-[#F2F4F7] dark:hover:bg-[#23252E]"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditModal(qr)}
                        title="Editar"
                        aria-label={`Editar ${qr.name}`}
                        className="p-1.5 rounded-md text-[#667085] hover:bg-[#F2F4F7] dark:hover:bg-[#23252E]"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => openAppearanceModal(qr)}
                        title="Personalizar aparência"
                        aria-label={`Personalizar aparência de ${qr.name}`}
                        className="p-1.5 rounded-md text-[#667085] hover:text-[#6030D0]"
                      >
                        <Palette className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onInspectStats(qr.id)}
                        title="Estatísticas"
                        aria-label={`Estatísticas de ${qr.name}`}
                        className="p-1.5 rounded-md text-[#667085] hover:text-[#1060F0]"
                      >
                        <BarChart3 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setHistoryQr(qr)}
                        title="Histórico"
                        aria-label={`Histórico de ${qr.name}`}
                        className="p-1.5 rounded-md text-[#667085] hover:text-[#0F1117] dark:hover:text-white"
                      >
                        <History className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onDuplicateAppearance(qr.appearance)}
                        title="Duplicar aparência"
                        aria-label={`Duplicar aparência de ${qr.name}`}
                        className="p-1.5 rounded-md text-[#667085] hover:text-[#C000C0]"
                      >
                        <CopyPlus className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleToggleStatus(qr)}
                        title={qr.status === 'active' ? 'Desativar' : 'Ativar'}
                        aria-label={`${qr.status === 'active' ? 'Desativar' : 'Ativar'} ${qr.name}`}
                        className="p-1.5 rounded-md text-[#667085] hover:text-emerald-600"
                      >
                        <Power className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setArchiveConfirmQr(qr)}
                        title="Excluir"
                        aria-label={`Excluir ${qr.name}`}
                        className="p-1.5 rounded-md text-[#667085] hover:text-red-600"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between text-xs text-[#667085] dark:text-[#8E95A5]">
          <span className="font-mono tabular-nums">
            Exibindo {(safePage - 1) * PAGE_SIZE + 1}–
            {Math.min(safePage * PAGE_SIZE, filteredQrs.length)} de {filteredQrs.length} registros
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#E4E7EC] dark:border-[#2A2D38] disabled:opacity-40 hover:bg-white dark:hover:bg-[#16181F]"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              Anterior
            </button>
            <span className="font-mono tabular-nums">
              {safePage} / {totalPages}
            </span>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#E4E7EC] dark:border-[#2A2D38] disabled:opacity-40 hover:bg-white dark:hover:bg-[#16181F]"
            >
              Próxima
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* === MODAL 1: VIEW DETAILS === */}
      {viewQr && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55"
        >
          <div className="w-full max-w-xl rounded-2xl bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E] overflow-hidden shadow-2xl">
            <div className="px-6 py-4 border-b border-[#E4E7EC] dark:border-[#23252E] flex items-center justify-between">
              <h2 className="text-base font-bold text-[#0F1117] dark:text-white">{viewQr.name}</h2>
              <button
                type="button"
                onClick={() => setViewQr(null)}
                aria-label="Fechar visualização"
                className="p-1.5 rounded-lg text-[#667085] hover:bg-[#F2F4F7] dark:hover:bg-[#1C1E26]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-5">
              <div className="flex justify-center">
                <QrPreviewCanvas
                  content={formatPermanentQrUrl(baseUrl, viewQr.slug)}
                  appearance={viewQr.appearance}
                  size={230}
                  showReadabilityBadge
                />
              </div>

              <div className="p-3.5 rounded-xl bg-[#F8F9FB] dark:bg-[#16181F] border border-[#E4E7EC] dark:border-[#23252E] space-y-1.5">
                <span className="text-xs text-[#667085]">Endereço permanente</span>
                <div className="flex items-center justify-between gap-2">
                  <code className="text-xs font-mono text-[#1060F0] break-all">
                    {formatPermanentQrUrl(baseUrl, viewQr.slug)}
                  </code>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => copyPermanentLink(viewQr.slug)}
                      className="p-1.5 rounded-md border border-[#E4E7EC] dark:border-[#2A2D38] text-[#475467] dark:text-[#A1A7B8] hover:text-[#1060F0]"
                      aria-label="Copiar endereço permanente"
                    >
                      <Copy className="w-3.5 h-3.5" />
                    </button>
                    <a
                      href={formatPermanentQrUrl(baseUrl, viewQr.slug)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-1.5 rounded-md border border-[#E4E7EC] dark:border-[#2A2D38] text-[#475467] dark:text-[#A1A7B8] hover:text-[#1060F0]"
                      aria-label="Abrir redirecionamento em nova aba"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                </div>
              </div>

              <dl className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <dt className="text-[#667085]">Destino atual</dt>
                  <dd className="font-mono text-[#0F1117] dark:text-white break-all mt-0.5">
                    {viewQr.targetUrl || 'Sem destino configurado'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#667085]">Leituras totais</dt>
                  <dd className="font-mono tabular-nums font-bold text-[#0F1117] dark:text-white mt-0.5">
                    {viewQr.scanCount.toLocaleString('pt-BR')}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#667085]">Redirecionamento</dt>
                  <dd className="text-[#0F1117] dark:text-white mt-0.5">
                    {viewQr.status === 'active'
                      ? 'HTTP 307 direto (sem cache)'
                      : 'HTTP 404 Not Found (desativado)'}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#667085]">Espessura dos módulos</dt>
                  <dd className="text-[#0F1117] dark:text-white mt-0.5">
                    {getModuleThicknessSpec(viewQr.appearance.moduleThickness).label}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#667085]">Criado em</dt>
                  <dd className="font-mono text-[#0F1117] dark:text-white mt-0.5">
                    {formatDateTimeBr(viewQr.createdAt)}
                  </dd>
                </div>
                <div>
                  <dt className="text-[#667085]">Última alteração</dt>
                  <dd className="font-mono text-[#0F1117] dark:text-white mt-0.5">
                    {formatDateTimeBr(viewQr.updatedAt)}
                  </dd>
                </div>
              </dl>
            </div>
          </div>
        </div>
      )}

      {/* === MODAL 2: CHANGE DESTINATION URL === */}
      {targetQr && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55"
        >
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E] shadow-2xl">
            <div className="px-6 py-4 border-b border-[#E4E7EC] dark:border-[#23252E] flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-[#0F1117] dark:text-white">
                  Alterar link de destino
                </h2>
                <p className="text-xs text-[#667085] mt-0.5">
                  {targetQr.name} · <span className="font-mono">/q/{targetQr.slug}</span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setTargetQr(null)}
                aria-label="Fechar modal de destino"
                className="p-1.5 rounded-lg text-[#667085]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <div>
                <label
                  htmlFor="change-target-input"
                  className="block text-xs font-medium text-[#475467] dark:text-[#A1A7B8] mb-1.5"
                >
                  Novo link de destino (HTTP/HTTPS ou vazio para remover destino)
                </label>
                <input
                  id="change-target-input"
                  type="url"
                  value={targetInput}
                  onChange={(e) => {
                    setTargetInput(e.target.value);
                    setTargetError(null);
                  }}
                  placeholder="https://seusite.com.br/promocao"
                  className="w-full px-3.5 py-2.5 rounded-lg border border-[#D0D5DD] dark:border-[#2A2D38] bg-white dark:bg-[#16181F] text-sm font-mono text-[#0F1117] dark:text-white focus:outline-none focus:border-[#1060F0]"
                />
                {targetError && (
                  <p role="alert" className="text-xs text-red-600 dark:text-red-400 mt-1.5">
                    {targetError}
                  </p>
                )}
              </div>
              <p className="text-xs text-[#667085] dark:text-[#8E95A5]">
                O QR Code impresso continuará idêntico. A alteração entra em vigor imediatamente e
                será gravada no histórico de redirecionamentos.
              </p>
            </div>
            <div className="px-6 py-4 border-t border-[#E4E7EC] dark:border-[#23252E] flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setTargetQr(null)}
                className="px-4 py-2 rounded-lg text-sm font-medium text-[#475467] dark:text-[#A1A7B8]"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={savingAction}
                onClick={handleSaveTarget}
                className="px-4 py-2 rounded-lg text-sm font-semibold text-white bg-[#1060F0] hover:bg-[#0D50CE] disabled:opacity-50"
              >
                {savingAction ? 'Salvando...' : 'Salvar novo destino'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* === MODAL 3: EDIT PRODUCT METADATA === */}
      {editQr && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55"
        >
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E] shadow-2xl">
            <div className="px-6 py-4 border-b border-[#E4E7EC] dark:border-[#23252E] flex items-center justify-between">
              <h2 className="text-base font-bold text-[#0F1117] dark:text-white">
                Editar QR Code
              </h2>
              <button
                type="button"
                onClick={() => setEditQr(null)}
                aria-label="Fechar edição"
                className="p-1.5 rounded-lg text-[#667085]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              {editError && (
                <p role="alert" className="text-xs text-red-600 dark:text-red-400">
                  {editError}
                </p>
              )}
              <div>
                <label htmlFor="edit-name" className="block text-xs font-medium text-[#475467] dark:text-[#A1A7B8] mb-1">
                  Nome do produto *
                </label>
                <input
                  id="edit-name"
                  type="text"
                  value={editForm.name}
                  onChange={(e) => setEditForm((f) => ({ ...f, name: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-[#D0D5DD] dark:border-[#2A2D38] bg-white dark:bg-[#16181F] text-sm text-[#0F1117] dark:text-white"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label htmlFor="edit-code" className="block text-xs font-medium text-[#475467] dark:text-[#A1A7B8] mb-1">
                    Código interno
                  </label>
                  <input
                    id="edit-code"
                    type="text"
                    value={editForm.internalCode}
                    onChange={(e) => setEditForm((f) => ({ ...f, internalCode: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-[#D0D5DD] dark:border-[#2A2D38] bg-white dark:bg-[#16181F] text-sm font-mono text-[#0F1117] dark:text-white"
                  />
                </div>
                <div>
                  <label htmlFor="edit-cat" className="block text-xs font-medium text-[#475467] dark:text-[#A1A7B8] mb-1">
                    Categoria
                  </label>
                  <input
                    id="edit-cat"
                    type="text"
                    value={editForm.category}
                    onChange={(e) => setEditForm((f) => ({ ...f, category: e.target.value }))}
                    className="w-full px-3 py-2 rounded-lg border border-[#D0D5DD] dark:border-[#2A2D38] bg-white dark:bg-[#16181F] text-sm text-[#0F1117] dark:text-white"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="edit-url" className="block text-xs font-medium text-[#475467] dark:text-[#A1A7B8] mb-1">
                  Link de destino
                </label>
                <input
                  id="edit-url"
                  type="url"
                  value={editForm.targetUrl}
                  onChange={(e) => setEditForm((f) => ({ ...f, targetUrl: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-[#D0D5DD] dark:border-[#2A2D38] bg-white dark:bg-[#16181F] text-sm font-mono text-[#0F1117] dark:text-white"
                />
              </div>
              <div>
                <label htmlFor="edit-desc" className="block text-xs font-medium text-[#475467] dark:text-[#A1A7B8] mb-1">
                  Descrição
                </label>
                <textarea
                  id="edit-desc"
                  rows={3}
                  value={editForm.description}
                  onChange={(e) => setEditForm((f) => ({ ...f, description: e.target.value }))}
                  className="w-full px-3 py-2 rounded-lg border border-[#D0D5DD] dark:border-[#2A2D38] bg-white dark:bg-[#16181F] text-sm text-[#0F1117] dark:text-white"
                />
              </div>
            </div>
            <div className="px-6 py-4 border-t border-[#E4E7EC] dark:border-[#23252E] flex justify-end gap-3">
              <button
                type="button"
                onClick={() => setEditQr(null)}
                className="px-4 py-2 rounded-lg text-sm font-medium text-[#475467] dark:text-[#A1A7B8]"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={savingAction}
                onClick={handleSaveEdit}
                className="px-4 py-2 rounded-lg text-sm font-semibold text-white bg-[#1060F0] hover:bg-[#0D50CE] disabled:opacity-50"
              >
                {savingAction ? 'Salvando...' : 'Salvar alterações'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* === MODAL 4: CUSTOMIZE APPEARANCE === */}
      {appearanceQr && draftAppearance && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55"
        >
          <div className="w-full max-w-5xl max-h-[92vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E] shadow-2xl">
            <div className="px-6 py-4 border-b border-[#E4E7EC] dark:border-[#23252E] flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-[#0F1117] dark:text-white">
                  Personalizar aparência — {appearanceQr.name}
                </h2>
                <p className="text-xs text-[#667085] mt-0.5">
                  Personalização individual. Não modifica outros QR Codes já criados.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAppearanceQr(null)}
                aria-label="Fechar editor de aparência"
                className="p-1.5 rounded-lg text-[#667085]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6">
              <QrAppearanceEditor
                value={draftAppearance}
                onChange={setDraftAppearance}
                previewUrl={formatPermanentQrUrl(baseUrl, appearanceQr.slug)}
                logos={logos}
                onNavigateToLogos={() => {
                  setAppearanceQr(null);
                  onNavigateLogos();
                }}
                onReadabilityChange={setDraftReadability}
              />
            </div>
            <div className="px-6 py-4 border-t border-[#E4E7EC] dark:border-[#23252E] flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 text-xs text-[#475467] dark:text-[#A1A7B8] cursor-pointer">
                <input
                  type="checkbox"
                  checked={saveEditedAsDefault}
                  onChange={(e) => setSaveEditedAsDefault(e.target.checked)}
                  className="w-4 h-4 accent-[#1060F0]"
                />
                <span>Definir também como padrão automático para novos QR Codes</span>
              </label>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setAppearanceQr(null)}
                  className="px-4 py-2 rounded-lg text-sm font-medium text-[#475467] dark:text-[#A1A7B8]"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={savingAction || (draftReadability !== null && !draftReadability.readable)}
                  onClick={handleSaveAppearance}
                  className="px-5 py-2 rounded-lg text-sm font-semibold text-white bg-[#1060F0] hover:bg-[#0D50CE] disabled:opacity-50"
                >
                  {savingAction ? 'Salvando...' : 'Salvar aparência'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* === MODAL 5: REDIRECT HISTORY === */}
      {historyQr && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55"
        >
          <div className="w-full max-w-xl max-h-[85vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E] shadow-2xl">
            <div className="px-6 py-4 border-b border-[#E4E7EC] dark:border-[#23252E] flex items-center justify-between">
              <div>
                <h2 className="text-base font-bold text-[#0F1117] dark:text-white">
                  Histórico de destinos — {historyQr.name}
                </h2>
                <p className="text-xs font-mono text-[#667085]">/q/{historyQr.slug}</p>
              </div>
              <button
                type="button"
                onClick={() => setHistoryQr(null)}
                aria-label="Fechar histórico"
                className="p-1.5 rounded-lg text-[#667085]"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6">
              {qrSpecificHistory.length === 0 ? (
                <p className="text-sm text-[#667085] dark:text-[#8E95A5] text-center py-6">
                  Este QR Code ainda não teve alterações de destino registradas.
                </p>
              ) : (
                <ul className="divide-y divide-[#EAECF0] dark:divide-[#23252E]">
                  {qrSpecificHistory.map((h) => (
                    <li key={h.id} className="py-3 space-y-1">
                      <div className="text-xs font-mono text-[#667085]">
                        {formatDateTimeBr(h.changedAt)}
                      </div>
                      <div className="text-xs text-[#667085] dark:text-[#8E95A5] break-all">
                        Anterior: {h.previousUrl || '(sem destino)'}
                      </div>
                      <div className="text-xs font-medium text-[#1060F0] break-all">
                        Novo: {h.newUrl || '(sem destino)'}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      {/* === MODAL 6: ARCHIVE / DELETE CONFIRMATION === */}
      {archiveConfirmQr && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55"
        >
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E] p-6 shadow-2xl space-y-4">
            <div className="flex items-center gap-3 text-red-600 dark:text-red-400">
              <Archive className="w-5 h-5 shrink-0" />
              <h2 className="text-base font-bold">Confirmar exclusão (arquivamento lógico)</h2>
            </div>
            <p className="text-sm text-[#475467] dark:text-[#A1A7B8] leading-relaxed">
              Deseja arquivar <strong>{archiveConfirmQr.name}</strong> (
              <span className="font-mono">/q/{archiveConfirmQr.slug}</span>)? O QR Code será
              removido da lista ativa, deixará de redirecionar visitantes e seu identificador nunca
              será reutilizado.
            </p>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setArchiveConfirmQr(null)}
                className="px-4 py-2 rounded-lg text-sm font-medium text-[#475467] dark:text-[#A1A7B8]"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={savingAction}
                onClick={handleConfirmArchive}
                className="px-4 py-2 rounded-lg text-sm font-semibold text-white bg-red-600 hover:bg-red-700 disabled:opacity-50"
              >
                {savingAction ? 'Arquivando...' : 'Confirmar exclusão'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* === MODAL 7: PRINT-GRADE EXPORT === */}
      {exportQr && (
        <ExportQrModal
          qr={exportQr}
          baseUrl={baseUrl}
          onClose={() => setExportQr(null)}
          onExported={(fmt) => onToast('success', `QR Code exportado em ${fmt}.`)}
        />
      )}
    </div>
  );
}

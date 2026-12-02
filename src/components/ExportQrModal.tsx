import { useEffect, useState } from 'react';
import {
  X,
  Download,
  ShieldCheck,
  AlertTriangle,
  XCircle,
  FileCode2,
  FileImage,
  FileText,
  Printer,
} from 'lucide-react';
import type { ExportOptions, QrCodeRecord, ReadabilityResult } from '../types';
import {
  analyzeQrBaseUrl,
  calculatePrintPixels,
  formatPermanentQrUrl,
  getModuleThicknessSpec,
  sanitizeFileName,
} from '../utils/validation';
import {
  buildQrEps,
  buildQrPdfBlob,
  buildQrSvg,
  imageToDataUri,
  loadImageElement,
  renderQrToCanvas,
  triggerBlobDownload,
  verifyQrReadabilityInBrowser,
} from '../utils/qrEngine';
import { QrPreviewCanvas } from './QrPreviewCanvas';

interface ExportQrModalProps {
  qr: QrCodeRecord;
  baseUrl: string;
  onClose: () => void;
  onExported?: (format: string) => void;
}

export function ExportQrModal({ qr, baseUrl, onClose, onExported }: ExportQrModalProps) {
  const permanentUrl = formatPermanentQrUrl(baseUrl, qr.slug);
  const domainInfo = analyzeQrBaseUrl(baseUrl, qr.slug);
  const [opts, setOpts] = useState<ExportOptions>({
    format: 'png',
    width: 5,
    height: 5,
    unit: 'cm',
    dpi: 300,
    bgColor: qr.appearance.bgColor,
    transparentBg: qr.appearance.transparentBg,
  });
  const [readability, setReadability] = useState<ReadabilityResult | null>(null);
  const [exporting, setExporting] = useState(false);

  const dims = calculatePrintPixels(opts.width, opts.height, opts.unit, opts.dpi);

  const effectiveAppearance = {
    ...qr.appearance,
    bgColor: opts.bgColor,
    transparentBg: opts.transparentBg,
  };

  useEffect(() => {
    let cancelled = false;
    async function verify() {
      const logoImg = effectiveAppearance.logoUrl
        ? await loadImageElement(effectiveAppearance.logoUrl)
        : null;
      if (cancelled) return;
      const result = verifyQrReadabilityInBrowser(permanentUrl, effectiveAppearance, logoImg, {
        physicalWidthMm: dims.widthMm,
      });
      if (!cancelled) setReadability(result);
    }
    void verify();
    return () => {
      cancelled = true;
    };
  }, [permanentUrl, opts.bgColor, opts.transparentBg, dims.widthMm, qr.appearance]);

  const isPrintBlocked = readability !== null && !readability.readable;

  const handleDownload = async () => {
    if (isPrintBlocked) return;
    setExporting(true);
    try {
      const baseName = `${sanitizeFileName(qr.name)}-${qr.slug}`;
      const logoImg = effectiveAppearance.logoUrl
        ? await loadImageElement(effectiveAppearance.logoUrl)
        : null;

      // Re-validate immediately before export
      const check = verifyQrReadabilityInBrowser(permanentUrl, effectiveAppearance, logoImg, {
        physicalWidthMm: dims.widthMm,
      });
      setReadability(check);
      if (!check.readable) {
        return;
      }

      if (opts.format === 'png') {
        const canvas = document.createElement('canvas');
        renderQrToCanvas(canvas, permanentUrl, effectiveAppearance, {
          widthPx: dims.widthPx,
          heightPx: dims.heightPx,
          transparentBg: opts.transparentBg,
          bgColor: opts.bgColor,
          logoImage: logoImg,
        });
        const blob = await new Promise<Blob | null>((resolve) =>
          canvas.toBlob((b) => resolve(b), 'image/png', 1.0)
        );
        if (blob) {
          triggerBlobDownload(blob, `${baseName}-${opts.dpi}dpi.png`);
        }
      } else if (opts.format === 'svg') {
        const logoDataUri = imageToDataUri(logoImg);
        const svgStr = buildQrSvg(permanentUrl, effectiveAppearance, {
          widthMm: dims.widthMm,
          heightMm: dims.heightMm,
          transparentBg: opts.transparentBg,
          bgColor: opts.bgColor,
          logoDataUri: logoDataUri || effectiveAppearance.logoUrl,
        });
        triggerBlobDownload(
          new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' }),
          `${baseName}.svg`
        );
      } else if (opts.format === 'eps') {
        const epsStr = buildQrEps(permanentUrl, effectiveAppearance, {
          widthMm: dims.widthMm,
          heightMm: dims.heightMm,
          transparentBg: opts.transparentBg,
          bgColor: opts.bgColor,
        });
        triggerBlobDownload(
          new Blob([epsStr], { type: 'application/postscript;charset=utf-8' }),
          `${baseName}.eps`
        );
      } else if (opts.format === 'pdf') {
        const logoDataUri = imageToDataUri(logoImg);
        const pdfBlob = buildQrPdfBlob(permanentUrl, effectiveAppearance, {
          widthMm: dims.widthMm,
          heightMm: dims.heightMm,
          transparentBg: opts.transparentBg,
          bgColor: opts.bgColor,
          logoDataUri,
        });
        triggerBlobDownload(pdfBlob, `${baseName}.pdf`);
      }

      onExported?.(opts.format.toUpperCase());
    } finally {
      setExporting(false);
    }
  };

  const formatButtons: Array<{
    id: ExportOptions['format'];
    label: string;
    desc: string;
    icon: typeof FileImage;
  }> = [
    { id: 'png', label: 'PNG', desc: 'Raster 300–1200 DPI', icon: FileImage },
    { id: 'svg', label: 'SVG', desc: 'Vetorial puro', icon: FileCode2 },
    { id: 'eps', label: 'EPS', desc: 'PostScript gráfica', icon: Printer },
    { id: 'pdf', label: 'PDF', desc: 'Vetorial em mm/cm', icon: FileText },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="export-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55 backdrop-blur-[1px]"
    >
      <div className="w-full max-w-3xl max-h-[92vh] overflow-y-auto rounded-2xl bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E] shadow-2xl">
        <div className="flex items-center justify-between px-6 py-4 border-b border-[#E4E7EC] dark:border-[#23252E]">
          <div>
            <h2 id="export-modal-title" className="text-lg font-bold text-[#0F1117] dark:text-white">
              Exportar QR Code para impressão
            </h2>
            <p className="text-xs text-[#667085] dark:text-[#8E95A5] mt-0.5">
              {qr.name} · <span className="font-mono">/q/{qr.slug}</span>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar janela de exportação"
            className="p-2 rounded-lg text-[#667085] hover:text-[#0F1117] dark:hover:text-white hover:bg-[#F2F4F7] dark:hover:bg-[#1C1E26] transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-6 grid grid-cols-1 md:grid-cols-12 gap-6">
          {/* Left: Export Settings */}
          <div className="md:col-span-7 space-y-5">
            {/* Format Picker */}
            <div className="space-y-2">
              <span className="block text-xs font-semibold text-[#475467] dark:text-[#A1A7B8]">
                Formato do arquivo
              </span>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {formatButtons.map((btn) => {
                  const Icon = btn.icon;
                  const active = opts.format === btn.id;
                  return (
                    <button
                      key={btn.id}
                      type="button"
                      onClick={() => setOpts((prev) => ({ ...prev, format: btn.id }))}
                      className={`p-3 rounded-xl border text-left transition-colors ${
                        active
                          ? 'border-[#1060F0] bg-[#1060F0]/5 dark:bg-[#1060F0]/15'
                          : 'border-[#E4E7EC] dark:border-[#23252E] hover:border-[#CBD5E1] dark:hover:border-[#343846]'
                      }`}
                    >
                      <Icon
                        className={`w-4 h-4 mb-1.5 ${
                          active ? 'text-[#1060F0]' : 'text-[#667085] dark:text-[#8E95A5]'
                        }`}
                      />
                      <div className="text-sm font-bold text-[#0F1117] dark:text-white">
                        {btn.label}
                      </div>
                      <div className="text-[11px] text-[#667085] dark:text-[#8E95A5] leading-tight">
                        {btn.desc}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Physical Dimensions & Unit */}
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label
                  htmlFor="exp-width"
                  className="block text-xs font-medium text-[#475467] dark:text-[#A1A7B8] mb-1"
                >
                  Largura
                </label>
                <input
                  id="exp-width"
                  type="number"
                  min={1}
                  max={opts.unit === 'cm' ? 200 : 2000}
                  step="0.5"
                  value={opts.width}
                  onChange={(e) => {
                    const val = Math.max(1, Number(e.target.value) || 1);
                    setOpts((prev) => ({ ...prev, width: val, height: val }));
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-[#2A2D38] bg-white dark:bg-[#16181F] text-sm font-mono tabular-nums text-[#0F1117] dark:text-white"
                />
              </div>
              <div>
                <label
                  htmlFor="exp-height"
                  className="block text-xs font-medium text-[#475467] dark:text-[#A1A7B8] mb-1"
                >
                  Altura
                </label>
                <input
                  id="exp-height"
                  type="number"
                  min={1}
                  max={opts.unit === 'cm' ? 200 : 2000}
                  step="0.5"
                  value={opts.height}
                  onChange={(e) =>
                    setOpts((prev) => ({ ...prev, height: Math.max(1, Number(e.target.value) || 1) }))
                  }
                  className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-[#2A2D38] bg-white dark:bg-[#16181F] text-sm font-mono tabular-nums text-[#0F1117] dark:text-white"
                />
              </div>
              <div>
                <label
                  htmlFor="exp-unit"
                  className="block text-xs font-medium text-[#475467] dark:text-[#A1A7B8] mb-1"
                >
                  Unidade
                </label>
                <select
                  id="exp-unit"
                  value={opts.unit}
                  onChange={(e) => {
                    const nextUnit = e.target.value as 'mm' | 'cm';
                    setOpts((prev) => ({
                      ...prev,
                      unit: nextUnit,
                      width: nextUnit === 'mm' ? prev.width * 10 : Number((prev.width / 10).toFixed(1)),
                      height: nextUnit === 'mm' ? prev.height * 10 : Number((prev.height / 10).toFixed(1)),
                    }));
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-[#2A2D38] bg-white dark:bg-[#16181F] text-sm text-[#0F1117] dark:text-white"
                >
                  <option value="cm">Centímetros (cm)</option>
                  <option value="mm">Milímetros (mm)</option>
                </select>
              </div>
            </div>

            {/* DPI Selector (for PNG) */}
            {opts.format === 'png' && (
              <div className="space-y-2">
                <span className="block text-xs font-medium text-[#475467] dark:text-[#A1A7B8]">
                  Resolução de impressão (DPI)
                </span>
                <div className="grid grid-cols-3 gap-2">
                  {([300, 600, 1200] as const).map((dpi) => (
                    <button
                      key={dpi}
                      type="button"
                      onClick={() => setOpts((prev) => ({ ...prev, dpi }))}
                      className={`py-2 px-3 rounded-lg border text-xs font-mono font-semibold transition-colors ${
                        opts.dpi === dpi
                          ? 'border-[#1060F0] bg-[#1060F0] text-white'
                          : 'border-[#E4E7EC] dark:border-[#2A2D38] text-[#475467] dark:text-[#A1A7B8] hover:border-[#1060F0]'
                      }`}
                    >
                      {dpi} DPI
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* Output Dimensions Summary */}
            <div className="p-3.5 rounded-xl bg-[#F8F9FB] dark:bg-[#16181F] border border-[#E4E7EC] dark:border-[#23252E] text-xs space-y-1">
              <div className="flex justify-between">
                <span className="text-[#667085] dark:text-[#8E95A5]">Dimensão física:</span>
                <span className="font-mono tabular-nums font-medium text-[#0F1117] dark:text-white">
                  {dims.widthMm} × {dims.heightMm} mm ({(dims.widthMm / 10).toFixed(1)} ×{' '}
                  {(dims.heightMm / 10).toFixed(1)} cm)
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-[#667085] dark:text-[#8E95A5]">Espessura / Margem:</span>
                <span className="font-mono tabular-nums font-medium text-[#0F1117] dark:text-white">
                  {getModuleThicknessSpec(effectiveAppearance.moduleThickness).label} ·{' '}
                  {effectiveAppearance.marginModules} módulos
                </span>
              </div>
              {opts.format === 'png' && (
                <div className="flex justify-between">
                  <span className="text-[#667085] dark:text-[#8E95A5]">Saída em pixels ({opts.dpi} DPI):</span>
                  <span className="font-mono tabular-nums font-semibold text-[#1060F0]">
                    {dims.widthPx} × {dims.heightPx} px
                  </span>
                </div>
              )}
              {opts.format === 'eps' && effectiveAppearance.logoUrl && (
                <p className="text-[11px] text-amber-700 dark:text-amber-400 pt-1">
                  Nota: o EPS vetorial exporta a geometria vetorial limpa do QR Code com a zona central preservada para inserção do logotipo vetorial na arte final da gráfica.
                </p>
              )}
            </div>

            {/* Background / Transparency */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex items-center gap-2 cursor-pointer text-xs text-[#475467] dark:text-[#A1A7B8]">
                <input
                  type="checkbox"
                  checked={opts.transparentBg}
                  onChange={(e) => setOpts((prev) => ({ ...prev, transparentBg: e.target.checked }))}
                  className="w-4 h-4 accent-[#1060F0]"
                />
                <span>Exportar com fundo transparente</span>
              </label>

              {!opts.transparentBg && (
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-[#667085] dark:text-[#8E95A5]">Fundo:</span>
                  <input
                    type="color"
                    aria-label="Cor de fundo da exportação"
                    value={opts.bgColor}
                    onChange={(e) =>
                      setOpts((prev) => ({ ...prev, bgColor: e.target.value.toUpperCase() }))
                    }
                    className="w-7 h-7 rounded border border-[#E4E7EC] dark:border-[#2A2D38] cursor-pointer"
                  />
                  <span className="font-mono text-[#0F1117] dark:text-white">{opts.bgColor}</span>
                </div>
              )}
            </div>
          </div>

          {/* Right: Live Preview & Readability Gate */}
          <div className="md:col-span-5 flex flex-col items-center justify-between gap-4 p-4 rounded-xl bg-[#F8F9FB] dark:bg-[#16181F] border border-[#E4E7EC] dark:border-[#23252E]">
            <QrPreviewCanvas
              content={permanentUrl}
              appearance={effectiveAppearance}
              size={210}
              physicalWidthMm={dims.widthMm}
              showReadabilityBadge
            />

            {readability && (
              <div className="w-full space-y-2 text-xs">
                {readability.readable ? (
                  <div className="flex items-start gap-2 text-emerald-700 dark:text-emerald-400">
                    <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>Aprovado na verificação automática de leitura (jsQR).</span>
                  </div>
                ) : (
                  <div className="p-2.5 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-red-700 dark:text-red-300 space-y-1">
                    <div className="flex items-center gap-1.5 font-semibold">
                      <XCircle className="w-4 h-4 shrink-0" />
                      <span>Exportação bloqueada para impressão</span>
                    </div>
                    {readability.issues.map((issue, idx) => (
                      <p key={idx}>{issue}</p>
                    ))}
                  </div>
                )}

                {readability.warnings.map((w, idx) => (
                  <div key={idx} className="flex items-start gap-1.5 text-amber-700 dark:text-amber-400">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{w}</span>
                  </div>
                ))}

                {domainInfo.isTemporaryPlatformHost && (
                  <div className="flex items-start gap-1.5 text-amber-700 dark:text-amber-400">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>
                      Este arquivo codifica um domínio temporário ({domainInfo.hostname}). Antes de
                      imprimir embalagens definitivas, configure seu domínio próprio curto em
                      Configurações.
                    </span>
                  </div>
                )}

                <p className="text-[11px] text-[#667085] dark:text-[#8E95A5] leading-relaxed">
                  Recomendação gráfica: realize testes de leitura com amostras impressas antes de
                  produzir tiragens comerciais.
                </p>
              </div>
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-6 py-4 border-t border-[#E4E7EC] dark:border-[#23252E] flex items-center justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg text-sm font-medium text-[#475467] dark:text-[#A1A7B8] hover:bg-[#F2F4F7] dark:hover:bg-[#1C1E26] transition-colors"
          >
            Fechar
          </button>
          <button
            type="button"
            disabled={isPrintBlocked || exporting}
            onClick={handleDownload}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-lg text-sm font-semibold text-white bg-[#1060F0] hover:bg-[#0D50CE] disabled:opacity-50 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>
              {exporting
                ? 'Gerando arquivo...'
                : `Baixar ${opts.format.toUpperCase()} aprovado`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}

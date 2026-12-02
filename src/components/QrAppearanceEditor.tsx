import { useCallback, useState } from 'react';
import {
  CheckCircle2,
  AlertTriangle,
  XCircle,
  ShieldCheck,
  Image as ImageIcon,
  Trash2,
  RotateCcw,
} from 'lucide-react';
import {
  DEFAULT_QR_APPEARANCE,
  type LogoAsset,
  type QrAppearance,
  type QrErrorCorrection,
  type ReadabilityResult,
} from '../types';
import {
  MODULE_THICKNESS_OPTIONS,
  getModuleThicknessSpec,
  isValidHexColor,
} from '../utils/validation';
import { QrPreviewCanvas } from './QrPreviewCanvas';

interface QrAppearanceEditorProps {
  value: QrAppearance;
  onChange: (next: QrAppearance) => void;
  previewUrl: string;
  logos: LogoAsset[];
  onNavigateToLogos?: () => void;
  onReadabilityChange?: (res: ReadabilityResult) => void;
}

const PRESET_COLORS = ['#000000', '#1060F0', '#6030D0', '#C000C0', '#111827', '#0F766E'];

export function QrAppearanceEditor({
  value,
  onChange,
  previewUrl,
  logos,
  onNavigateToLogos,
  onReadabilityChange,
}: QrAppearanceEditorProps) {
  const [readability, setReadability] = useState<ReadabilityResult | null>(null);
  const [fgHexInput, setFgHexInput] = useState(value.fgColor);
  const [bgHexInput, setBgHexInput] = useState(value.bgColor);

  const handleReadability = useCallback(
    (res: ReadabilityResult) => {
      setReadability(res);
      onReadabilityChange?.(res);
    },
    [onReadabilityChange]
  );

  const update = (patch: Partial<QrAppearance>) => {
    const next: QrAppearance = { ...value, ...patch };
    if (next.logoUrl && next.errorCorrection !== 'H') {
      next.errorCorrection = 'H';
    }
    onChange(next);
  };

  const applyClassicSafePreset = () => {
    setFgHexInput('#000000');
    setBgHexInput('#FFFFFF');
    onChange({
      ...DEFAULT_QR_APPEARANCE,
      model: 'classic',
      moduleThickness: 'reinforced',
      fgColor: '#000000',
      bgColor: '#FFFFFF',
      transparentBg: false,
      errorCorrection: 'H',
      marginModules: 4,
      logoId: '',
      logoUrl: '',
    });
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
      {/* Left: Controls */}
      <div className="xl:col-span-7 space-y-6">
        {/* Model Selector (Model 1 Classic vs Model 2 Rounded Corners) */}
        <section className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[#0F1117] dark:text-white">
              Modelo estrutural do QR Code
            </h3>
            <button
              type="button"
              onClick={applyClassicSafePreset}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1060F0] hover:text-[#0D50CE] transition-colors whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              Clássico sem logotipo (máxima legibilidade)
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => update({ model: 'classic' })}
              className={`text-left p-4 rounded-xl border transition-colors ${
                value.model === 'classic'
                  ? 'border-[#1060F0] bg-[#1060F0]/5 dark:bg-[#1060F0]/12'
                  : 'border-[#E4E7EC] dark:border-[#23252E] bg-white dark:bg-[#16181F] hover:border-[#CBD5E1] dark:hover:border-[#343846]'
              }`}
            >
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-sm font-semibold text-[#0F1117] dark:text-white">
                  Modelo 1 — Clássico
                </span>
                {value.model === 'classic' && (
                  <CheckCircle2 className="w-4 h-4 text-[#1060F0] shrink-0" />
                )}
              </div>
              <p className="text-xs text-[#667085] dark:text-[#8E95A5] leading-relaxed">
                Marcadores de canto quadrados tradicionais e módulos internos quadrados de máxima compatibilidade.
              </p>
            </button>

            <button
              type="button"
              onClick={() => update({ model: 'rounded_corners' })}
              className={`text-left p-4 rounded-xl border transition-colors ${
                value.model === 'rounded_corners'
                  ? 'border-[#1060F0] bg-[#1060F0]/5 dark:bg-[#1060F0]/12'
                  : 'border-[#E4E7EC] dark:border-[#23252E] bg-white dark:bg-[#16181F] hover:border-[#CBD5E1] dark:hover:border-[#343846]'
              }`}
            >
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-sm font-semibold text-[#0F1117] dark:text-white">
                  Modelo 2 — Cantos arredondados
                </span>
                {value.model === 'rounded_corners' && (
                  <CheckCircle2 className="w-4 h-4 text-[#1060F0] shrink-0" />
                )}
              </div>
              <p className="text-xs text-[#667085] dark:text-[#8E95A5] leading-relaxed">
                Apenas os marcadores dos cantos são arredondados. O interior permanece rigorosamente clássico e quadrado.
              </p>
            </button>
          </div>
        </section>

        {/* Module Visual Thickness (Espessura dos módulos) */}
        <section className="space-y-3 pt-5 border-t border-[#E4E7EC] dark:border-[#23252E]">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h3 className="text-sm font-semibold text-[#0F1117] dark:text-white">
              Espessura dos módulos
            </h3>
            <span className="text-xs text-[#667085] dark:text-[#8E95A5]">
              Controla o preenchimento dos quadrados para impressão profissional
            </span>
          </div>

          <div
            role="radiogroup"
            aria-label="Espessura dos módulos"
            className="grid grid-cols-1 sm:grid-cols-3 gap-3"
          >
            {MODULE_THICKNESS_OPTIONS.map((opt) => {
              const selected = (value.moduleThickness || 'standard') === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => update({ moduleThickness: opt.id })}
                  className={`text-left p-3.5 rounded-xl border transition-colors ${
                    selected
                      ? 'border-[#1060F0] bg-[#1060F0]/5 dark:bg-[#1060F0]/12'
                      : 'border-[#E4E7EC] dark:border-[#23252E] bg-white dark:bg-[#16181F] hover:border-[#CBD5E1] dark:hover:border-[#343846]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-sm font-semibold text-[#0F1117] dark:text-white">
                      {opt.label}
                    </span>
                    {selected && <CheckCircle2 className="w-4 h-4 text-[#1060F0] shrink-0" />}
                  </div>
                  <p className="text-xs text-[#667085] dark:text-[#8E95A5] leading-relaxed">
                    {opt.description}
                  </p>
                </button>
              );
            })}
          </div>
        </section>

        {/* Colors & Transparent Background */}
        <section className="space-y-4 pt-5 border-t border-[#E4E7EC] dark:border-[#23252E]">
          <h3 className="text-sm font-semibold text-[#0F1117] dark:text-white">
            Cores e contraste
          </h3>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-2">
              <label
                htmlFor="qr-fg-hex"
                className="block text-xs font-medium text-[#475467] dark:text-[#A1A7B8]"
              >
                Cor dos módulos (HEX)
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  aria-label="Seletor de cor dos módulos"
                  value={value.fgColor}
                  onChange={(e) => {
                    const hex = e.target.value.toUpperCase();
                    setFgHexInput(hex);
                    update({ fgColor: hex });
                  }}
                  className="w-10 h-10 rounded-lg border border-[#E4E7EC] dark:border-[#2A2D38] cursor-pointer bg-transparent p-0.5 shrink-0"
                />
                <input
                  id="qr-fg-hex"
                  type="text"
                  value={fgHexInput}
                  onChange={(e) => {
                    const raw = e.target.value.toUpperCase();
                    setFgHexInput(raw);
                    if (isValidHexColor(raw)) {
                      update({ fgColor: raw });
                    }
                  }}
                  onBlur={() => setFgHexInput(value.fgColor)}
                  maxLength={7}
                  placeholder="#000000"
                  className="flex-1 px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-[#2A2D38] bg-white dark:bg-[#16181F] text-sm font-mono text-[#0F1117] dark:text-white focus:outline-none focus:border-[#1060F0]"
                />
              </div>
              <div className="flex items-center gap-1.5 pt-1">
                {PRESET_COLORS.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    aria-label={`Usar cor ${hex}`}
                    onClick={() => {
                      setFgHexInput(hex);
                      update({ fgColor: hex });
                    }}
                    className={`w-6 h-6 rounded-md border transition-transform ${
                      value.fgColor.toUpperCase() === hex
                        ? 'scale-110 ring-2 ring-[#1060F0] border-white'
                        : 'border-[#D0D5DD] dark:border-[#343846]'
                    }`}
                    style={{ backgroundColor: hex }}
                  />
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <label
                htmlFor="qr-bg-hex"
                className="block text-xs font-medium text-[#475467] dark:text-[#A1A7B8]"
              >
                Cor do fundo (HEX)
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  aria-label="Seletor de cor do fundo"
                  value={value.bgColor}
                  disabled={value.transparentBg}
                  onChange={(e) => {
                    const hex = e.target.value.toUpperCase();
                    setBgHexInput(hex);
                    update({ bgColor: hex });
                  }}
                  className="w-10 h-10 rounded-lg border border-[#E4E7EC] dark:border-[#2A2D38] cursor-pointer bg-transparent p-0.5 shrink-0 disabled:opacity-40"
                />
                <input
                  id="qr-bg-hex"
                  type="text"
                  disabled={value.transparentBg}
                  value={bgHexInput}
                  onChange={(e) => {
                    const raw = e.target.value.toUpperCase();
                    setBgHexInput(raw);
                    if (isValidHexColor(raw)) {
                      update({ bgColor: raw });
                    }
                  }}
                  onBlur={() => setBgHexInput(value.bgColor)}
                  maxLength={7}
                  placeholder="#FFFFFF"
                  className="flex-1 px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-[#2A2D38] bg-white dark:bg-[#16181F] text-sm font-mono text-[#0F1117] dark:text-white focus:outline-none focus:border-[#1060F0] disabled:opacity-50"
                />
              </div>
              <label className="inline-flex items-center gap-2 pt-1 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={value.transparentBg}
                  onChange={(e) => update({ transparentBg: e.target.checked })}
                  className="w-4 h-4 rounded accent-[#1060F0]"
                />
                <span className="text-xs text-[#475467] dark:text-[#A1A7B8]">
                  Fundo transparente (para exportações PNG, SVG, EPS e PDF)
                </span>
              </label>
            </div>
          </div>
        </section>

        {/* Logo Selection & Protection */}
        <section className="space-y-4 pt-5 border-t border-[#E4E7EC] dark:border-[#23252E]">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-[#0F1117] dark:text-white">
              Logotipo central
            </h3>
            {value.logoUrl && (
              <button
                type="button"
                onClick={() => update({ logoId: '', logoUrl: '' })}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-red-600 dark:text-red-400 hover:underline"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Remover logotipo
              </button>
            )}
          </div>

          {logos.length === 0 ? (
            <div className="p-4 rounded-xl border border-dashed border-[#D0D5DD] dark:border-[#2A2D38] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <ImageIcon className="w-5 h-5 text-[#667085] shrink-0" />
                <p className="text-xs text-[#667085] dark:text-[#8E95A5]">
                  Nenhum logotipo enviado ainda na sua Biblioteca de Logotipos.
                </p>
              </div>
              {onNavigateToLogos && (
                <button
                  type="button"
                  onClick={onNavigateToLogos}
                  className="px-3 py-1.5 rounded-lg text-xs font-medium text-[#1060F0] border border-[#1060F0]/30 hover:bg-[#1060F0]/10 transition-colors whitespace-nowrap self-start sm:self-auto"
                >
                  Abrir biblioteca
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              <button
                type="button"
                onClick={() => update({ logoId: '', logoUrl: '' })}
                className={`p-3 rounded-xl border text-center transition-colors ${
                  !value.logoUrl
                    ? 'border-[#1060F0] bg-[#1060F0]/5 dark:bg-[#1060F0]/12'
                    : 'border-[#E4E7EC] dark:border-[#23252E] hover:border-[#CBD5E1] dark:hover:border-[#343846]'
                }`}
              >
                <div className="h-12 flex items-center justify-center text-xs font-medium text-[#667085] dark:text-[#8E95A5]">
                  Sem logo
                </div>
                <p className="text-[11px] font-medium text-[#0F1117] dark:text-white truncate mt-1">
                  Padrão limpo
                </p>
              </button>

              {logos.map((logo) => {
                const selected = value.logoId === logo.id || value.logoUrl === logo.secureUrl;
                return (
                  <button
                    key={logo.id}
                    type="button"
                    onClick={() =>
                      update({
                        logoId: logo.id,
                        logoUrl: logo.secureUrl,
                        errorCorrection: 'H',
                      })
                    }
                    className={`p-3 rounded-xl border text-center transition-colors ${
                      selected
                        ? 'border-[#1060F0] bg-[#1060F0]/5 dark:bg-[#1060F0]/12'
                        : 'border-[#E4E7EC] dark:border-[#23252E] hover:border-[#CBD5E1] dark:hover:border-[#343846]'
                    }`}
                  >
                    <div className="h-12 flex items-center justify-center checkerboard-bg rounded-md p-1.5">
                      <img
                        src={logo.secureUrl}
                        alt={logo.name}
                        referrerPolicy="no-referrer"
                        className="max-h-full max-w-full object-contain"
                      />
                    </div>
                    <p className="text-[11px] font-medium text-[#0F1117] dark:text-white truncate mt-1.5">
                      {logo.name}
                    </p>
                  </button>
                );
              })}
            </div>
          )}

          {value.logoUrl && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2">
              <div className="space-y-1.5">
                <div className="flex justify-between text-xs">
                  <label htmlFor="logo-size-slider" className="font-medium text-[#475467] dark:text-[#A1A7B8]">
                    Tamanho do logotipo
                  </label>
                  <span className="font-mono tabular-nums text-[#0F1117] dark:text-white">
                    {Math.round(value.logoSizeRatio * 100)}%
                  </span>
                </div>
                <input
                  id="logo-size-slider"
                  type="range"
                  min={12}
                  max={25}
                  step={1}
                  value={Math.round(value.logoSizeRatio * 100)}
                  onChange={(e) => update({ logoSizeRatio: Number(e.target.value) / 100 })}
                  className="w-full accent-[#1060F0]"
                />
                <p className="text-[11px] text-[#667085] dark:text-[#8E95A5]">
                  Limitado a 25% para preservar a margem de correção de erros.
                </p>
              </div>

              <div className="space-y-1.5">
                <div className="flex justify-between text-xs">
                  <label htmlFor="logo-pad-slider" className="font-medium text-[#475467] dark:text-[#A1A7B8]">
                    Área de proteção da logo
                  </label>
                  <span className="font-mono tabular-nums text-[#0F1117] dark:text-white">
                    {value.logoPaddingModules} mód.
                  </span>
                </div>
                <input
                  id="logo-pad-slider"
                  type="range"
                  min={0}
                  max={4}
                  step={1}
                  value={value.logoPaddingModules}
                  onChange={(e) => update({ logoPaddingModules: Number(e.target.value) })}
                  className="w-full accent-[#1060F0]"
                />
              </div>
            </div>
          )}
        </section>

        {/* Quiet Zone Margin & Error Correction */}
        <section className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-5 border-t border-[#E4E7EC] dark:border-[#23252E]">
          <div className="space-y-1.5">
            <div className="flex justify-between text-xs">
              <label htmlFor="qr-margin-slider" className="font-medium text-[#475467] dark:text-[#A1A7B8]">
                Margem externa (zona de silêncio)
              </label>
              <span className="font-mono tabular-nums text-[#0F1117] dark:text-white">
                {value.marginModules} módulos
              </span>
            </div>
            <input
              id="qr-margin-slider"
              type="range"
              min={4}
              max={10}
              step={1}
              value={value.marginModules}
              onChange={(e) => update({ marginModules: Number(e.target.value) })}
              className="w-full accent-[#1060F0]"
            />
            <p className="text-[11px] text-[#667085] dark:text-[#8E95A5]">
              Mínimo obrigatório de 4 módulos conforme norma ISO/IEC 18004.
            </p>
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="qr-ec-select"
              className="block text-xs font-medium text-[#475467] dark:text-[#A1A7B8]"
            >
              Nível de correção de erros
            </label>
            <select
              id="qr-ec-select"
              value={value.logoUrl ? 'H' : value.errorCorrection}
              disabled={Boolean(value.logoUrl)}
              onChange={(e) => update({ errorCorrection: e.target.value as QrErrorCorrection })}
              className="w-full px-3 py-2 rounded-lg border border-[#E4E7EC] dark:border-[#2A2D38] bg-white dark:bg-[#16181F] text-sm text-[#0F1117] dark:text-white focus:outline-none focus:border-[#1060F0] disabled:opacity-60"
            >
              <option value="H">H — Alto (30% de recuperação · Padrão com logo)</option>
              <option value="Q">Q — Quartil (25% de recuperação)</option>
              <option value="M">M — Médio (15% de recuperação)</option>
              <option value="L">L — Baixo (7% de recuperação)</option>
            </select>
            {value.logoUrl && (
              <p className="text-[11px] text-[#6030D0] dark:text-[#9D7BFF]">
                Travado em nível H automaticamente enquanto houver logotipo central.
              </p>
            )}
          </div>
        </section>
      </div>

      {/* Right: Real-Time Preview & Readability Audit */}
      <div className="xl:col-span-5 xl:sticky xl:top-6">
        <div className="rounded-xl bg-[#F8F9FB] dark:bg-[#16181F] border border-[#E4E7EC] dark:border-[#23252E] p-6 flex flex-col items-center gap-4">
          <div className="w-full flex items-center justify-between text-xs text-[#667085] dark:text-[#8E95A5]">
            <span className="font-medium text-[#0F1117] dark:text-white">
              Pré-visualização em tempo real
            </span>
            <span className="font-mono text-right">
              EC {value.logoUrl ? 'H' : value.errorCorrection} ·{' '}
              {getModuleThicknessSpec(value.moduleThickness).label} · Margem {value.marginModules}m
            </span>
          </div>

          <QrPreviewCanvas
            content={previewUrl}
            appearance={value}
            size={250}
            showReadabilityBadge
            onReadabilityChange={handleReadability}
          />

          <div className="w-full pt-3 border-t border-[#E4E7EC] dark:border-[#23252E] space-y-2.5 text-xs">
            <div className="flex items-center gap-2 font-semibold text-[#0F1117] dark:text-white">
              <ShieldCheck className="w-4 h-4 text-[#1060F0]" />
              <span>Verificação de segurança para impressão</span>
            </div>

            {readability && readability.issues.length > 0 && (
              <div className="space-y-1.5 text-red-700 dark:text-red-400">
                {readability.issues.map((issue, i) => (
                  <div key={i} className="flex items-start gap-2">
                    <XCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{issue}</span>
                  </div>
                ))}
              </div>
            )}

            {readability && readability.warnings.length > 0 && (
              <div className="space-y-1.5 text-amber-700 dark:text-amber-400">
                {readability.warnings.map((warn, i) => (
                  <div key={i} className="flex items-start gap-2">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{warn}</span>
                  </div>
                ))}
              </div>
            )}

            {readability && readability.readable && readability.issues.length === 0 && (
              <p className="text-[#667085] dark:text-[#8E95A5] leading-relaxed">
                Leitura digital confirmada. Realize sempre um teste físico com amostra impressa no
                substrato final antes da produção em larga escala.
              </p>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

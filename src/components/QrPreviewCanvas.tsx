import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, AlertTriangle, XCircle } from 'lucide-react';
import type { QrAppearance, ReadabilityResult } from '../types';
import {
  loadImageElement,
  renderQrToCanvas,
  verifyQrReadabilityInBrowser,
} from '../utils/qrEngine';

interface QrPreviewCanvasProps {
  content: string;
  appearance: QrAppearance;
  size?: number;
  physicalWidthMm?: number;
  showReadabilityBadge?: boolean;
  onReadabilityChange?: (result: ReadabilityResult) => void;
  className?: string;
}

export function QrPreviewCanvas({
  content,
  appearance,
  size = 260,
  physicalWidthMm,
  showReadabilityBadge = false,
  onReadabilityChange,
  className = '',
}: QrPreviewCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [readability, setReadability] = useState<ReadabilityResult | null>(null);

  useEffect(() => {
    let cancelled = false;
    const renderSize = Math.max(320, size * 2);

    async function draw() {
      const logoImg = appearance.logoUrl ? await loadImageElement(appearance.logoUrl) : null;
      if (cancelled) return;

      if (canvasRef.current) {
        renderQrToCanvas(canvasRef.current, content, appearance, {
          widthPx: renderSize,
          heightPx: renderSize,
          logoImage: logoImg,
        });
      }

      if (showReadabilityBadge || onReadabilityChange) {
        const res = verifyQrReadabilityInBrowser(content, appearance, logoImg, {
          physicalWidthMm,
        });
        if (!cancelled) {
          setReadability(res);
          onReadabilityChange?.(res);
        }
      }
    }

    void draw();
    return () => {
      cancelled = true;
    };
  }, [
    content,
    appearance.model,
    appearance.moduleThickness,
    appearance.fgColor,
    appearance.bgColor,
    appearance.transparentBg,
    appearance.errorCorrection,
    appearance.marginModules,
    appearance.logoUrl,
    appearance.logoSizeRatio,
    appearance.logoPaddingModules,
    size,
    physicalWidthMm,
    showReadabilityBadge,
    onReadabilityChange,
  ]);

  return (
    <div className={`inline-flex flex-col items-center gap-3 ${className}`}>
      <div
        className={`rounded-xl overflow-hidden border border-[#E4E7EC] dark:border-[#2A2D38] ${
          appearance.transparentBg ? 'checkerboard-bg' : ''
        }`}
        style={{ width: size, height: size }}
      >
        <canvas
          ref={canvasRef}
          aria-label="Pré-visualização do QR Code dinâmico"
          data-testid="qr-preview-canvas"
          className="w-full h-full block"
        />
      </div>

      {showReadabilityBadge && readability && (
        <div className="w-full max-w-[300px] text-xs">
          {readability.readable && readability.warnings.length === 0 ? (
            <div className="flex items-center justify-center gap-1.5 text-emerald-700 dark:text-emerald-400 font-medium">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>Leitura verificada (jsQR) · Contraste {readability.contrastRatio}:1</span>
            </div>
          ) : readability.readable ? (
            <div className="flex items-center justify-center gap-1.5 text-amber-700 dark:text-amber-400 font-medium">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>Legível com avisos · Contraste {readability.contrastRatio}:1</span>
            </div>
          ) : (
            <div className="flex items-center justify-center gap-1.5 text-red-700 dark:text-red-400 font-medium">
              <XCircle className="w-4 h-4 shrink-0" />
              <span>Falha no teste de leitura (jsQR)</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

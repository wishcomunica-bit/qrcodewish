import type { LogoValidationReport } from '../types';

const MAX_BYTES = 5 * 1024 * 1024; // 5 MB

/**
 * Validates an uploaded logo file locally BEFORE upload:
 * - Format (PNG, SVG, JPG, JPEG)
 * - File size (<= 5 MB)
 * - Native dimensions (without artificial upscaling!)
 * - 1:1 aspect ratio check
 * - Transparency detection (alpha channel pixel scan for PNG / SVG)
 * - Image integrity check
 */
export async function validateLogoFile(file: File): Promise<LogoValidationReport> {
  const errors: string[] = [];
  const warnings: string[] = [];

  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  const mime = file.type.toLowerCase();

  let format: LogoValidationReport['format'] = null;
  if (mime === 'image/png' || ext === 'png') format = 'png';
  else if (mime === 'image/svg+xml' || ext === 'svg') format = 'svg';
  else if (mime === 'image/jpeg' || ext === 'jpg' || ext === 'jpeg') {
    format = ext === 'jpeg' ? 'jpeg' : 'jpg';
  }

  if (!format) {
    errors.push('Formato não suportado. Envie arquivos PNG, SVG, JPG ou JPEG.');
    return {
      valid: false,
      format: null,
      width: 0,
      height: 0,
      bytes: file.size,
      hasAlpha: false,
      aspectRatio: 0,
      errors,
      warnings,
    };
  }

  if (file.size === 0) {
    errors.push('O arquivo está vazio ou corrompido.');
  } else if (file.size > MAX_BYTES) {
    errors.push(
      `O arquivo excede o tamanho máximo sugerido de 5 MB (atual: ${(file.size / (1024 * 1024)).toFixed(2)} MB).`
    );
  }

  if (format === 'jpg' || format === 'jpeg') {
    warnings.push('Formato JPG/JPEG não suporta transparência. Para melhor acabamento no centro do QR Code, prefira PNG com fundo transparente ou SVG.');
  }

  // Decode image natively to check integrity, real dimensions, aspect ratio, and transparency
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Falha ao decodificar imagem.'));
      el.src = objectUrl;
    });

    const width = img.naturalWidth || 0;
    const height = img.naturalHeight || 0;

    if (width < 1 || height < 1) {
      errors.push('Não foi possível ler as dimensões reais da imagem. Verifique a integridade do arquivo.');
      return {
        valid: false,
        format,
        width: 0,
        height: 0,
        bytes: file.size,
        hasAlpha: false,
        aspectRatio: 0,
        errors,
        warnings,
      };
    }

    const aspectRatio = Number((width / height).toFixed(2));
    if (Math.abs(aspectRatio - 1) > 0.08) {
      warnings.push(
        `Proporção atual ${width}×${height}px (${aspectRatio}:1). A proporção recomendada é 1:1 (quadrada) para melhor centralização no QR Code.`
      );
    }

    if (format !== 'svg' && (width < 256 || height < 256)) {
      warnings.push(
        `Resolução baixa detectada (${width}×${height}px). O sistema não ampliará artificialmente a imagem. Para impressão nítida em 300–1200 DPI, recomenda-se 1024×1024px.`
      );
    } else if (format !== 'svg' && (width < 512 || height < 512)) {
      warnings.push(
        `Resolução intermediária (${width}×${height}px). Recomendado: 1024×1024px para exportações de alta definição.`
      );
    }

    // Check alpha channel presence
    let hasAlpha = format === 'svg';
    if (format === 'png') {
      const sampleSize = Math.min(256, Math.max(width, height));
      const canvas = document.createElement('canvas');
      canvas.width = sampleSize;
      canvas.height = sampleSize;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        ctx.clearRect(0, 0, sampleSize, sampleSize);
        ctx.drawImage(img, 0, 0, sampleSize, sampleSize);
        const pixels = ctx.getImageData(0, 0, sampleSize, sampleSize).data;
        for (let i = 3; i < pixels.length; i += 4) {
          if (pixels[i] < 250) {
            hasAlpha = true;
            break;
          }
        }
      }
      if (!hasAlpha) {
        warnings.push('Nenhuma transparência detectada neste PNG. Prefira logotipos com fundo transparente.');
      }
    }

    return {
      valid: errors.length === 0,
      format,
      width,
      height,
      bytes: file.size,
      hasAlpha,
      aspectRatio,
      errors,
      warnings,
    };
  } catch {
    errors.push('Imagem corrompida ou ilegível. Envie outro arquivo válido.');
    return {
      valid: false,
      format,
      width: 0,
      height: 0,
      bytes: file.size,
      hasAlpha: false,
      aspectRatio: 0,
      errors,
      warnings,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/**
 * Performs a real server-signed upload directly to Cloudinary without ever exposing API Secret to the browser.
 */
export async function uploadLogoToCloudinary(
  file: File,
  idToken: string
): Promise<{
  secureUrl: string;
  publicId: string;
  width: number;
  height: number;
  bytes: number;
  format: 'png' | 'svg' | 'jpg' | 'jpeg';
}> {
  const signRes = await fetch('/api/cloudinary/sign', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({}),
  });

  const signData = await signRes.json();
  if (!signRes.ok) {
    throw new Error(signData.error || 'Não foi possível gerar a assinatura segura do Cloudinary.');
  }

  const form = new FormData();
  form.append('file', file);
  form.append('api_key', signData.apiKey);
  form.append('timestamp', String(signData.timestamp));
  form.append('signature', signData.signature);
  form.append('folder', signData.folder);

  const uploadRes = await fetch(
    `https://api.cloudinary.com/v1_1/${encodeURIComponent(signData.cloudName)}/image/upload`,
    {
      method: 'POST',
      body: form,
    }
  );

  const uploaded = await uploadRes.json();
  if (!uploadRes.ok || !uploaded.secure_url) {
    throw new Error(uploaded?.error?.message || 'Falha ao enviar o logotipo para o Cloudinary.');
  }

  const rawFmt = String(uploaded.format || 'png').toLowerCase();
  const format: 'png' | 'svg' | 'jpg' | 'jpeg' =
    rawFmt === 'svg' ? 'svg' : rawFmt === 'jpg' ? 'jpg' : rawFmt === 'jpeg' ? 'jpeg' : 'png';

  return {
    secureUrl: String(uploaded.secure_url),
    publicId: String(uploaded.public_id),
    width: Number(uploaded.width || 1024),
    height: Number(uploaded.height || 1024),
    bytes: Number(uploaded.bytes || file.size),
    format,
  };
}

export async function deleteLogoFromCloudinary(publicId: string, idToken: string): Promise<void> {
  const res = await fetch('/api/cloudinary/delete', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ publicId }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || 'Falha ao remover a imagem do Cloudinary.');
  }
}

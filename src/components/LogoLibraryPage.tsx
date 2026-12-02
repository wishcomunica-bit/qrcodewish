import { useRef, useState } from 'react';
import {
  Upload,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Pencil,
  Trash2,
  Eye,
  X,
  Image as ImageIcon,
  QrCode,
  Info,
} from 'lucide-react';
import { auth } from '../lib/firebase';
import type {
  LogoAsset,
  LogoValidationReport,
  PublicInfrastructureConfig,
  QrCodeRecord,
} from '../types';
import {
  deleteLogoFromCloudinary,
  uploadLogoToCloudinary,
  validateLogoFile,
} from '../utils/logoValidator';
import {
  createLogoRecord,
  deleteLogoRecord,
  renameLogoRecord,
} from '../services/firestoreService';
import { formatDateBr } from '../utils/validation';

interface LogoLibraryPageProps {
  ownerId: string;
  logos: LogoAsset[];
  qrCodes: QrCodeRecord[];
  infraConfig: PublicInfrastructureConfig | null;
  onUseLogoInNewQr: (logo: LogoAsset) => void;
  onToast: (type: 'success' | 'error' | 'warning', message: string) => void;
}

export function LogoLibraryPage({
  ownerId,
  logos,
  qrCodes,
  infraConfig,
  onUseLogoInNewQr,
  onToast,
}: LogoLibraryPageProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [logoName, setLogoName] = useState('');
  const [validation, setValidation] = useState<LogoValidationReport | null>(null);
  const [uploading, setUploading] = useState(false);

  const [inspectLogo, setInspectLogo] = useState<LogoAsset | null>(null);
  const [renameTarget, setRenameTarget] = useState<LogoAsset | null>(null);
  const [renameInput, setRenameInput] = useState('');
  const [deleteTarget, setDeleteTarget] = useState<LogoAsset | null>(null);
  const [busyAction, setBusyAction] = useState(false);

  const cloudinaryReady = Boolean(infraConfig?.cloudinaryConfigured);

  const getReferencingQrs = (logoId: string) =>
    qrCodes.filter((q) => q.status !== 'archived' && q.appearance.logoId === logoId);

  const handleFileSelected = async (file: File | null) => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    if (!file) {
      setSelectedFile(null);
      setPreviewUrl(null);
      setValidation(null);
      return;
    }

    setSelectedFile(file);
    setPreviewUrl(URL.createObjectURL(file));
    setLogoName(file.name.replace(/\.[^.]+$/, '').slice(0, 120));
    const report = await validateLogoFile(file);
    setValidation(report);
  };

  const handleUpload = async () => {
    if (!selectedFile || !validation?.valid) return;
    if (!cloudinaryReady) {
      onToast(
        'warning',
        'Configure CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY e CLOUDINARY_API_SECRET no servidor para concluir o envio.'
      );
      return;
    }

    const user = auth.currentUser;
    if (!user) return;

    setUploading(true);
    try {
      const idToken = await user.getIdToken();
      const uploaded = await uploadLogoToCloudinary(selectedFile, idToken);
      await createLogoRecord({
        ownerId,
        name: logoName.trim() || selectedFile.name,
        secureUrl: uploaded.secureUrl,
        publicId: uploaded.publicId,
        format: uploaded.format,
        width: uploaded.width || validation.width,
        height: uploaded.height || validation.height,
        bytes: uploaded.bytes || validation.bytes,
        hasAlpha: validation.hasAlpha,
      });

      onToast('success', 'Logotipo enviado ao Cloudinary e salvo na biblioteca.');
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setSelectedFile(null);
      setPreviewUrl(null);
      setLogoName('');
      setValidation(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Falha ao enviar logotipo.');
    } finally {
      setUploading(false);
    }
  };

  const handleSaveRename = async () => {
    if (!renameTarget || !renameInput.trim()) return;
    setBusyAction(true);
    try {
      await renameLogoRecord(renameTarget, renameInput.trim());
      onToast('success', 'Logotipo renomeado.');
      setRenameTarget(null);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Erro ao renomear logotipo.');
    } finally {
      setBusyAction(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    const refs = getReferencingQrs(deleteTarget.id);
    if (refs.length > 0) {
      onToast(
        'error',
        `Este logotipo está em uso em ${refs.length} QR Code(s). Remova ou substitua o logotipo nesses códigos antes de excluir.`
      );
      setDeleteTarget(null);
      return;
    }

    setBusyAction(true);
    try {
      const user = auth.currentUser;
      if (user && cloudinaryReady && deleteTarget.publicId) {
        const idToken = await user.getIdToken();
        await deleteLogoFromCloudinary(deleteTarget.publicId, idToken).catch(() => {
          // Keep proceeding if asset was already deleted directly in Cloudinary console
        });
      }
      await deleteLogoRecord(deleteTarget);
      onToast('success', 'Logotipo excluído da biblioteca e do Cloudinary.');
      setDeleteTarget(null);
    } catch (err) {
      onToast('error', err instanceof Error ? err.message : 'Erro ao excluir logotipo.');
    } finally {
      setBusyAction(false);
    }
  };

  return (
    <div className="space-y-6 max-w-6xl">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-[#0F1117] dark:text-white">
          Biblioteca de logotipos
        </h1>
        <p className="text-sm text-[#667085] dark:text-[#8E95A5] mt-1">
          Armazene arquivos originais no Cloudinary com validação automática de resolução, proporção e transparência para reutilização em qualquer QR Code.
        </p>
      </div>

      {/* Cloudinary Configuration Status Banner (Transparent when external credentials pending) */}
      {!cloudinaryReady && (
        <div className="p-4 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 flex items-start gap-3">
          <Info className="w-5 h-5 text-amber-700 dark:text-amber-400 shrink-0 mt-0.5" />
          <div className="text-xs text-amber-900 dark:text-amber-200 space-y-1 leading-relaxed">
            <p className="font-semibold">
              Integração Cloudinary aguardando credenciais de ambiente no servidor
            </p>
            <p>
              Para habilitar o envio real e permanente de logotipos ao Cloudinary sem expor chaves no navegador, defina{' '}
              <code className="font-mono font-semibold">CLOUDINARY_CLOUD_NAME</code>,{' '}
              <code className="font-mono font-semibold">CLOUDINARY_API_KEY</code> e{' '}
              <code className="font-mono font-semibold">CLOUDINARY_API_SECRET</code> nas variáveis de ambiente do servidor (Secrets do AI Studio ou Environment Variables na Vercel). Você já pode testar a validação automática de imagens abaixo.
            </p>
          </div>
        </div>
      )}

      {/* Upload & Recommendations Split */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Recommendations Panel */}
        <section className="lg:col-span-5 p-6 rounded-xl bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E] space-y-4">
          <h2 className="text-sm font-bold text-[#0F1117] dark:text-white">
            Especificações recomendadas antes do envio
          </h2>
          <dl className="divide-y divide-[#EAECF0] dark:divide-[#23252E] text-xs">
            <div className="py-2.5 flex justify-between gap-2">
              <dt className="text-[#667085] dark:text-[#8E95A5]">Tamanho recomendado</dt>
              <dd className="font-mono font-semibold text-[#0F1117] dark:text-white">1024 × 1024 pixels</dd>
            </div>
            <div className="py-2.5 flex justify-between gap-2">
              <dt className="text-[#667085] dark:text-[#8E95A5]">Proporção</dt>
              <dd className="font-mono font-semibold text-[#0F1117] dark:text-white">1:1 (quadrada)</dd>
            </div>
            <div className="py-2.5 flex justify-between gap-2">
              <dt className="text-[#667085] dark:text-[#8E95A5]">Formatos aceitos</dt>
              <dd className="font-mono font-semibold text-[#0F1117] dark:text-white">PNG, SVG, JPG, JPEG</dd>
            </div>
            <div className="py-2.5 flex justify-between gap-2">
              <dt className="text-[#667085] dark:text-[#8E95A5]">Formato preferencial</dt>
              <dd className="font-semibold text-[#1060F0]">PNG ou SVG</dd>
            </div>
            <div className="py-2.5 flex justify-between gap-2">
              <dt className="text-[#667085] dark:text-[#8E95A5]">Fundo preferencial</dt>
              <dd className="font-semibold text-[#0F1117] dark:text-white">Transparente (canal alfa)</dd>
            </div>
            <div className="py-2.5 flex justify-between gap-2">
              <dt className="text-[#667085] dark:text-[#8E95A5]">Perfil de cores</dt>
              <dd className="font-mono text-[#0F1117] dark:text-white">RGB / sRGB</dd>
            </div>
            <div className="py-2.5 flex justify-between gap-2">
              <dt className="text-[#667085] dark:text-[#8E95A5]">Tamanho máximo sugerido</dt>
              <dd className="font-mono font-semibold text-[#0F1117] dark:text-white">5 MB</dd>
            </div>
          </dl>
          <p className="text-[11px] text-[#667085] dark:text-[#8E95A5] leading-relaxed">
            O sistema nunca amplia artificialmente imagens pequenas para simular qualidade. Envie sempre o arquivo original em alta resolução.
          </p>
        </section>

        {/* Upload Dropzone & Real-Time Validation */}
        <section className="lg:col-span-7 p-6 rounded-xl bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E] space-y-4">
          <h2 className="text-sm font-bold text-[#0F1117] dark:text-white">
            Enviar novo logotipo
          </h2>

          <div className="border-2 border-dashed border-[#D0D5DD] dark:border-[#2A2D38] rounded-xl p-6 text-center hover:border-[#1060F0] transition-colors">
            <input
              ref={fileInputRef}
              id="logo-file-input"
              type="file"
              accept=".png,.svg,.jpg,.jpeg,image/png,image/svg+xml,image/jpeg"
              onChange={(e) => void handleFileSelected(e.target.files?.[0] || null)}
              className="hidden"
            />
            <label
              htmlFor="logo-file-input"
              className="cursor-pointer flex flex-col items-center gap-2"
            >
              <Upload className="w-7 h-7 text-[#1060F0]" />
              <span className="text-sm font-semibold text-[#0F1117] dark:text-white">
                Clique para selecionar um arquivo de logotipo
              </span>
              <span className="text-xs text-[#667085] dark:text-[#8E95A5]">
                PNG, SVG ou JPG/JPEG · Até 5 MB · Validação automática instantânea
              </span>
            </label>
          </div>

          {selectedFile && validation && (
            <div className="p-4 rounded-xl bg-[#F8F9FB] dark:bg-[#16181F] border border-[#E4E7EC] dark:border-[#23252E] space-y-4">
              <div className="flex flex-col sm:flex-row gap-4 items-start sm:items-center">
                {previewUrl && (
                  <div className="w-20 h-20 rounded-lg checkerboard-bg border border-[#E4E7EC] dark:border-[#2A2D38] p-2 flex items-center justify-center shrink-0">
                    <img
                      src={previewUrl}
                      alt="Pré-visualização do logotipo"
                      className="max-w-full max-h-full object-contain"
                    />
                  </div>
                )}

                <div className="flex-1 min-w-0 space-y-2 w-full">
                  <div>
                    <label
                      htmlFor="upload-logo-name"
                      className="block text-xs font-medium text-[#475467] dark:text-[#A1A7B8] mb-1"
                    >
                      Nome do logotipo na biblioteca
                    </label>
                    <input
                      id="upload-logo-name"
                      type="text"
                      maxLength={120}
                      value={logoName}
                      onChange={(e) => setLogoName(e.target.value)}
                      className="w-full px-3 py-1.5 rounded-lg border border-[#D0D5DD] dark:border-[#2A2D38] bg-white dark:bg-[#111216] text-sm text-[#0F1117] dark:text-white"
                    />
                  </div>
                  <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs font-mono text-[#667085] dark:text-[#8E95A5]">
                    <span>Formato: {(validation.format || 'Inválido').toUpperCase()}</span>
                    <span>·</span>
                    <span>
                      Dimensões: {validation.width}×{validation.height}px
                    </span>
                    <span>·</span>
                    <span>{(validation.bytes / 1024).toFixed(1)} KB</span>
                    <span>·</span>
                    <span>{validation.hasAlpha ? 'Com transparência' : 'Sem transparência'}</span>
                  </div>
                </div>
              </div>

              {/* Validation Messages */}
              <div className="space-y-1.5 text-xs">
                {validation.errors.map((err, i) => (
                  <div key={i} className="flex items-start gap-2 text-red-700 dark:text-red-400">
                    <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{err}</span>
                  </div>
                ))}
                {validation.warnings.map((warn, i) => (
                  <div key={i} className="flex items-start gap-2 text-amber-700 dark:text-amber-400">
                    <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{warn}</span>
                  </div>
                ))}
                {validation.valid && validation.warnings.length === 0 && (
                  <div className="flex items-center gap-2 text-emerald-700 dark:text-emerald-400 font-medium">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>Imagem aprovada em todos os critérios técnicos recomendados.</span>
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => void handleFileSelected(null)}
                  className="px-3.5 py-2 rounded-lg text-xs font-medium text-[#667085] hover:text-[#0F1117] dark:hover:text-white"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={!validation.valid || !cloudinaryReady || uploading}
                  onClick={handleUpload}
                  className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold text-white bg-[#1060F0] hover:bg-[#0D50CE] disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {uploading
                    ? 'Enviando ao Cloudinary...'
                    : cloudinaryReady
                      ? 'Enviar para Cloudinary e salvar'
                      : 'Configure o Cloudinary para enviar'}
                </button>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Stored Logos Grid */}
      <section className="space-y-4">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-semibold text-[#0F1117] dark:text-white">
            Logotipos cadastrados ({logos.length})
          </h2>
        </div>

        {logos.length === 0 ? (
          <div className="p-10 rounded-xl bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E] text-center space-y-2">
            <ImageIcon className="w-8 h-8 text-[#667085] mx-auto" />
            <p className="text-sm font-semibold text-[#0F1117] dark:text-white">
              Nenhum logotipo salvo na sua biblioteca
            </p>
            <p className="text-xs text-[#667085] dark:text-[#8E95A5] max-w-md mx-auto">
              Envie seus logotipos em PNG transparente ou SVG para aplicá-los rapidamente no centro de qualquer QR Code dinâmico.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {logos.map((logo) => {
              const usageCount = getReferencingQrs(logo.id).length;
              return (
                <article
                  key={logo.id}
                  className="rounded-xl bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E] overflow-hidden flex flex-col"
                >
                  <div className="h-36 checkerboard-bg p-4 flex items-center justify-center border-b border-[#EAECF0] dark:border-[#23252E]">
                    <img
                      src={logo.secureUrl}
                      alt={logo.name}
                      referrerPolicy="no-referrer"
                      className="max-h-full max-w-full object-contain"
                    />
                  </div>
                  <div className="p-4 space-y-1.5 flex-1">
                    <h3 className="text-sm font-bold text-[#0F1117] dark:text-white truncate">
                      {logo.name}
                    </h3>
                    <p className="text-xs font-mono text-[#667085] dark:text-[#8E95A5]">
                      {logo.format.toUpperCase()} · {logo.width}×{logo.height}px ·{' '}
                      {(logo.bytes / 1024).toFixed(0)} KB
                    </p>
                    <p className="text-[11px] text-[#667085] dark:text-[#8E95A5]">
                      Enviado em {formatDateBr(logo.createdAt)} ·{' '}
                      <span className="font-medium text-[#0F1117] dark:text-white">
                        {usageCount} QR(s) vinculados
                      </span>
                    </p>
                  </div>
                  <div className="px-3 py-2.5 border-t border-[#EAECF0] dark:border-[#23252E] flex items-center justify-between gap-1">
                    <button
                      type="button"
                      onClick={() => onUseLogoInNewQr(logo)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md text-xs font-semibold text-white bg-[#1060F0] hover:bg-[#0D50CE]"
                    >
                      <QrCode className="w-3.5 h-3.5" />
                      Usar no QR
                    </button>
                    <div className="flex items-center gap-0.5">
                      <button
                        type="button"
                        onClick={() => setInspectLogo(logo)}
                        aria-label={`Visualizar ${logo.name}`}
                        className="p-1.5 rounded-md text-[#667085] hover:text-[#0F1117] dark:hover:text-white"
                      >
                        <Eye className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRenameTarget(logo);
                          setRenameInput(logo.name);
                        }}
                        aria-label={`Renomear ${logo.name}`}
                        className="p-1.5 rounded-md text-[#667085] hover:text-[#0F1117] dark:hover:text-white"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteTarget(logo)}
                        aria-label={`Excluir ${logo.name}`}
                        className="p-1.5 rounded-md text-[#667085] hover:text-red-600 dark:hover:text-red-400"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Preview Modal */}
      {inspectLogo && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55"
        >
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E] overflow-hidden shadow-2xl">
            <div className="px-5 py-3.5 border-b border-[#E4E7EC] dark:border-[#23252E] flex items-center justify-between">
              <h2 className="text-sm font-bold text-[#0F1117] dark:text-white truncate">
                {inspectLogo.name}
              </h2>
              <button
                type="button"
                onClick={() => setInspectLogo(null)}
                aria-label="Fechar pré-visualização"
                className="p-1.5 rounded-lg text-[#667085]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <div className="h-56 checkerboard-bg rounded-xl p-6 flex items-center justify-center border border-[#E4E7EC] dark:border-[#2A2D38]">
                <img
                  src={inspectLogo.secureUrl}
                  alt={inspectLogo.name}
                  referrerPolicy="no-referrer"
                  className="max-h-full max-w-full object-contain"
                />
              </div>
              <div className="text-xs font-mono text-[#667085] dark:text-[#8E95A5] space-y-1 break-all">
                <p>Public ID: {inspectLogo.publicId}</p>
                <p>
                  Resolução: {inspectLogo.width}×{inspectLogo.height}px ({inspectLogo.format.toUpperCase()})
                </p>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Rename Modal */}
      {renameTarget && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55"
        >
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E] p-6 space-y-4 shadow-2xl">
            <h2 className="text-base font-bold text-[#0F1117] dark:text-white">Renomear logotipo</h2>
            <input
              type="text"
              aria-label="Novo nome do logotipo"
              maxLength={120}
              value={renameInput}
              onChange={(e) => setRenameInput(e.target.value)}
              className="w-full px-3.5 py-2.5 rounded-lg border border-[#D0D5DD] dark:border-[#2A2D38] bg-white dark:bg-[#16181F] text-sm text-[#0F1117] dark:text-white"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setRenameTarget(null)}
                className="px-4 py-2 rounded-lg text-sm font-medium text-[#475467] dark:text-[#A1A7B8]"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={busyAction}
                onClick={handleSaveRename}
                className="px-4 py-2 rounded-lg text-sm font-semibold text-white bg-[#1060F0] hover:bg-[#0D50CE]"
              >
                Salvar nome
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal with Reference Protection */}
      {deleteTarget && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/55"
        >
          <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#111216] border border-[#E4E7EC] dark:border-[#23252E] p-6 space-y-4 shadow-2xl">
            <h2 className="text-base font-bold text-[#0F1117] dark:text-white">
              Excluir logotipo
            </h2>
            {getReferencingQrs(deleteTarget.id).length > 0 ? (
              <div className="space-y-3">
                <p className="text-sm text-red-700 dark:text-red-400">
                  Exclusão bloqueada por segurança: este logotipo está vinculado a{' '}
                  <strong>{getReferencingQrs(deleteTarget.id).length}</strong> QR Code(s) ativo(s) ou
                  desativado(s).
                </p>
                <p className="text-xs text-[#667085] dark:text-[#8E95A5]">
                  Altere a aparência dos seguintes códigos antes de excluir:
                </p>
                <ul className="text-xs font-mono text-[#0F1117] dark:text-white list-disc pl-5 space-y-1">
                  {getReferencingQrs(deleteTarget.id).map((q) => (
                    <li key={q.id}>
                      {q.name} (/q/{q.slug})
                    </li>
                  ))}
                </ul>
                <div className="flex justify-end pt-2">
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(null)}
                    className="px-4 py-2 rounded-lg text-sm font-semibold text-white bg-[#1060F0]"
                  >
                    Entendi
                  </button>
                </div>
              </div>
            ) : (
              <>
                <p className="text-sm text-[#475467] dark:text-[#A1A7B8]">
                  Deseja remover <strong>{deleteTarget.name}</strong> permanentemente da biblioteca e do Cloudinary?
                </p>
                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setDeleteTarget(null)}
                    className="px-4 py-2 rounded-lg text-sm font-medium text-[#475467] dark:text-[#A1A7B8]"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={busyAction}
                    onClick={handleConfirmDelete}
                    className="px-4 py-2 rounded-lg text-sm font-semibold text-white bg-red-600 hover:bg-red-700"
                  >
                    {busyAction ? 'Excluindo...' : 'Confirmar exclusão'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export type ThemeMode = 'light' | 'dark';

export type QrModel = 'classic' | 'rounded_corners';

export type QrModuleThickness = 'standard' | 'reinforced' | 'extra_reinforced';

export type QrErrorCorrection = 'L' | 'M' | 'Q' | 'H';

export type QrStatus = 'active' | 'disabled' | 'archived';

export type DeviceCategory = 'mobile' | 'tablet' | 'desktop' | 'unknown';

export type AppPage =
  | 'dashboard'
  | 'qrcodes'
  | 'create'
  | 'logos'
  | 'reports'
  | 'settings';

export interface QrAppearance {
  model: QrModel;
  moduleThickness: QrModuleThickness;
  fgColor: string;
  bgColor: string;
  transparentBg: boolean;
  errorCorrection: QrErrorCorrection;
  marginModules: number; // >= 4 for print safety
  logoId: string;
  logoUrl: string;
  logoSizeRatio: number; // 0.12 - 0.25 recommended max
  logoPaddingModules: number; // 0 - 4 quiet zone modules around logo
}

export const DEFAULT_QR_APPEARANCE: QrAppearance = {
  model: 'classic',
  moduleThickness: 'reinforced',
  fgColor: '#000000',
  bgColor: '#FFFFFF',
  transparentBg: false,
  errorCorrection: 'H',
  marginModules: 4,
  logoId: '',
  logoUrl: '',
  logoSizeRatio: 0.2,
  logoPaddingModules: 1,
};

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  theme: ThemeMode;
  customBaseUrl: string;
  defaultAppearance: QrAppearance;
  createdAt: Date | null;
  updatedAt: Date | null;
}

export interface QrCodeRecord {
  id: string;
  ownerId: string;
  name: string;
  internalCode: string;
  category: string;
  description: string;
  slug: string;
  targetUrl: string;
  status: QrStatus;
  appearance: QrAppearance;
  scanCount: number;
  lastScannedAt: Date | null;
  createdAt: Date | null;
  updatedAt: Date | null;
}

export interface LogoAsset {
  id: string;
  ownerId: string;
  name: string;
  secureUrl: string;
  publicId: string;
  format: 'png' | 'svg' | 'jpg' | 'jpeg';
  width: number;
  height: number;
  bytes: number;
  hasAlpha: boolean;
  createdAt: Date | null;
  updatedAt: Date | null;
}

export interface RedirectHistoryRecord {
  id: string;
  ownerId: string;
  qrId: string;
  slug: string;
  qrName: string;
  previousUrl: string;
  newUrl: string;
  changedAt: Date | null;
}

export interface ScanEventRecord {
  id: string;
  ownerId: string;
  qrId: string;
  slug: string;
  deviceCategory: DeviceCategory;
  country: string;
  region: string;
  dayKey: string; // YYYY-MM-DD
  scannedAt: Date | null;
}

export interface ActivityLogRecord {
  id: string;
  ownerId: string;
  action: string;
  entityType: 'qrCode' | 'logo' | 'settings' | 'backup';
  entityName: string;
  details: string;
  createdAt: Date | null;
}

export interface ExportOptions {
  format: 'png' | 'svg' | 'eps' | 'pdf';
  width: number;
  height: number;
  unit: 'mm' | 'cm';
  dpi: 300 | 600 | 1200;
  bgColor: string;
  transparentBg: boolean;
}

export interface ReadabilityResult {
  readable: boolean;
  decodedText: string | null;
  contrastRatio: number;
  issues: string[];
  warnings: string[];
}

export interface LogoValidationReport {
  valid: boolean;
  format: 'png' | 'svg' | 'jpg' | 'jpeg' | null;
  width: number;
  height: number;
  bytes: number;
  hasAlpha: boolean;
  aspectRatio: number;
  errors: string[];
  warnings: string[];
}

export interface PublicInfrastructureConfig {
  publicQrBaseUrl: string;
  cloudinaryConfigured: boolean;
  cloudinaryCloudName: string;
  firebaseProjectId: string;
  firestoreDatabaseId: string;
}

export const OFFICIAL_LOGO_URL = 'https://i.postimg.cc/yNCN9sBy/ESTAMPA-PEITO.png';

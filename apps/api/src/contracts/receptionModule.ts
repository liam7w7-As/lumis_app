/** Shared wire contract. No runtime imports: the mobile session uses Lumis credentials. */
export type ReceptionModuleAccess = 'none' | 'view' | 'design';
export type ReceptionModuleRole = 'admin' | 'viewer' | 'designer';
export type ReceptionTextSize = 'small' | 'normal' | 'large' | 'very-large' | 'huge';

export interface ReceptionModulePermissions {
  readCatalog: boolean;
  writeCatalog: boolean;
  viewCosts: boolean;
  markArt: boolean;
  manageAccess: boolean;
  scan: boolean;
}

export interface ReceptionModuleSession {
  version: 1;
  source: 'lumis';
  accountId: number;
  businessId: number;
  memberId: number;
  role: ReceptionModuleRole;
  user: { name: string; username: string; role: 'admin' | 'seller' };
  business: {
    id: number;
    nombre: string;
    color_primario: string;
    moneda: string;
    logo_url: string | null;
    sello_url: string | null;
  };
  themeMode: 'system' | 'light' | 'dark';
  textSize: ReceptionTextSize;
  permissions: ReceptionModulePermissions;
  readOnly: boolean;
  license: { plan: 'free' | 'pro' | 'plus'; state: 'active' | 'expired' | 'suspended'; expiresAt: string | null };
  /** Never extends the signed Lumis token lifetime. */
  expiresAt: string;
}

export interface ReceptionModuleMember {
  accountId: number;
  name: string;
  username: string;
  role: 'admin' | 'seller';
  enabled: boolean;
  access: ReceptionModuleAccess | 'admin';
}

import { createContext, useContext, useMemo, type ReactNode } from 'react';
import type { ReceptionSheet } from '../lib/catalogSheet';
import {
  defaultReceptionColors, receptionHostAllows, receptionHostAmount, receptionHostRoute, receptionHostStyles,
  type ReceptionHostColors, type ReceptionHostPermissions,
} from './receptionHostModel';

export interface ReceptionHostOptions {
  basePath?: string;
  integrated?: boolean;
  colors?: Partial<ReceptionHostColors>;
  businessName?: string;
  logoUri?: string | null;
  currency?: string;
  permissions?: ReceptionHostPermissions;
  readOnly?: boolean;
  readSheet?: (base64: string, scanId: string, signal: AbortSignal) => Promise<ReceptionSheet>;
  onOpenSettings?: () => void;
}

function makeHost(options: ReceptionHostOptions) {
  const colors = { ...defaultReceptionColors, ...options.colors };
  return {
    ...options, basePath: options.basePath ?? '', integrated: options.integrated ?? false, colors,
    currency: options.currency?.trim() || 'Bs.',
    route: <T extends Parameters<typeof receptionHostRoute>[1]>(path: T) => receptionHostRoute(options.basePath ?? '', path),
    allows: (action: keyof ReceptionHostPermissions, fallback = true) => receptionHostAllows(options.permissions, options.readOnly, action, fallback),
  };
}
const defaultHost = makeHost({});
const Context = createContext(defaultHost);

export function ReceptionHostProvider({ children, basePath, integrated, colors, businessName, logoUri, currency,
  permissions, readOnly, readSheet, onOpenSettings }: ReceptionHostOptions & { children: ReactNode }) {
  const value = useMemo(() => makeHost({ basePath, integrated, colors, businessName, logoUri, currency, permissions,
    readOnly, readSheet, onOpenSettings }), [basePath, integrated, colors, businessName, currency,
    logoUri, permissions, readOnly, readSheet, onOpenSettings]);
  return <Context.Provider value={value}>{children}</Context.Provider>;
}

export const useReceptionHost = () => useContext(Context);
export function useReceptionMoney() {
  const { currency } = useReceptionHost();
  return useMemo(() => (value: number) => receptionHostAmount(value, currency), [currency]);
}

/** Memoizes palette replacement at render boundaries, including portal dialogs. */
export function useReceptionStyles<T extends object>(styles: T): T {
  const { colors } = useReceptionHost();
  return useMemo(() => colors === defaultHost.colors ? styles : receptionHostStyles(styles, colors), [styles, colors]);
}

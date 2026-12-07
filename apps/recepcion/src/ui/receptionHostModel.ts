import { colors as defaults } from './designTokens';

export type ReceptionHostColors = { [Key in keyof typeof defaults]: string } & { onAccent: string };
export const defaultReceptionColors: ReceptionHostColors = { ...defaults, onAccent: '#ffffff' };
const money = new Intl.NumberFormat('es-BO', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const receptionHostAmount = (value: number, currency = 'Bs.') => `${currency.trim() || 'Bs.'} ${money.format(value)}`;

export interface ReceptionHostPermissions {
  readCatalog: boolean;
  writeCatalog: boolean;
  viewCosts: boolean;
  markArt: boolean;
  manageAccess: boolean;
  scan: boolean;
}

type ModulePath = string | { pathname: string; params?: Record<string, string | number | boolean | undefined> };
type HostedPath<T extends ModulePath> = T extends string ? string : Omit<T, 'pathname'> & { pathname: string };

/** Prefix only module routes; the host supplies callbacks for its own global settings. */
export function receptionHostRoute<T extends ModulePath>(basePath: string, path: T): HostedPath<T> {
  const prefix = basePath.replace(/\/+$/, '');
  const route = (pathname: string) => {
    if (!prefix || pathname === prefix || pathname.startsWith(prefix + '/') || /^(?:[a-z]+:)?\/\//i.test(pathname)) return pathname;
    if (pathname === '/inicio' || pathname === '/index' || pathname === '/') return prefix;
    return prefix + (pathname.startsWith('/') ? pathname : '/' + pathname);
  };
  return (typeof path === 'string' ? route(path) : { ...(path as Exclude<ModulePath, string>), pathname: route(path.pathname) }) as HostedPath<T>;
}

/** Recolor immutable style definitions per host; no global mutable theme or brand. */
export function receptionHostStyles<T extends object>(styles: T, palette: ReceptionHostColors): T {
  const replacements = new Map(Object.entries(defaults).map(([key, value]) => [value, palette[key as keyof typeof defaults]]));
  const recolor = (value: unknown): unknown => {
    if (typeof value === 'string') return replacements.get(value) ?? value;
    if (Array.isArray(value)) return value.map(recolor);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([key, item]) => [key,
      key === 'color' && item === defaults.surface ? palette.onAccent : recolor(item)]));
    return value;
  };
  return recolor(styles) as T;
}

export function receptionHostAllows(permissions: ReceptionHostPermissions | undefined, readOnly: boolean | undefined,
  action: keyof ReceptionHostPermissions, fallback = true) {
  if (readOnly && ['writeCatalog', 'markArt', 'scan'].includes(action)) return false;
  return permissions ? permissions[action] : fallback;
}

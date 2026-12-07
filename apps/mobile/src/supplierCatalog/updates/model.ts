import type { SupplierCatalog, SupplierCatalogItem, SupplierCatalogItemInput, SupplierCatalogSource } from '../../../../api/src/contracts/supplierCatalog';
import { calculateCatalogPrice, type CatalogPricingRule } from '../../../../api/src/contracts/catalogPricing';

export type UpdateSource = { type: Exclude<SupplierCatalogSource, 'manual'>; name: string };
export type UpdateItem = SupplierCatalogItem & { active?: boolean; pricingRule?: CatalogPricingRule | null };
export type UpdateInput = SupplierCatalogItemInput & { active?: boolean; pricingRule?: CatalogPricingRule | null };
export interface UpdatePreferences { preserveEmpty: boolean; recalculate: boolean; markMissingInactive: boolean }
export const defaultUpdatePreferences: UpdatePreferences = { preserveEmpty: true, recalculate: false, markMissingInactive: false };
export type UpdateLinks = Record<string, string | undefined>;
export interface UpdateChange { field: string; label: string; before: string | number | boolean | null; after: string | number | boolean | null }
export interface UpdateRow {
  incoming: UpdateInput; existing: UpdateItem | null; output: UpdateInput | null;
  kind: 'new' | 'changed' | 'same' | 'unresolved'; candidates: UpdateItem[]; changes: UpdateChange[]; warnings: string[];
}
export interface CatalogUpdatePlan {
  rows: UpdateRow[]; missing: UpdateItem[]; items: UpdateInput[]; inactiveItemIds: string[];
  issues: { rowId: string; message: string }[]; counts: Record<UpdateRow['kind'] | 'missing', number>;
}
export const catalogSkuKey = (value: string) => value.trim().normalize('NFC').toLowerCase().normalize('NFC');
const nameKey = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const textFields = [['name', 'Nombre'], ['sku', 'Código'], ['description', 'Descripción'], ['unit', 'Unidad'], ['brand', 'Marca'], ['origin', 'Procedencia']] as const;
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value));

/** Used to detect a changed baseline even if an optimistic snapshot kept its version. */
export function catalogUpdateFingerprint(catalog: SupplierCatalog, items: readonly UpdateItem[]): string {
  return JSON.stringify({ id: catalog.id, version: catalog.version, items: [...items].sort((a, b) => a.id.localeCompare(b.id)).map(item => [
    item.id, item.catalogId, item.sku, item.name, item.description, item.unit, item.brand, item.origin, item.supplierPrice ?? null,
    item.salePrice, item.active !== false, item.pricingRule ? [item.pricingRule.mode, item.pricingRule.percent, item.pricingRule.rounding] : null,
  ]) });
}

/** Names only suggest links. Existing IDs are reused only by exact SKU or an explicit manual decision. */
export function compareCatalogUpdate(catalogId: string, incoming: readonly UpdateInput[], existing: readonly UpdateItem[], links: UpdateLinks = {}, preferences = defaultUpdatePreferences): CatalogUpdatePlan {
  const current = existing.filter(item => item.catalogId === catalogId), byId = new Map(current.map(item => [item.id, item]));
  const bySku = new Map<string, UpdateItem[]>(), byName = new Map<string, UpdateItem[]>();
  current.forEach(item => {
    const key = catalogSkuKey(item.sku), name = nameKey(item.name);
    if (key) bySku.set(key, [...(bySku.get(key) ?? []), item]);
    if (name) byName.set(name, [...(byName.get(name) ?? []), item]);
  });
  const used = new Map<string, string>(), rowIds = new Set<string>(), skus = new Set<string>();
  const issues: CatalogUpdatePlan['issues'] = [], rows: UpdateRow[] = [];
  for (const value of incoming) {
    const raw = copy(value), key = catalogSkuKey(raw.sku), candidates = key ? [] : byName.get(nameKey(raw.name)) ?? [];
    const problem = (message: string) => issues.push({ rowId: raw.id, message });
    if (raw.catalogId !== catalogId) problem('Este artículo pertenece a otro catálogo.');
    if (rowIds.has(raw.id)) problem('Esta fila aparece dos veces en la importación.'); rowIds.add(raw.id);
    if (key && skus.has(key)) problem('Este código está repetido en la lista nueva.'); if (key) skus.add(key);
    const exact = key ? bySku.get(key) ?? [] : [];
    if (exact.length > 1) problem('Hay más de un artículo guardado con ese código. Revisa el catálogo antes de importar.');
    let target: UpdateItem | null = exact.length === 1 ? exact[0] : null;
    let unresolved = false;
    if (!key) {
      const choice = links[raw.id];
      if (choice && choice !== 'new') {
        target = byId.get(choice) ?? null;
        if (!target) { unresolved = true; problem('El artículo elegido ya no está disponible. Selecciona otro o márcalo como nuevo.'); }
      } else if (!choice && candidates.length) unresolved = true;
    }
    if (unresolved) { rows.push({ incoming: raw, existing: null, output: null, kind: 'unresolved', candidates, changes: [], warnings: [] }); continue; }
    if (target) {
      if (used.has(target.id)) problem('Dos filas están vinculadas al mismo artículo. Elige un artículo distinto o marca una como nueva.');
      used.set(target.id, raw.id);
    } else if (byId.has(raw.id)) problem('La fila nueva reutiliza un identificador existente. Vuelve a abrir la importación.');
    const warnings: string[] = [], output: UpdateInput = { ...raw, active: true, pricingRule: raw.pricingRule ?? null, unit: raw.unit || 'Unidad' };
    if (target) {
      output.id = target.id; output.pricingRule = target.pricingRule ?? null;
      for (const [field] of textFields) output[field] = !raw[field].trim() && preferences.preserveEmpty ? target[field] : raw[field];
      if (key && catalogSkuKey(target.sku) === key) output.sku = target.sku;
      output.unit ||= 'Unidad';
      output.supplierPrice = raw.supplierPrice === null && preferences.preserveEmpty ? target.supplierPrice ?? null : raw.supplierPrice;
      output.salePrice = target.salePrice;
      if (preferences.recalculate && target.pricingRule) {
        if (output.supplierPrice === null) warnings.push('Se conserva el precio de venta porque falta el costo.');
        else try { output.salePrice = calculateCatalogPrice(output.supplierPrice, target.pricingRule); }
        catch (failure) { problem(failure instanceof Error ? failure.message : 'No se pudo recalcular este precio.'); }
      }
    }
    const changes: UpdateChange[] = [];
    if (target) {
      for (const [field, label] of textFields) if (target[field] !== output[field]) changes.push({ field, label, before: target[field], after: output[field] });
      for (const [field, label] of [['supplierPrice', 'Costo del proveedor'], ['salePrice', 'Precio de venta']] as const)
        if ((target[field] ?? null) !== output[field]) changes.push({ field, label, before: target[field] ?? null, after: output[field] });
      if (target.active === false) changes.push({ field: 'active', label: 'Disponibilidad', before: false, after: true });
    }
    rows.push({ incoming: raw, existing: target, output, kind: target ? changes.length ? 'changed' : 'same' : 'new', candidates, changes, warnings });
  }
  const missing = current.filter(item => !used.has(item.id));
  const counts = { new: 0, changed: 0, same: 0, unresolved: 0, missing: missing.length };
  rows.forEach(row => { counts[row.kind]++; });
  if (!incoming.length) issues.push({ rowId: '', message: 'La lista nueva no contiene artículos.' });
  if (incoming.length > 2000 || missing.filter(item => item.active !== false).length > 2000 && preferences.markMissingInactive) issues.push({ rowId: '', message: 'Actualiza hasta 2000 artículos por lista.' });
  return { rows, missing, counts, issues, items: rows.flatMap(row => row.output ? [row.output] : []),
    inactiveItemIds: preferences.markMissingInactive ? missing.filter(item => item.active !== false).map(item => item.id) : [] };
}

export function catalogUpdateSnapshot(catalog: SupplierCatalog, items: readonly UpdateItem[]) { return { catalog: copy(catalog), items: copy([...items]) }; }

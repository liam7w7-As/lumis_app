import type { ProductionCostDraft, ProductionCosting } from './productionCost';
import { catalogUnitKey } from './catalogUnits';

export interface CatalogCategory {
  id: string;
  name: string;
}

export interface CatalogSupplier {
  id: string;
  name: string;
  phone: string;
  nit: string;
  address: string;
  contact: string;
}

export interface CatalogProductInput {
  id: string;
  name: string;
  subtitle: string;
  description: string;
  categoryId: string;
  unit?: string;
  measurements?: { name: string; value: number; unit: string }[];
  finishes: { name: string; color: string }[];
  sizes: { diameterCm: number | null; powerW: number | null; measureMm: number | null }[];
  tones: string[];
  salePrice: number;
}

export interface CatalogProduct extends Omit<CatalogProductInput, 'salePrice'> {
  artDone: boolean;
  photoVersion: string;
  photoCount?: number;
  salePrice?: number;
  createdOn?: string;
}

export interface CatalogLot {
  id: string;
  productId: string;
  supplierId: string;
  receivedOn: string;
  quantity: number;
  unitCost: number;
  unit?: string;
}

export interface CatalogSnapshot {
  categories: CatalogCategory[];
  suppliers: CatalogSupplier[];
  products: CatalogProduct[];
  lots: CatalogLot[];
  units?: string[];
  costings?: ProductionCosting[];
}

export interface CatalogSaveProductOperation {
  id: string;
  kind: 'save-product';
  product: CatalogProductInput;
  createdOn?: string;
  photo?: string;
  additionalPhotos?: string[];
  firstLot?: CatalogLot;
  category?: CatalogCategory;
  supplier?: CatalogSupplier;
}

export interface CatalogAddLotOperation {
  id: string;
  kind: 'add-lot';
  lot: CatalogLot;
  supplier?: CatalogSupplier;
}

export interface CatalogSetArtOperation {
  id: string;
  kind: 'set-art';
  productId: string;
  done: boolean;
}

export interface CatalogSaveUnitOperation { id: string; kind: 'save-unit'; name: string }
export interface CatalogSaveCostingOperation { id: string; kind: 'save-costing'; costing: ProductionCostDraft }
export interface CatalogEditSupplierOperation { id: string; kind: 'edit-supplier'; supplier: CatalogSupplier; expected: CatalogSupplier }
export interface CatalogChangeLotSupplierOperation { id: string; kind: 'change-lot-supplier'; lotId: string; previousSupplierId: string; supplierId: string; supplier?: CatalogSupplier }
export type CatalogOperation = CatalogSaveProductOperation | CatalogAddLotOperation | CatalogSetArtOperation | CatalogSaveUnitOperation | CatalogSaveCostingOperation | CatalogEditSupplierOperation | CatalogChangeLotSupplierOperation;

export const CATALOG_LIMITS = {
  photoBytes: 500000,
  photos: 6,
  quantity: 999999999.999,
  money: 9999999999.99,
  technicalValue: 999999.999,
  technicalRows: 30,
};

export const catalogPhotoKey = (productId: string, index: number) => index ? productId + ':' + index : productId;

export function calculatePpp(lots: readonly CatalogLot[]): number | null {
  const units = new Set(lots.map(lot => (lot.unit ?? 'Unidad').trim().normalize('NFC').toLocaleLowerCase('es')));
  if (units.size > 1) return null;
  let totalQuantity = 0n;
  let weightedCost = 0n;
  for (const lot of lots) {
    const quantity = BigInt(Math.round(lot.quantity * 1000));
    const cost = BigInt(Math.round(lot.unitCost * 100));
    totalQuantity += quantity;
    weightedCost += quantity * cost;
  }
  if (totalQuantity === 0n) return null;
  return Number((2n * weightedCost + totalQuantity) / (2n * totalQuantity)) / 100;
}

/** A historical unit cost cannot be relabeled when the product's current unit changes. */
export function calculateProductPpp(product: Pick<CatalogProduct, 'id' | 'unit'>, lots: readonly CatalogLot[]): number | null {
  const received = lots.filter(lot => lot.productId === product.id);
  const unit = catalogUnitKey(product.unit?.trim() || 'Unidad');
  if (received.some(lot => catalogUnitKey(lot.unit?.trim() || 'Unidad') !== unit)) return null;
  return calculatePpp(received);
}

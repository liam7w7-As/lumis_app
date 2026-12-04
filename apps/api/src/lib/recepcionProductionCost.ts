import type { PoolConnection, RowDataPacket } from 'mysql2/promise';
import { z } from 'zod';
import { badRequest } from '../middlewares/errorHandler';

const maximumQuantity = 999999999.999;
const maximumMoney = 9999999999.99;
const maximumCents = 999999999999n;
const maximumRows = 100;
const id = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
  'El identificador del registro no es válido.');
const text = (label: string, maximum: number) => z.string().trim().min(1, `Completa ${label}.`).max(maximum);
const unit = z.string().regex(/^[^\u0000-\u001f\u007f-\u009f]*$/, 'La unidad no admite saltos de línea ni caracteres de control.')
  .trim().min(1, 'Completa la unidad.').max(20);
const decimal = (label: string, minimum: number, maximum: number, places: number) => z.number().finite().min(minimum).max(maximum)
  .refine(value => Number(value.toFixed(places)) === value, `${label} admite hasta ${places} decimales.`);
const money = (label: string) => decimal(label, 0, maximumMoney, 2);
const material = z.object({
  id,
  name: text('el nombre del material', 120),
  productId: id.nullable(),
  unit,
  quantity: decimal('La cantidad del material', 0.001, maximumQuantity, 3),
  unitCost: money('El costo del material'),
}).strict();
const expense = z.object({ id, name: text('el nombre del concepto', 120), amount: money('El importe') }).strict();
const costing = z.object({
  id,
  name: text('el nombre del cálculo', 120),
  quantityProduced: decimal('La cantidad producida', 0.001, maximumQuantity, 3),
  unit,
  materials: z.array(material).max(maximumRows),
  labor: z.array(expense).max(maximumRows),
  expenses: z.array(expense).max(maximumRows),
}).strict();

export type RecepcionCostingDraft = z.infer<typeof costing>;
export interface RecepcionCostingTotals {
  materials: number;
  labor: number;
  expenses: number;
  total: number;
  unitCost: number;
}
export type RecepcionCosting = RecepcionCostingDraft & { totals: RecepcionCostingTotals };

function scaled(value: number, places: 2 | 3, maximum: number, minimum: number): bigint {
  if (!Number.isFinite(value) || value < minimum || value > maximum || Number(value.toFixed(places)) !== value) {
    throw new Error('Revisa las cantidades e importes del cálculo.');
  }
  return BigInt(value.toFixed(places).replace('.', ''));
}
const roundRatio = (numerator: bigint, denominator: bigint) => (numerator * 2n + denominator) / (denominator * 2n);
function amount(cents: bigint): number {
  if (cents > maximumCents) throw new Error('El total o costo unitario supera el límite de Bs. 9.999.999.999,99.');
  return Number(cents) / 100;
}

// Keep the cent rounding contract in sync with Recepción's pure productionCost helper.
export function calculateRecepcionProductionCost(values: RecepcionCostingDraft): RecepcionCostingTotals {
  if (values.materials.length + values.labor.length + values.expenses.length > maximumRows) {
    throw new Error(`El cálculo admite hasta ${maximumRows} conceptos en total.`);
  }
  const produced = scaled(values.quantityProduced, 3, maximumQuantity, 0.001);
  const materials = values.materials.reduce((total, line) => total + roundRatio(
    scaled(line.quantity, 3, maximumQuantity, 0.001) * scaled(line.unitCost, 2, maximumMoney, 0), 1000n,
  ), 0n);
  const sum = (lines: RecepcionCostingDraft['labor']) => lines.reduce((total, line) => (
    total + scaled(line.amount, 2, maximumMoney, 0)
  ), 0n);
  const labor = sum(values.labor);
  const expenses = sum(values.expenses);
  const total = materials + labor + expenses;
  return {
    materials: amount(materials), labor: amount(labor), expenses: amount(expenses), total: amount(total),
    unitCost: amount(roundRatio(total * 1000n, produced)),
  };
}

export const recepcionCostingSchema = costing.superRefine((values, context) => {
  const lines = [...values.materials, ...values.labor, ...values.expenses];
  if (!lines.length || lines.length > maximumRows) {
    context.addIssue({ code: 'custom', path: ['materials'], message: `Añade entre 1 y ${maximumRows} conceptos en total.` });
    return;
  }
  const ids = new Set<string>();
  for (const kind of ['materials', 'labor', 'expenses'] as const) {
    values[kind].forEach((line, index) => {
      const key = line.id.toLowerCase();
      if (ids.has(key)) context.addIssue({ code: 'custom', path: [kind, index, 'id'], message: 'El identificador del concepto está repetido.' });
      ids.add(key);
    });
  }
  try { calculateRecepcionProductionCost(values); }
  catch (error) { context.addIssue({ code: 'custom', path: ['quantityProduced'], message: (error as Error).message }); }
});

export async function saveRecepcionCosting(connection: PoolConnection, businessId: number, values: RecepcionCostingDraft): Promise<RecepcionCosting> {
  const draft = recepcionCostingSchema.parse(values);
  const productIds = [...new Set(draft.materials.flatMap(line => line.productId ? [line.productId] : []))];
  if (productIds.length) {
    const [products] = await connection.execute<RowDataPacket[]>(
      `SELECT id FROM recepcion_products WHERE business_id = ? AND id IN (${productIds.map(() => '?').join(', ')})`,
      [businessId, ...productIds],
    );
    if (products.length !== productIds.length) throw badRequest('Uno de los materiales no está disponible en tu empresa.');
  }
  const totals = calculateRecepcionProductionCost(draft);
  await connection.execute(`
    INSERT INTO recepcion_production_costs (business_id, id, values_json) VALUES (?, ?, ?)
    ON DUPLICATE KEY UPDATE values_json = VALUES(values_json), updated_at = CURRENT_TIMESTAMP(3)
  `, [businessId, draft.id, JSON.stringify(draft)]);
  return { ...draft, totals };
}

interface CostingRow extends RowDataPacket {
  valuesJson: RecepcionCostingDraft | string;
}

export async function listRecepcionCostings(connection: PoolConnection, businessId: number): Promise<RecepcionCosting[]> {
  const [rows] = await connection.execute<CostingRow[]>(`
    SELECT values_json AS valuesJson FROM recepcion_production_costs
    WHERE business_id = ? ORDER BY updated_at DESC, id
  `, [businessId]);
  return rows.map(row => {
    const draft = recepcionCostingSchema.parse(typeof row.valuesJson === 'string' ? JSON.parse(row.valuesJson) : row.valuesJson);
    return { ...draft, totals: calculateRecepcionProductionCost(draft) };
  });
}

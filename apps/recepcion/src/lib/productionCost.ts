export interface ProductionMaterial {
  id: string;
  name: string;
  productId: string | null;
  unit: string;
  quantity: number;
  unitCost: number;
}

export interface ProductionExpense {
  id: string;
  name: string;
  amount: number;
}

export interface ProductionCostDraft {
  id: string;
  name: string;
  quantityProduced: number;
  unit: string;
  materials: ProductionMaterial[];
  labor: ProductionExpense[];
  expenses: ProductionExpense[];
}

export interface ProductionCostTotals {
  materials: number;
  labor: number;
  expenses: number;
  total: number;
  unitCost: number;
}

export interface ProductionCosting extends ProductionCostDraft {
  totals: ProductionCostTotals;
}

export interface ProductionCostIssue {
  path: string;
  message: string;
}

export const PRODUCTION_COST_LIMITS = {
  quantity: 999999999.999,
  money: 9999999999.99,
  rows: 100,
  name: 120,
  unit: 20,
} as const;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const maxCents = 999999999999n;

/** Accepts an ungrouped decimal with either local comma or decimal point. */
export function parseProductionDecimal(text: string, places: 2 | 3): number | null {
  const value = text.trim();
  const decimal = new RegExp(`^(?:\\d+(?:[.,]\\d{0,${places}})?|[.,]\\d{1,${places}})$`);
  if (!decimal.test(value) || value.length > 24) return null;
  const parsed = Number(value.replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : null;
}

function scaled(value: number, places: 2 | 3, maximum: number, minimum: number, label: string): bigint {
  if (!Number.isFinite(value) || value < minimum || value > maximum || Number(value.toFixed(places)) !== value) {
    throw new Error(`${label} debe estar entre ${minimum} y ${maximum}, con hasta ${places} decimales.`);
  }
  // Decimal text avoids binary multiplication errors such as 1.13 * 100.
  return BigInt(value.toFixed(places).replace('.', ''));
}

function roundRatio(numerator: bigint, denominator: bigint): bigint {
  return (numerator * 2n + denominator) / (denominator * 2n);
}

function amount(cents: bigint): number {
  if (cents > maxCents) throw new Error('El total o costo unitario supera el límite de Bs. 9.999.999.999,99.');
  return Number(cents) / 100;
}

/** Each material line rounds half up to cents; totals sum those rounded lines. */
export function calculateProductionCost(values: Pick<ProductionCostDraft, 'quantityProduced' | 'materials' | 'labor' | 'expenses'>): ProductionCostTotals {
  const { materials, labor, expenses } = values;
  if (materials.length + labor.length + expenses.length > PRODUCTION_COST_LIMITS.rows) {
    throw new Error(`El cálculo admite hasta ${PRODUCTION_COST_LIMITS.rows} conceptos en total.`);
  }
  const produced = scaled(values.quantityProduced, 3, PRODUCTION_COST_LIMITS.quantity, 0.001, 'La cantidad producida');
  const materialCents = materials.reduce((total, line) => {
    const quantity = scaled(line.quantity, 3, PRODUCTION_COST_LIMITS.quantity, 0.001, 'La cantidad del material');
    const cost = scaled(line.unitCost, 2, PRODUCTION_COST_LIMITS.money, 0, 'El costo del material');
    return total + roundRatio(quantity * cost, 1000n);
  }, 0n);
  const sumExpenses = (lines: readonly ProductionExpense[]) => lines.reduce((total, line) => (
    total + scaled(line.amount, 2, PRODUCTION_COST_LIMITS.money, 0, 'El importe')
  ), 0n);
  const laborCents = sumExpenses(labor);
  const expenseCents = sumExpenses(expenses);
  const totalCents = materialCents + laborCents + expenseCents;
  return {
    materials: amount(materialCents),
    labor: amount(laborCents),
    expenses: amount(expenseCents),
    total: amount(totalCents),
    unitCost: amount(roundRatio(totalCents * 1000n, produced)),
  };
}

export function calculateProductionMaterialTotal(quantity: number, unitCost: number): number {
  const quantityUnits = scaled(quantity, 3, PRODUCTION_COST_LIMITS.quantity, 0.001, 'La cantidad del material');
  const cents = scaled(unitCost, 2, PRODUCTION_COST_LIMITS.money, 0, 'El costo del material');
  return amount(roundRatio(quantityUnits * cents, 1000n));
}

export function validateProductionCostDraft(values: ProductionCostDraft): ProductionCostIssue[] {
  const issues: ProductionCostIssue[] = [];
  const add = (path: string, message: string) => issues.push({ path, message });
  function text(value: string, path: string, label: string, limit: number) {
    if (!value.trim()) add(path, `Completa ${label}.`);
    else if (value.trim().length > limit) add(path, `${label} admite hasta ${limit} caracteres.`);
  }
  function unit(value: string, path: string, label: string) {
    text(value, path, label, PRODUCTION_COST_LIMITS.unit);
    if (/[\u0000-\u001f\u007f-\u009f]/.test(value)) add(path, 'La unidad no admite saltos de línea ni caracteres de control.');
  }
  function decimal(value: number, path: string, places: 2 | 3, maximum: number, minimum: number, label: string) {
    try { scaled(value, places, maximum, minimum, label); }
    catch (error) { add(path, (error as Error).message); }
  }
  if (!uuid.test(values.id)) add('id', 'El identificador del cálculo no es válido.');
  text(values.name, 'name', 'el nombre del cálculo', PRODUCTION_COST_LIMITS.name);
  unit(values.unit, 'unit', 'la unidad de producción');
  decimal(values.quantityProduced, 'quantityProduced', 3, PRODUCTION_COST_LIMITS.quantity, 0.001, 'La cantidad producida');
  const allLines = [...values.materials, ...values.labor, ...values.expenses];
  if (!allLines.length) add('lines', 'Añade al menos un material, mano de obra u otro gasto.');
  if (allLines.length > PRODUCTION_COST_LIMITS.rows) add('lines', `El cálculo admite hasta ${PRODUCTION_COST_LIMITS.rows} conceptos en total.`);
  const lineIds = new Set<string>();
  for (const kind of ['materials', 'labor', 'expenses'] as const) {
    values[kind].forEach((line, index) => {
      const path = `${kind}.${index}`;
      if (!uuid.test(line.id) || lineIds.has(line.id.toLowerCase())) add(`${path}.id`, 'El identificador del concepto no es válido o está repetido.');
      lineIds.add(line.id.toLowerCase());
      text(line.name, `${path}.name`, 'el nombre del concepto', PRODUCTION_COST_LIMITS.name);
      if ('quantity' in line) {
        if (line.productId !== null && !uuid.test(line.productId)) add(`${path}.productId`, 'El material seleccionado no es válido.');
        unit(line.unit, `${path}.unit`, 'la unidad del material');
        decimal(line.quantity, `${path}.quantity`, 3, PRODUCTION_COST_LIMITS.quantity, 0.001, 'La cantidad del material');
        decimal(line.unitCost, `${path}.unitCost`, 2, PRODUCTION_COST_LIMITS.money, 0, 'El costo del material');
      } else decimal(line.amount, `${path}.amount`, 2, PRODUCTION_COST_LIMITS.money, 0, 'El importe');
    });
  }
  if (!issues.length) {
    try { calculateProductionCost(values); }
    catch (error) { add('totals', (error as Error).message); }
  }
  return issues;
}

export function buildProductionCosting(values: ProductionCostDraft): ProductionCosting {
  const issues = validateProductionCostDraft(values);
  if (issues.length) throw new Error(issues[0].message);
  return {
    ...values,
    name: values.name.trim(),
    unit: values.unit.trim(),
    materials: values.materials.map(line => ({ ...line, name: line.name.trim(), unit: line.unit.trim() })),
    labor: values.labor.map(line => ({ ...line, name: line.name.trim() })),
    expenses: values.expenses.map(line => ({ ...line, name: line.name.trim() })),
    totals: calculateProductionCost(values),
  };
}

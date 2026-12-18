import { useReceptionHost, useReceptionMoney, useReceptionStyles } from './ReceptionHost';
import { useCallback, useMemo, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { BackHandler, FlatList, Keyboard, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { VoiceStatus } from './VoiceControls';
import { createCatalogId } from '../lib/catalogId';
import { catalogUnitKey } from '../lib/catalogUnits';
import { calculateProductPpp, type CatalogLot, type CatalogProduct } from '../lib/catalogTypes';
import {
  buildProductionCosting, calculateProductionCost, calculateProductionMaterialTotal, parseProductionDecimal,
  PRODUCTION_COST_LIMITS, validateProductionCostDraft,
  type ProductionCostDraft, type ProductionCosting, type ProductionCostTotals, type ProductionExpense, type ProductionMaterial,
} from '../lib/productionCost';
import type { ReceptionUser } from '../lib/types';
import { CatalogUnitField } from './CatalogUnitField';
import { Card, CatalogDialog, CatalogField, FormFrame, formatQuantity, Heading, Muted, normalizeCatalogText } from './catalogUi';
import { fonts, layout, shape } from './designTokens';
import { Button, colors, describeError, factorFor, Notice, Page, Title } from './ReceptionScreens';

export interface ProductionCostScreenProps {
  user: ReceptionUser;
  products: readonly CatalogProduct[];
  lots: readonly CatalogLot[];
  costings: readonly ProductionCosting[];
  units: readonly string[];
  onAddUnit: (name: string) => Promise<void>;
  onSave: (draft: ProductionCostDraft) => Promise<void>;
  onBack: () => void;
}

type MaterialRow = Omit<ProductionMaterial, 'quantity' | 'unitCost'> & { quantity: string; unitCost: string };
type ExpenseRow = Omit<ProductionExpense, 'amount'> & { amount: string };
type EditorValues = Omit<ProductionCostDraft, 'quantityProduced' | 'materials' | 'labor' | 'expenses'> & {
  quantityProduced: string;
  materials: MaterialRow[];
  labor: ExpenseRow[];
  expenses: ExpenseRow[];
};
type Errors = Record<string, string>;
const numberValue = (value: string, places: 2 | 3) => parseProductionDecimal(value, places) ?? Number.NaN;

function editorValues(costing: ProductionCosting | null): EditorValues {
  if (!costing) return { id: createCatalogId(), name: '', quantityProduced: '', unit: 'Unidad', materials: [], labor: [], expenses: [] };
  return {
    id: costing.id, name: costing.name, quantityProduced: String(costing.quantityProduced), unit: costing.unit,
    materials: costing.materials.map(line => ({ ...line, quantity: String(line.quantity), unitCost: String(line.unitCost) })),
    labor: costing.labor.map(line => ({ ...line, amount: String(line.amount) })),
    expenses: costing.expenses.map(line => ({ ...line, amount: String(line.amount) })),
  };
}

function toDraft(values: EditorValues): ProductionCostDraft {
  return {
    ...values,
    quantityProduced: numberValue(values.quantityProduced, 3),
    materials: values.materials.map(line => ({ ...line, quantity: numberValue(line.quantity, 3), unitCost: numberValue(line.unitCost, 2) })),
    labor: values.labor.map(line => ({ ...line, amount: numberValue(line.amount, 2) })),
    expenses: values.expenses.map(line => ({ ...line, amount: numberValue(line.amount, 2) })),
  };
}

function Totals({ totals, unit, scale }: { totals: ProductionCostTotals | null; unit: string; scale: number }) {
  const formatAmount = useReceptionMoney();
  const styles = useReceptionStyles(baseStyles);
  return <View style={styles.totals} accessibilityLiveRegion="polite">
    <Heading scale={scale}>Resultado</Heading>
    {(['materials', 'labor', 'expenses'] as const).map((key, index) => <View style={styles.totalRow} key={key}>
      <Muted scale={scale}>{['Materiales', 'Mano de obra', 'Otros gastos'][index]}</Muted>
      <Text style={[styles.amount, { fontSize: 16 * scale }]}>{totals ? formatAmount(totals[key]) : '—'}</Text>
    </View>)}
    <View style={styles.divider} />
    <View style={styles.totalRow}><Heading scale={scale}>Costo total</Heading><Text style={[styles.highlight, { fontSize: 21 * scale }]}>{totals ? formatAmount(totals.total) : '—'}</Text></View>
    <View style={styles.totalRow}><View style={styles.unitLabel}><Heading scale={scale}>Costo unitario</Heading><Muted scale={scale}>Por {unit.trim() || 'unidad'}</Muted></View>
      <Text style={[styles.highlight, { fontSize: 21 * scale }]}>{totals ? formatAmount(totals.unitCost) : '—'}</Text></View>
    <Muted scale={scale}>{totals ? 'Costo total dividido entre la cantidad producida.' : 'Completa la cantidad producida y los importes para ver el resultado.'}</Muted>
  </View>;
}

function ProductPicker({ products, ppp, onSelect, onClose, scale }: {
  products: readonly CatalogProduct[]; ppp: ReadonlyMap<string, number | null>; onSelect: (product: CatalogProduct) => void; onClose: () => void; scale: number;
}) {
  const formatAmount = useReceptionMoney();
  const [query, setQuery] = useState('');
  const filtered = useMemo(() => {
    const search = normalizeCatalogText(query);
    return products.filter(product => normalizeCatalogText(product.name).includes(search));
  }, [products, query]);
  return <CatalogDialog title="Elegir material del catálogo" scale={scale} onClose={onClose}>
    <CatalogField label="Buscar material" value={query} onChangeText={setQuery} scale={scale} maxLength={120} />
    {filtered.slice(0, 20).map(product => <Button key={product.id} label={`${product.name} · ${ppp.get(product.id) != null ? `PPP ${formatAmount(ppp.get(product.id)!)}` : 'Sin PPP'}`}
      scale={scale} tone="secondary" onPress={() => onSelect(product)} />)}
    {!filtered.length && <Muted scale={scale}>{query.trim() ? 'No hay materiales con ese nombre.' : 'Todavía no hay productos en el catálogo.'}</Muted>}
    {filtered.length > 20 && <Muted scale={scale}>Escribe más letras para encontrar el material.</Muted>}
    <Button label="Cerrar" onPress={onClose} scale={scale} tone="secondary" />
  </CatalogDialog>;
}

function ExpenseFields({ kind, rows, update, errors, disabled, scale, canAdd }: {
  kind: 'labor' | 'expenses'; rows: ExpenseRow[]; update: (rows: ExpenseRow[]) => void; errors: Errors; disabled: boolean; scale: number; canAdd: boolean;
}) {
  const { currency } = useReceptionHost();
  const styles = useReceptionStyles(baseStyles);
  const title = kind === 'labor' ? 'Mano de obra' : 'Otros gastos';
  return <Card>
    <Heading scale={scale}>{title}</Heading>
    {rows.map((line, index) => <View key={line.id} style={styles.line}>
      <CatalogField label={`${kind === 'labor' ? 'Trabajo' : 'Gasto'} ${index + 1}`} value={line.name} onChangeText={name => update(rows.map(row => row.id === line.id ? { ...row, name } : row))}
        maxLength={120} editable={!disabled} error={errors[`${kind}.${index}.name`]} scale={scale} />
      <CatalogField label={`Importe de ${kind === 'labor' ? 'trabajo' : 'gasto'} ${index + 1} (${currency})`} value={line.amount}
        onChangeText={amount => update(rows.map(row => row.id === line.id ? { ...row, amount } : row))} keyboardType="decimal-pad" inputMode="decimal" maxLength={13}
        editable={!disabled} error={errors[`${kind}.${index}.amount`]} scale={scale} />
      <Button label={`Quitar ${kind === 'labor' ? 'trabajo' : 'gasto'} ${index + 1}`} onPress={() => update(rows.filter(row => row.id !== line.id))} disabled={disabled} scale={scale} tone="quiet" />
    </View>)}
    <Button label={kind === 'labor' ? 'Añadir mano de obra' : 'Añadir otro gasto'} icon="add-outline" scale={scale} tone="secondary" disabled={disabled || !canAdd}
      onPress={() => update([...rows, { id: createCatalogId(), name: '', amount: '' }])} />
  </Card>;
}

function CostEditor({ costing, products, lots, units, onAddUnit, onSave, onClose, scale }: Omit<ProductionCostScreenProps, 'user' | 'onBack' | 'costings'> & {
  costing: ProductionCosting | null; onClose: () => void; scale: number;
}) {
  const { currency } = useReceptionHost();
  const formatAmount = useReceptionMoney();
  const styles = useReceptionStyles(baseStyles);
  const [initial] = useState(() => editorValues(costing));
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<Errors>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const [confirmExit, setConfirmExit] = useState(false);
  const submitting = useRef(false);
  const productById = useMemo(() => new Map(products.map(product => [product.id, product])), [products]);
  const hasChanges = JSON.stringify(initial) !== JSON.stringify(values);
  const canAdd = values.materials.length + values.labor.length + values.expenses.length < PRODUCTION_COST_LIMITS.rows;
  const ppp = useMemo(() => {
    const groups = new Map<string, CatalogLot[]>();
    for (const lot of lots) {
      const group = groups.get(lot.productId) ?? [];
      group.push(lot);
      groups.set(lot.productId, group);
    }
    const byId = new Map(products.map(product => [product.id, product]));
    return new Map([...groups].map(([id, productLots]) => [id, byId.has(id) ? calculateProductPpp(byId.get(id)!, productLots) : null]));
  }, [lots, products]);
  const draft = useMemo(() => toDraft(values), [values]);
  const preview = useMemo(() => {
    try { return { totals: calculateProductionCost(draft), error: null }; }
    catch (cause) {
      const allNumbers = Number.isFinite(draft.quantityProduced) && draft.quantityProduced > 0
        && draft.materials.every(line => Number.isFinite(line.quantity) && Number.isFinite(line.unitCost))
        && [...draft.labor, ...draft.expenses].every(line => Number.isFinite(line.amount));
      return { totals: null, error: allNumbers ? describeError(cause, 'Revisa los importes.') : null };
    }
  }, [draft]);
  const exit = useCallback(() => {
    if (submitting.current) return;
    Keyboard.dismiss();
    if (hasChanges) setConfirmExit(true);
    else onClose();
  }, [hasChanges, onClose]);
  useFocusEffect(useCallback(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { exit(); return true; });
    return () => subscription.remove();
  }, [exit]));

  function change(next: EditorValues) { setValues(next); setErrors({}); setError(null); }
  function updateMaterial(id: string, next: Partial<MaterialRow>) {
    change({ ...values, materials: values.materials.map(row => row.id === id ? { ...row, ...next } : row) });
  }
  function chooseProduct(product: CatalogProduct) {
    const cost = ppp.get(product.id);
    const unit = 'unit' in product && typeof product.unit === 'string' && product.unit.trim() ? product.unit : 'Unidad';
    change({ ...values, materials: [...values.materials, { id: createCatalogId(), productId: product.id, name: product.name, unit, quantity: '', unitCost: cost != null ? String(cost) : '' }] });
    setChoosing(false);
  }
  async function save() {
    if (submitting.current) return;
    Keyboard.dismiss();
    const issues = validateProductionCostDraft(draft);
    if (issues.length) {
      setErrors(Object.fromEntries(issues.map(issue => [issue.path, issue.message])));
      setError(issues[0].message);
      return;
    }
    submitting.current = true;
    setBusy(true);
    setError(null);
    try {
      const normalized = buildProductionCosting(draft);
      const { totals, ...valuesToSave } = normalized;
      void totals;
      await onSave(valuesToSave);
      onClose();
    } catch (cause) { setError(describeError(cause, 'No se pudo guardar el cálculo. Vuelve a intentarlo.')); }
    finally { submitting.current = false; setBusy(false); }
  }

  return <FormFrame footer={<><Button label="Volver" onPress={exit} scale={scale} tone="secondary" disabled={busy} /><Button label="Guardar cálculo" onPress={() => void save()} busy={busy} scale={scale} icon="save-outline" /></>}>
    <Title title={costing ? 'Editar costo de producción' : 'Nuevo costo de producción'} description="Materiales + mano de obra + otros gastos" scale={scale} onBack={exit} />
    <Card>
      <CatalogField label="Nombre del cálculo" value={values.name} onChangeText={name => change({ ...values, name })} maxLength={120} editable={!busy} error={errors.name} scale={scale} />
      <CatalogField label="Cantidad producida" value={values.quantityProduced} onChangeText={quantityProduced => change({ ...values, quantityProduced })}
        keyboardType="decimal-pad" inputMode="decimal" maxLength={13} editable={!busy} error={errors.quantityProduced} scale={scale} />
      <CatalogUnitField label="Unidad producida" units={units} value={values.unit} onChange={unit => change({ ...values, unit })} onAdd={onAddUnit} scale={scale} error={errors.unit} disabled={busy} />
    </Card>
    <Card>
      <Heading scale={scale}>Materiales</Heading>
      {values.materials.map((line, index) => {
        let subtotal: number | null = null;
        try { subtotal = calculateProductionMaterialTotal(numberValue(line.quantity, 3), numberValue(line.unitCost, 2)); } catch { /* Incomplete numeric fields have no subtotal yet. */ }
        const product = line.productId ? productById.get(line.productId) : null;
        const currentPpp = product && catalogUnitKey(product.unit ?? 'Unidad') === catalogUnitKey(line.unit) ? ppp.get(product.id) : null;
        return <View key={line.id} style={styles.line}>
          <CatalogField label={`Material ${index + 1}`} value={line.name} onChangeText={name => updateMaterial(line.id, { name })} maxLength={120} editable={!busy} error={errors[`materials.${index}.name`]} scale={scale} />
          {line.productId && <Muted scale={scale}>Material del catálogo · costo guardado en este cálculo.</Muted>}
          <CatalogUnitField label={`Unidad del material ${index + 1}`} units={units} value={line.unit} onChange={unit => updateMaterial(line.id, { unit })} onAdd={onAddUnit} scale={scale} error={errors[`materials.${index}.unit`]} disabled={busy || line.productId !== null} />
          <CatalogField label={`Cantidad de material ${index + 1}`} value={line.quantity} onChangeText={quantity => updateMaterial(line.id, { quantity })}
            keyboardType="decimal-pad" inputMode="decimal" maxLength={13} editable={!busy} error={errors[`materials.${index}.quantity`]} scale={scale} />
          <CatalogField label={`Costo por ${line.unit.trim() || 'unidad'} de material ${index + 1} (${currency})`} value={line.unitCost} onChangeText={unitCost => updateMaterial(line.id, { unitCost })}
            keyboardType="decimal-pad" inputMode="decimal" maxLength={13} editable={!busy} error={errors[`materials.${index}.unitCost`]} scale={scale} />
          {currentPpp != null && <Button label={`Usar PPP actual: ${formatAmount(currentPpp)}`} onPress={() => updateMaterial(line.id, { unitCost: String(currentPpp) })} disabled={busy} scale={scale} tone="quiet" />}
          {line.productId && currentPpp == null && <Muted scale={scale}>Sin PPP disponible. Escribe el costo por unidad.</Muted>}
          <Muted scale={scale}>Subtotal: {subtotal === null ? '—' : formatAmount(subtotal)}</Muted>
          <Button label={`Quitar material ${index + 1}`} onPress={() => change({ ...values, materials: values.materials.filter(row => row.id !== line.id) })} disabled={busy} scale={scale} tone="quiet" />
        </View>;
      })}
      <Button label="Elegir material del catálogo" onPress={() => setChoosing(true)} disabled={busy || !canAdd} scale={scale} tone="secondary" icon="search-outline" />
      <Button label="Añadir material manual" onPress={() => change({ ...values, materials: [...values.materials, { id: createCatalogId(), productId: null, name: '', unit: 'Unidad', quantity: '', unitCost: '' }] })}
        disabled={busy || !canAdd} scale={scale} tone="secondary" icon="add-outline" />
    </Card>
    <ExpenseFields kind="labor" rows={values.labor} update={labor => change({ ...values, labor })} errors={errors} disabled={busy} scale={scale} canAdd={canAdd} />
    <ExpenseFields kind="expenses" rows={values.expenses} update={expenses => change({ ...values, expenses })} errors={errors} disabled={busy} scale={scale} canAdd={canAdd} />
    {!canAdd && <Muted scale={scale}>Se alcanzó el máximo de {PRODUCTION_COST_LIMITS.rows} conceptos.</Muted>}
    <Totals totals={preview.totals} unit={values.unit} scale={scale} />
    {preview.error && <Notice message={preview.error} scale={scale} />}
    {error && <Notice message={error} scale={scale} />}
    {choosing && <ProductPicker products={products} ppp={ppp} onSelect={chooseProduct} onClose={() => setChoosing(false)} scale={scale} />}
    {confirmExit && <CatalogDialog title="¿Salir del cálculo?" scale={scale} onClose={() => setConfirmExit(false)}>
      <Muted scale={scale}>Se perderán los cambios que no hayas guardado.</Muted>
      <Button label="Seguir editando" onPress={() => setConfirmExit(false)} scale={scale} />
      <Button label="Salir sin guardar" onPress={onClose} scale={scale} tone="secondary" />
    </CatalogDialog>}
  </FormFrame>;
}

function CostWorkspace(props: ProductionCostScreenProps) {
  const formatAmount = useReceptionMoney();
  const host = useReceptionHost();
  const writable = host.allows('writeCatalog');
  const styles = useReceptionStyles(baseStyles);
  const scale = factorFor(props.user.textSize);
  const [editing, setEditing] = useState<{ costing: ProductionCosting | null } | null>(null);
  const [query, setQuery] = useState('');
  const [saved, setSaved] = useState(false);
  const filtered = useMemo(() => props.costings.filter(costing => normalizeCatalogText(costing.name).includes(normalizeCatalogText(query))), [props.costings, query]);
  if (editing && !writable) return <Page>
    <Title title={editing.costing?.name ?? 'Costo de producción'} scale={scale} onBack={() => setEditing(null)} />
    <Notice tone="warning" message="Acceso de consulta. Los cálculos guardados siguen disponibles." scale={scale} />
    {editing.costing && <>
      <Muted scale={scale}>{formatQuantity(editing.costing.quantityProduced)} {editing.costing.unit}</Muted>
      <Totals totals={editing.costing.totals} unit={editing.costing.unit} scale={scale} />
      {!!editing.costing.materials.length && <Card><Heading scale={scale}>Materiales</Heading>
        {editing.costing.materials.map(line => <View key={line.id} style={styles.line}>
          <Heading scale={scale}>{line.name}</Heading>
          <Muted scale={scale}>{formatQuantity(line.quantity)} {line.unit} × {formatAmount(line.unitCost)}</Muted>
        </View>)}
      </Card>}
      {(['labor', 'expenses'] as const).map(kind => !!editing.costing![kind].length && <Card key={kind}>
        <Heading scale={scale}>{kind === 'labor' ? 'Mano de obra' : 'Otros gastos'}</Heading>
        {editing.costing![kind].map(line => <Muted key={line.id} scale={scale}>{line.name}: {formatAmount(line.amount)}</Muted>)}
      </Card>)}
    </>}
  </Page>;
  if (editing) return <CostEditor key={editing.costing?.id ?? 'new'} {...props} costing={editing.costing} scale={scale} onClose={() => setEditing(null)}
    onSave={async draft => { await props.onSave(draft); setSaved(true); }} />;
  return <SafeAreaView style={styles.safe}>
    <FlatList data={filtered} keyExtractor={item => item.id} contentContainerStyle={styles.list} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
      ListHeaderComponent={<View style={styles.listHeader}>
        <Title title="Costo de producción" description="Calcula el costo total y por unidad de tu producción." scale={scale} onBack={props.onBack} />
        <Button label="Nuevo cálculo" icon="add-outline" disabled={!writable} onPress={() => { if (writable) { setSaved(false); setEditing({ costing: null }); } }} scale={scale} />
        {saved && <Notice tone="success" message="Cálculo guardado en este dispositivo. Se sincronizará cuando haya conexión." scale={scale} />}
        <CatalogField label="Buscar cálculo guardado" value={query} onChangeText={setQuery} scale={scale} maxLength={120} />
        <Heading scale={scale}>Cálculos guardados</Heading>
      </View>}
      ListEmptyComponent={<Card><Muted scale={scale}>{query.trim() ? 'No hay cálculos con ese nombre.' : 'Todavía no hay cálculos guardados. Crea el primero para consultar sus costos después.'}</Muted></Card>}
      renderItem={({ item }) => <View style={styles.listItem}><Card>
        <Heading scale={scale}>{item.name}</Heading>
        <Muted scale={scale}>{formatQuantity(item.quantityProduced)} {item.unit}</Muted>
        <Text style={[styles.amount, { fontSize: 17 * scale }]}>Total: {formatAmount(item.totals.total)}</Text>
        <Text style={[styles.highlight, { fontSize: 17 * scale }]}>Por unidad: {formatAmount(item.totals.unitCost)}</Text>
        <Button label={`Abrir ${item.name}`} onPress={() => { setSaved(false); setEditing({ costing: item }); }} tone="secondary" scale={scale} />
      </Card></View>} />
    <VoiceStatus />
  </SafeAreaView>;
}

export function ProductionCostScreen(props: ProductionCostScreenProps) {
  const host = useReceptionHost();
  if (props.user.role !== 'admin' || !host.allows('viewCosts')) return <Page><Title title="Costo de producción" onBack={props.onBack} scale={factorFor(props.user.textSize)} /><Notice message="Solo los administradores pueden consultar costos de producción." scale={factorFor(props.user.textSize)} /></Page>;
  return <CostWorkspace {...props} />;
}

const baseStyles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  list: { padding: 20, paddingBottom: 36, width: '100%', maxWidth: layout.contentWidth + 40, alignSelf: 'center' },
  listHeader: { gap: 18, paddingBottom: 18 },
  listItem: { marginBottom: 16 },
  line: { gap: 14, paddingTop: 16, borderTopWidth: 1, borderTopColor: colors.border },
  totals: { padding: 20, gap: 16, borderWidth: 1, borderColor: colors.accent, backgroundColor: colors.tint, borderRadius: shape.card },
  totalRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 },
  unitLabel: { flexShrink: 1, gap: 3 },
  amount: { color: colors.text, fontFamily: fonts.medium, flexShrink: 1 },
  highlight: { color: colors.accent, fontFamily: fonts.semibold, flexShrink: 1 },
  divider: { height: 1, backgroundColor: colors.border },
});

import { useState } from 'react';
import type { CatalogLot, CatalogOperation, CatalogSupplier } from '../lib/catalogTypes';
import { createCatalogId } from '../lib/catalogId';
import { CatalogDialog, CatalogField, Muted } from './catalogUi';
import { Button, Notice } from './ReceptionScreens';
import { SupplierField, type Choice } from './catalogFormFields';

export function SupplierLotEditor({ lot, suppliers, scale, onSave }: {
  lot: CatalogLot; suppliers: readonly CatalogSupplier[]; scale: number; onSave(operation: CatalogOperation): Promise<void>;
}) {
  const [mode, setMode] = useState<'assign' | 'details' | null>(null);
  const [selected, setSelected] = useState<Choice<CatalogSupplier> | null>(null);
  const [original, setOriginal] = useState<CatalogSupplier | null>(null);
  const [draft, setDraft] = useState<CatalogSupplier | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const open = () => {
    const supplier = suppliers.find(row => row.id === lot.supplierId) ?? null;
    setSelected(supplier ? { value: { ...supplier }, created: false } : null);
    setOriginal(supplier ? { ...supplier } : null); setDraft(supplier ? { ...supplier } : null);
    setError(''); setMessage(''); setMode('assign');
  };
  const save = async () => {
    if (busy) return;
    if (mode === 'details' && (!draft?.name.trim() || !original)) { setError('Escribe el nombre del proveedor.'); return; }
    if (mode === 'assign' && !selected) { setError('Selecciona el proveedor del lote.'); return; }
    setBusy(true); setError('');
    try {
      const operation: CatalogOperation = mode === 'details' ? {
        id: createCatalogId(), kind: 'edit-supplier', expected: original!,
        supplier: Object.fromEntries(Object.entries(draft!).map(([key, value]) => [key, value.trim()])) as unknown as CatalogSupplier,
      } : {
        id: createCatalogId(), kind: 'change-lot-supplier', lotId: lot.id, previousSupplierId: lot.supplierId,
        supplierId: selected!.value.id, ...(selected!.created ? { supplier: selected!.value } : {}),
      };
      await onSave(operation); setMode(null); setMessage('Cambio guardado en este teléfono. Se sincroniza al tener conexión.');
    } catch (problem) { setError(problem instanceof Error ? problem.message : 'No se pudo guardar el cambio. Tus datos siguen en el formulario.'); }
    finally { setBusy(false); }
  };
  return <>
    <Button label="Editar proveedor" onPress={open} scale={scale} tone="quiet" icon="create-outline" />
    {!!message && <Notice message={message} scale={scale} />}
    {mode && <CatalogDialog title={mode === 'details' ? 'Editar datos del proveedor' : 'Proveedor de este lote'} onClose={() => { if (!busy) setMode(null); }} scale={scale}>
      {mode === 'assign' ? <>
        <Muted scale={scale}>Elige quién suministró este lote. Sus cantidades y costos se conservan.</Muted>
        <SupplierField suppliers={suppliers} value={selected} onChange={value => { setSelected(value); setError(''); }} scale={scale} disabled={busy} />
        {original && <Button label={`Editar datos de ${original.name}`} onPress={() => { setMode('details'); setError(''); }} scale={scale} tone="secondary" />}
      </> : <>
        <Muted scale={scale}>Estos datos se actualizan en todos los lotes vinculados a este proveedor.</Muted>
        {([['name','Nombre del proveedor',120],['phone','Teléfono',50],['nit','NIT',40],['address','Dirección',250],['contact','Contacto',120]] as const).map(([key,label,maxLength]) =>
          <CatalogField key={key} label={label} value={draft?.[key] ?? ''} maxLength={maxLength} editable={!busy} scale={scale}
            onChangeText={value => setDraft(current => current ? { ...current, [key]: value } : current)} />)}
        <Button label="Volver al lote" onPress={() => { setMode('assign'); setError(''); }} scale={scale} tone="secondary" disabled={busy} />
      </>}
      {!!error && <Notice message={error} tone="warning" scale={scale} />}
      <Button label="Guardar cambio" onPress={() => { void save(); }} scale={scale} busy={busy}
        disabled={mode === 'assign' && selected?.value.id === lot.supplierId} />
    </CatalogDialog>}
  </>;
}

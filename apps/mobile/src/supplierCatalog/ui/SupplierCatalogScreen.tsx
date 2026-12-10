import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { createSupplierCatalogId } from '../ids';
import type {
  CatalogSupplier, SupplierCatalog, SupplierCatalogItem, SupplierCatalogItemInput, SupplierCatalogOperation,
} from '../../../../api/src/contracts/supplierCatalog';
import { useSupplierCatalog } from '../SupplierCatalogProvider';
import { SupplierCatalogImport } from '../import/SupplierCatalogImport';
import { SupplierCatalogAiImport } from '../scan/SupplierCatalogAiImport';
import { SupplierCatalogPricing } from '../pricing/SupplierCatalogPricing';
import { SupplierCatalogExport } from '../export/SupplierCatalogExport';
import { SupplierCatalogUpdateReview, type CatalogUpdateConfirmation } from '../updates/SupplierCatalogUpdateReview';
import { CatalogUpdateCancelledError, createCatalogImportCoordinator, type CatalogUpdateRequest } from '../updates/coordinator';
import { catalogUpdateFingerprint } from '../updates/model';
import { useAuth } from '../../context/AuthContext';
import { useBusiness } from '../../context/BusinessContext';
import { useTheme } from '../../theme/ThemeContext';
import { FormModal } from '../../components/FormModal';
import { PrimaryButton } from '../../components/PrimaryButton';
import { feedback } from '../../lib/feedback';
import { formatDate, formatMoney } from '../../lib/format';
import { catalogSearchKey } from './catalogFormModel';
import { SupplierCatalogEditor, SupplierEditor, SupplierItemEditor } from './SupplierCatalogForms';
import { SupplierCatalogQuickImport } from './SupplierCatalogQuickImport';

type Editor = { kind: 'supplier'; supplier?: CatalogSupplier }
  | { kind: 'catalog'; supplierId: string; catalog?: SupplierCatalog }
  | { kind: 'item'; catalog: SupplierCatalog; item?: SupplierCatalogItem };

function Empty({ title, message }: { title: string; message: string }) {
  const { colors } = useTheme();
  return <View style={styles.empty}><Ionicons name="albums-outline" color={colors.primary} size={34} />
    <Text style={[styles.emptyTitle, { color: colors.text }]}>{title}</Text>
    <Text style={[styles.emptyText, { color: colors.muted }]}>{message}</Text>
  </View>;
}

function OperationLabel({ operation }: { operation: SupplierCatalogOperation }) {
  const { colors } = useTheme();
  const label = operation.kind === 'save-supplier' ? `Proveedor · ${operation.supplier.name}`
    : operation.kind === 'save-catalog' ? `Catálogo · ${operation.catalog.name}`
      : operation.kind === 'save-items' || operation.kind === 'update-list' ? `${operation.items.length} ${operation.items.length === 1 ? 'artículo' : 'artículos'} del catálogo`
        : 'Quitar artículo del catálogo';
  return <Text style={[styles.name, { color: colors.text }]}>{label}</Text>;
}

export function SupplierCatalogScreen({ initialCatalogId }: { initialCatalogId?: string } = {}) {
  const { user, token } = useAuth();
  const { business } = useBusiness();
  const { colors } = useTheme();
  const state = useSupplierCatalog();
  const { snapshot, ready, canManage, readOnly, pendingCount, pendingOperations, blockedOperationId, syncing, error, refresh, enqueue, discardOperation } = state;
  const isAdmin = user?.role === 'admin';
  const [supplierId, setSupplierId] = useState<string | null>(null);
  const [catalogId, setCatalogId] = useState<string | null>(initialCatalogId ?? null);
  const [browseSuppliers, setBrowseSuppliers] = useState(false);
  const [quickImport, setQuickImport] = useState<'file' | 'scan' | null>(null);
  const [catalogPicker, setCatalogPicker] = useState<'pricing' | 'export' | null>(null);
  const [search, setSearch] = useState('');
  const [editor, setEditor] = useState<Editor | null>(null);
  const [detail, setDetail] = useState<SupplierCatalogItem | null>(null);
  const [showImport, setShowImport] = useState(false);
  const [showAiImport, setShowAiImport] = useState(false);
  const [showPricing, setShowPricing] = useState(false), [showExport, setShowExport] = useState(false), [showInactive, setShowInactive] = useState(false);
  const [comparison, setComparison] = useState<CatalogUpdateRequest | null>(null);
  const [coordinator] = useState(() => createCatalogImportCoordinator(setComparison));
  const [showPending, setShowPending] = useState(false);
  const [discarding, setDiscarding] = useState<string | null>(null);
  const alive = useRef(true);
  const confirming = useRef(false), identity = [token, user?.businessId, user?.id, user?.role].join(':');
  const live = useRef({ identity, canManage, enqueue, snapshot });
  useLayoutEffect(() => { live.current = { identity, canManage, enqueue, snapshot }; coordinator.authorize(identity, canManage); }, [identity, canManage, enqueue, snapshot, coordinator]);
  useEffect(() => { alive.current = true; return () => { alive.current = false; coordinator.stop(); }; }, [coordinator]);
  const catalog = snapshot.catalogs.find(value => value.id === catalogId && (!supplierId || value.supplierId === supplierId));
  const supplier = snapshot.suppliers.find(value => value.id === (supplierId ?? catalog?.supplierId));
  const supplierNames = useMemo(() => new Map(snapshot.suppliers.map(value => [value.id, value.name])), [snapshot.suppliers]);
  const catalogItems = useMemo(() => snapshot.items.filter(value => value.catalogId === catalog?.id), [snapshot.items, catalog?.id]);
  const term = catalogSearchKey(search);
  const suppliers = snapshot.suppliers.filter(value => !term || catalogSearchKey([value.name, value.contact, value.phone, value.email].join(' ')).includes(term));
  const catalogs = snapshot.catalogs.filter(value => value.supplierId === supplier?.id && (!term || catalogSearchKey([value.name, value.sourceName].join(' ')).includes(term)));
  const items = catalogItems.filter(value => (showInactive || value.active !== false) && (!term || catalogSearchKey([value.name, value.sku, value.brand, value.origin, value.unit, value.description].join(' ')).includes(term)));
  const catalogCount = useMemo(() => {
    const counts = new Map<string, number>();
    snapshot.catalogs.forEach(value => counts.set(value.supplierId, (counts.get(value.supplierId) ?? 0) + 1));
    return counts;
  }, [snapshot.catalogs]);
  const itemCounts = useMemo(() => {
    const counts = new Map<string, number>();
    snapshot.items.filter(value => value.active !== false).forEach(value => counts.set(value.catalogId, (counts.get(value.catalogId) ?? 0) + 1));
    return counts;
  }, [snapshot.items]);
  const money = (value: number | null | undefined, currency = catalog?.currency || business?.moneda || 'Bs.') => value == null ? 'Sin precio' : formatMoney(value, currency);
  const chooseSupplier = (value: string) => { setSupplierId(value); setCatalogId(null); setSearch(''); };
  const chooseCatalog = (value: string) => { const selected = snapshot.catalogs.find(item => item.id === value); if (!selected) return;
    setSupplierId(selected.supplierId); setCatalogId(value); setSearch(''); };
  const back = () => {
    if (catalog && browseSuppliers) setCatalogId(null); else { setSupplierId(null); setCatalogId(null); setBrowseSuppliers(false); }
    setSearch('');
  };
  const saved = () => {
    if (alive.current) feedback.success('Guardado', 'El cambio quedó guardado en este teléfono y se sincronizará automáticamente.');
  };
  const submit = async (operation: SupplierCatalogOperation) => { await enqueue(operation); saved(); };
  const discard = (operation: SupplierCatalogOperation) => {
    if (operation.id !== blockedOperationId) return;
    feedback.warning('Descartar cambio local', 'Este cambio y sus cambios locales relacionados se quitarán de este teléfono. Se conservarán los datos confirmados de tu empresa.', [
      { text: 'Conservar', style: 'cancel' },
      { text: 'Descartar', style: 'destructive', onPress: async () => {
        if (!alive.current || discarding) return;
        setDiscarding(operation.id);
        try { await discardOperation(operation.id); }
        catch (failure) { if (alive.current) feedback.error('No se pudo descartar', failure instanceof Error ? failure.message : 'Vuelve a intentarlo.'); }
        finally { if (alive.current) setDiscarding(null); }
      } },
    ]);
  };
  const importItems = async (values: SupplierCatalogItemInput[], source: { type: 'csv' | 'xlsx' | 'pdf' | 'images'; name: string }, draftKey?: string) => {
    if (!catalog || !alive.current || !live.current.canManage || live.current.identity !== identity) throw new CatalogUpdateCancelledError('Tu acceso actual no permite importar artículos.');
    await coordinator.begin({ id: createSupplierCatalogId(), identity, catalog, items: catalogItems, incoming: values, source, draftKey });
  };
  const confirmComparison = async (value: CatalogUpdateConfirmation) => {
    const pending = coordinator.current(), access = live.current;
    if (!pending || pending.id !== comparison?.id || pending.identity !== access.identity || !access.canManage || !alive.current) throw new CatalogUpdateCancelledError('Tu sesión o permiso cambió.');
    if (confirming.current) throw new Error('La actualización ya se está guardando.');
    const currentCatalog = access.snapshot.catalogs.find(item => item.id === pending.catalog.id);
    const currentItems = access.snapshot.items.filter(item => item.catalogId === pending.catalog.id);
    if (!currentCatalog || currentCatalog.version !== value.expectedVersion || catalogUpdateFingerprint(currentCatalog, currentItems) !== value.baselineFingerprint)
      throw new Error('El catálogo cambió. Actualiza la comparación antes de confirmar.');
    confirming.current = true;
    try {
      await access.enqueue({ id: createSupplierCatalogId(), kind: 'update-list', expectedVersion: value.expectedVersion, catalogId: pending.catalog.id,
        items: value.items, inactiveItemIds: value.inactiveItemIds, source: pending.source }, pending.draftKey);
      if (alive.current && coordinator.complete(pending.id)) saved();
    } finally { confirming.current = false; }
  };
  const sourceLabel = (value: SupplierCatalog) => ({ manual: 'Registro manual', xlsx: 'Excel', csv: 'CSV', pdf: 'PDF', images: 'Imágenes' }[value.source]);
  const openTool = (tool: 'pricing' | 'export') => {
    if (catalog) { if (tool === 'pricing') setShowPricing(true); else setShowExport(true); return; }
    if (!snapshot.catalogs.length) { feedback.warning('Tu primer catálogo', `Importa un archivo o lee un PDF para ${tool === 'pricing' ? 'ajustar sus precios' : 'exportarlo con el logo de tu empresa'}.`); return; }
    setCatalogPicker(tool);
  };
  const toolButton = (label: string, icon: keyof typeof Ionicons.glyphMap, onPress: () => void, disabled = false) =>
    <Pressable accessibilityRole="button" accessibilityLabel={label} disabled={disabled} onPress={onPress}
      style={[styles.tool, { backgroundColor: colors.surface, borderColor: colors.border, opacity: disabled ? .5 : 1 }]}>
      <Ionicons name={icon} size={25} color={colors.primary} /><Text style={[styles.actionText, { color: colors.text }]}>{label}</Text>
    </Pressable>;
  const renderHeader = () => <View style={styles.head}>
    {(supplier || catalog) && <Pressable accessibilityRole="button" onPress={back} style={styles.breadcrumb}>
      <Ionicons name="arrow-back" size={19} color={colors.primary} />
      <Text style={[styles.breadcrumbText, { color: colors.primary }]}>{catalog && browseSuppliers ? supplier?.name : 'Mis catálogos'}</Text>
    </Pressable>}
    <View style={styles.titleRow}>
      <View style={styles.grow}><Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>{catalog?.name || supplier?.name || (browseSuppliers ? 'Proveedores' : 'Tus catálogos')}</Text>
        <Text style={[styles.caption, { color: colors.muted }]}>{catalog ? `${catalog.currency} · ${sourceLabel(catalog)}${catalog.sourceName ? ` · ${catalog.sourceName}` : ''}`
          : supplier ? [supplier.contact, supplier.phone, supplier.email].filter(Boolean).join(' · ') || 'Catálogos de este proveedor'
            : 'Organiza las listas de productos que recibes de cada proveedor.'}</Text>
      </View>
      {canManage && (supplier || catalog) && <Pressable accessibilityRole="button" accessibilityLabel={catalog ? 'Editar catálogo' : 'Editar proveedor'}
        onPress={() => setEditor(catalog ? { kind: 'catalog', supplierId: catalog.supplierId, catalog } : { kind: 'supplier', supplier })}
        style={[styles.icon, { backgroundColor: colors.primary + '15' }]}><Ionicons name="create-outline" size={22} color={colors.primary} /></Pressable>}
    </View>
    {supplier?.notes && !catalog ? <Text style={[styles.notes, { color: colors.muted }]}>{supplier.notes}</Text> : null}
    {catalog && <Text style={[styles.caption, { color: colors.muted }]}>Revisión {catalog.listRevision ?? 0}{catalog.lastImportedAt ? ` · Importado ${Number.isFinite(Date.parse(catalog.lastImportedAt)) ? formatDate(catalog.lastImportedAt) : 'pendiente de sincronizar'}` : ''}</Text>}
    {readOnly && isAdmin && <Text style={[styles.caption, { color: colors.muted }]}>Acceso de consulta</Text>}
    <View style={styles.actions}>
      {toolButton('Importar archivo', 'document-attach-outline', () => catalog ? setShowImport(true) : setQuickImport('file'), !canManage)}
      {toolButton('Leer PDF o fotos', 'scan-outline', () => catalog ? setShowAiImport(true) : setQuickImport('scan'), !canManage)}
    </View>
    <View style={styles.actions}>
      {toolButton('Precios', 'pricetags-outline', () => openTool('pricing'), !canManage)}
      {toolButton('Exportar PDF', 'share-outline', () => openTool('export'))}
    </View>
    {!supplier && !catalog && <View style={styles.actions}>
      <Pressable accessibilityRole="button" accessibilityLabel={browseSuppliers ? 'Ver catálogos guardados' : 'Ver proveedores'} style={styles.smallAction}
        onPress={() => { setBrowseSuppliers(value => !value); setSearch(''); }}><Text style={{ color: colors.primary }}>{browseSuppliers ? 'Catálogos guardados' : 'Proveedores'}</Text></Pressable>
    </View>}
    {canManage && (catalog || supplier || browseSuppliers) && <View style={styles.actions}>
      <View style={styles.grow}><PrimaryButton style={styles.mainAction} title={catalog ? 'Añadir artículo' : supplier ? 'Nuevo catálogo' : 'Nuevo proveedor'} icon="add"
        onPress={() => setEditor(catalog ? { kind: 'item', catalog } : supplier ? { kind: 'catalog', supplierId: supplier.id } : { kind: 'supplier' })} /></View>
    </View>}
    {(pendingCount > 0 || syncing || error) && <View style={[styles.sync, { backgroundColor: colors.surface, borderColor: error ? colors.error : colors.border }]}>
      {syncing ? <ActivityIndicator size="small" color={colors.primary} /> : <Ionicons name={error ? 'alert-circle-outline' : 'cloud-upload-outline'} size={21} color={error ? colors.error : colors.primary} />}
      <View style={styles.grow}><Text style={[styles.caption, { color: error ? colors.error : colors.muted }]}>{error || (syncing ? 'Sincronizando catálogo…' : `${pendingCount} ${pendingCount === 1 ? 'cambio pendiente' : 'cambios pendientes'}`)}</Text></View>
      {error ? <Pressable accessibilityRole="button" onPress={() => { void refresh(); }} style={styles.smallAction}><Text style={{ color: colors.primary }}>Reintentar</Text></Pressable> : null}
      {pendingCount > 0 && isAdmin ? <Pressable accessibilityRole="button" accessibilityLabel="Revisar cambios pendientes" onPress={() => setShowPending(true)} style={styles.smallAction}><Text style={{ color: colors.primary }}>Revisar</Text></Pressable> : null}
    </View>}
    <View style={[styles.search, { borderColor: colors.border, backgroundColor: colors.surface }]}>
      <Ionicons name="search-outline" size={20} color={colors.muted} />
      <TextInput accessibilityLabel={catalog ? 'Buscar artículos del proveedor' : supplier || !browseSuppliers ? 'Buscar catálogos' : 'Buscar proveedores'}
        placeholder={catalog ? 'Nombre, código, marca…' : supplier || !browseSuppliers ? 'Buscar catálogo o proveedor' : 'Buscar proveedor'} placeholderTextColor={colors.muted}
        value={search} onChangeText={setSearch} autoCorrect={false} style={[styles.searchInput, { color: colors.text }]} />
      {!!search && <Pressable accessibilityRole="button" accessibilityLabel="Limpiar búsqueda" onPress={() => setSearch('')} style={styles.smallAction}><Ionicons name="close-circle" size={20} color={colors.muted} /></Pressable>}
    </View>
    {catalog && <Pressable accessibilityRole="checkbox" accessibilityLabel="Mostrar no disponibles" accessibilityState={{ checked: showInactive }} onPress={() => setShowInactive(value => !value)} style={styles.filterInactive}>
      <Ionicons name={showInactive ? 'checkbox' : 'square-outline'} size={23} color={showInactive ? colors.primary : colors.muted} /><Text style={[styles.caption, { color: colors.muted }]}>Mostrar no disponibles</Text></Pressable>}
  </View>;
  const homeCatalogs = snapshot.catalogs.filter(value => !term || catalogSearchKey([value.name, value.sourceName, supplierNames.get(value.supplierId)].join(' ')).includes(term));
  const records = catalog ? items : supplier ? catalogs : browseSuppliers ? suppliers : homeCatalogs;
  return <View style={styles.screen}>
    <FlatList data={records as (CatalogSupplier | SupplierCatalog | SupplierCatalogItem)[]} keyExtractor={value => value.id}
      keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" contentContainerStyle={styles.list}
      refreshControl={<RefreshControl refreshing={syncing && ready} onRefresh={() => { void refresh(); }} tintColor={colors.primary} colors={[colors.primary]} />}
      ListHeaderComponent={renderHeader()}
      ListEmptyComponent={!ready ? <ActivityIndicator accessibilityLabel="Abriendo catálogo de proveedores" style={styles.loading} size="large" color={colors.primary} />
        : <Empty title={term ? 'Sin coincidencias' : catalog ? 'Añade tu primer artículo' : supplier ? 'Crea tu primer catálogo' : 'Importa tu primer catálogo'}
          message={term ? 'Prueba otro nombre o código.' : catalog ? canManage ? 'Registra artículos a mano o importa una lista Excel o CSV.' : 'Este catálogo todavía no tiene artículos.'
            : supplier ? canManage ? 'Crea una lista para organizar sus productos y precios.' : 'Este proveedor todavía no tiene catálogos.'
              : canManage ? 'Empieza con un Excel, CSV, PDF o fotos. Al guardar podrás indicar el proveedor.' : 'Los catálogos compartidos aparecerán aquí.'} />}
      renderItem={({ item: record }) => {
        if (catalog) {
          const item = record as SupplierCatalogItem;
          return <Pressable accessibilityRole="button" accessibilityLabel={`Ver artículo ${item.name}`}
            onPress={() => canManage ? setEditor({ kind: 'item', catalog, item }) : setDetail(item)}
            style={[styles.card, { backgroundColor: colors.surface }]}>
            <View style={[styles.recordIcon, { backgroundColor: colors.primary + '15' }]}><Ionicons name="cube-outline" size={24} color={colors.primary} /></View>
            <View style={styles.grow}><Text style={[styles.name, { color: colors.text }]}>{item.name}</Text>
              {item.active === false && <Text style={[styles.caption, { color: colors.muted }]}>No disponible</Text>}
              <Text style={[styles.caption, { color: colors.muted }]}>{[item.sku, item.brand, item.unit].filter(Boolean).join(' · ')}</Text>
              {isAdmin && <Text style={[styles.caption, { color: colors.muted }]}>Costo: {money(item.supplierPrice)}</Text>}</View>
            <View style={styles.end}><Text style={[styles.price, { color: colors.text }]}>{money(item.salePrice)}</Text><Ionicons name="chevron-forward" color={colors.muted} size={18} /></View>
          </Pressable>;
        }
        const value = record as CatalogSupplier | SupplierCatalog;
        const isCatalog = 'supplierId' in value;
        const count = isCatalog ? itemCounts.get(value.id) ?? 0 : catalogCount.get(value.id) ?? 0;
        return <Pressable accessibilityRole="button" accessibilityLabel={`Abrir ${value.name}`} onPress={() => isCatalog ? chooseCatalog(value.id) : chooseSupplier(value.id)}
          style={[styles.card, { backgroundColor: colors.surface }]}>
          <View style={[styles.recordIcon, { backgroundColor: colors.primary + '15' }]}><Ionicons name={isCatalog ? 'albums-outline' : 'business-outline'} size={24} color={colors.primary} /></View>
          <View style={styles.grow}><Text style={[styles.name, { color: colors.text }]}>{value.name}</Text>
            <Text style={[styles.caption, { color: colors.muted }]}>{isCatalog ? `${count} ${count === 1 ? 'artículo' : 'artículos'} · ${value.currency}`
              : `${count} ${count === 1 ? 'catálogo' : 'catálogos'}${value.contact ? ` · ${value.contact}` : ''}`}</Text>
            {isCatalog && !supplier && <Text style={[styles.caption, { color: colors.muted }]}>{supplierNames.get(value.supplierId)}</Text>}
          </View><Ionicons name="chevron-forward" color={colors.muted} size={20} />
        </Pressable>;
      }} />

    {quickImport && canManage && <SupplierCatalogQuickImport mode={quickImport} onClose={() => setQuickImport(null)}
      onSaved={(newSupplierId, id) => { setSupplierId(newSupplierId); setCatalogId(id); setSearch(''); setQuickImport(null); saved(); }} />}
    {catalogPicker && <FormModal visible title={catalogPicker === 'pricing' ? 'Precios de un catálogo' : 'Exportar un catálogo'} icon="albums-outline" onClose={() => setCatalogPicker(null)}>
      {snapshot.catalogs.map(value => <Pressable key={value.id} accessibilityRole="button" accessibilityLabel={`Seleccionar catálogo ${value.name}`} style={styles.pendingRow}
        onPress={() => { const action = catalogPicker; chooseCatalog(value.id); setCatalogPicker(null); if (action === 'pricing') setShowPricing(true); else setShowExport(true); }}>
        <Text style={[styles.name, { color: colors.text }]}>{value.name}</Text><Text style={{ color: colors.muted }}>{supplierNames.get(value.supplierId)}</Text>
      </Pressable>)}
    </FormModal>}
    {editor?.kind === 'supplier' && <SupplierEditor supplier={editor.supplier} allowed={canManage} onClose={() => setEditor(null)}
      onSave={async (input, version) => { await submit({ id: createSupplierCatalogId(), kind: 'save-supplier', expectedVersion: version, supplier: input });
        if (alive.current) chooseSupplier(input.id); }} />}
    {editor?.kind === 'catalog' && <SupplierCatalogEditor catalog={editor.catalog} supplierId={editor.supplierId}
      currency={business?.moneda || 'Bs.'} allowed={canManage} onClose={() => setEditor(null)}
      onSave={async (input, version) => { await submit({ id: createSupplierCatalogId(), kind: 'save-catalog', expectedVersion: version, catalog: input });
        if (alive.current) { setSupplierId(input.supplierId); chooseCatalog(input.id); } }} />}
    {editor?.kind === 'item' && <SupplierItemEditor catalog={editor.catalog} item={editor.item} allowed={canManage} onClose={() => setEditor(null)}
      onSave={(input, version) => submit({ id: createSupplierCatalogId(), kind: 'save-items', expectedVersion: version, catalogId: input.catalogId, items: [input] })}
      onDelete={(item, version) => submit({ id: createSupplierCatalogId(), kind: 'delete-item', expectedVersion: version, catalogId: item.catalogId, itemId: item.id })} />}
    <SupplierCatalogImport visible={showImport && canManage && !!catalog} catalog={catalog ?? null} existingItems={catalogItems}
      disabled={!canManage} onClose={() => setShowImport(false)} onImport={importItems} />
    <SupplierCatalogAiImport visible={showAiImport && canManage && !!catalog} catalog={catalog ?? null} existingItems={catalogItems}
      disabled={!canManage} onClose={() => setShowAiImport(false)} onImport={importItems} />
    <SupplierCatalogPricing visible={showPricing && canManage && !!catalog} catalog={catalog ?? null} items={catalogItems} onClose={() => setShowPricing(false)} />
    <SupplierCatalogExport visible={showExport && !!catalog} catalog={catalog ?? null} items={catalogItems} onClose={() => setShowExport(false)} />
    {comparison && canManage && <SupplierCatalogUpdateReview key={comparison.id} request={comparison}
      catalog={snapshot.catalogs.find(item => item.id === comparison.catalog.id) ?? null} items={snapshot.items.filter(item => item.catalogId === comparison.catalog.id)}
      allowed={canManage} onClose={() => coordinator.cancel()} onConfirm={confirmComparison} />}
    <FormModal visible={!!detail} title={detail?.name || 'Artículo'} icon="cube-outline" onClose={() => setDetail(null)}>
      {detail && <>
        <Text style={[styles.detailPrice, { color: colors.primary }]}>{money(detail.salePrice)}</Text>
        {([['Código', detail.sku], ['Unidad de medida', detail.unit], ['Marca', detail.brand], ['Procedencia', detail.origin], ['Descripción', detail.description],
          ...(isAdmin ? [['Costo del proveedor', money(detail.supplierPrice)]] : [])] as [string, string][])
          .filter(([, value]) => value).map(([label, value]) => <View key={label} style={styles.detailRow}>
            <Text style={[styles.caption, { color: colors.muted }]}>{label}</Text><Text style={[styles.description, { color: colors.text }]}>{value}</Text>
          </View>)}
      </>}
    </FormModal>
    <FormModal visible={showPending && isAdmin} title="Cambios pendientes" icon="cloud-upload-outline" onClose={() => { if (!discarding) setShowPending(false); }}>
      {!pendingOperations.length ? <Text style={{ color: colors.muted }}>Todos los cambios están confirmados.</Text> : pendingOperations.map(operation => <View key={operation.id} style={[styles.pendingRow, { borderColor: colors.border }]}>
        <OperationLabel operation={operation} />
        {operation.id === blockedOperationId && <Pressable accessibilityRole="button" accessibilityLabel="Descartar este cambio local" disabled={!!discarding} onPress={() => discard(operation)} style={styles.smallAction}>
          <Text style={{ color: colors.error }}>{discarding === operation.id ? 'Descartando…' : 'Descartar cambio local'}</Text>
        </Pressable>}
      </View>)}
    </FormModal>
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1 }, list: { paddingHorizontal: 20, paddingBottom: 32, gap: 10, flexGrow: 1 },
  head: { gap: 14, paddingTop: 6, marginBottom: 6 }, titleRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { fontFamily: 'Poppins-Bold', fontSize: 21 }, name: { fontFamily: 'Poppins-SemiBold', fontSize: 14 },
  caption: { fontFamily: 'Poppins', fontSize: 12, lineHeight: 19 }, notes: { fontFamily: 'Poppins', fontSize: 13, lineHeight: 21 },
  grow: { flex: 1, minWidth: 0, gap: 5 }, breadcrumb: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  breadcrumbText: { fontFamily: 'Poppins-Medium', fontSize: 13, flexShrink: 1 },
  icon: { width: 44, minHeight: 44, borderRadius: 14, justifyContent: 'center', alignItems: 'center' },
  actions: { flexDirection: 'row', gap: 10, alignItems: 'stretch' }, mainAction: { minHeight: 56 },
  tool: { flex: 1, minHeight: 86, borderWidth: 1, borderRadius: 20, justifyContent: 'center', alignItems: 'center', gap: 8, padding: 12 },
  importButton: { flex: 1, minHeight: 56, borderWidth: 1, borderRadius: 28, flexDirection: 'row',
    alignItems: 'center', justifyContent: 'center', gap: 5, padding: 10 }, actionText: { fontFamily: 'Poppins-SemiBold', fontSize: 12, textAlign: 'center' },
  aiImportButton: { minHeight: 52, borderWidth: 1, borderRadius: 28, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8, padding: 12 },
  filterInactive: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 9 },
  sync: { padding: 12, borderRadius: 16, borderWidth: 1, flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  smallAction: { minHeight: 44, minWidth: 40, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 6 },
  search: { minHeight: 52, borderRadius: 16, borderWidth: 1, paddingHorizontal: 14, gap: 9, flexDirection: 'row', alignItems: 'center' },
  searchInput: { flex: 1, minWidth: 0, paddingVertical: 12, fontSize: 14, fontFamily: 'Poppins' },
  card: { padding: 16, minHeight: 90, borderRadius: 20, flexDirection: 'row', alignItems: 'center', gap: 12 },
  recordIcon: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center' }, end: { gap: 8, alignItems: 'flex-end', maxWidth: '36%' },
  price: { fontFamily: 'Poppins-Bold', fontSize: 14, textAlign: 'right' },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingVertical: 40, paddingHorizontal: 20, gap: 14 },
  emptyTitle: { fontFamily: 'Poppins-Bold', fontSize: 19, textAlign: 'center' }, emptyText: { fontFamily: 'Poppins', fontSize: 14, lineHeight: 22, textAlign: 'center' },
  loading: { paddingVertical: 60 }, detailRow: { gap: 5 }, detailPrice: { fontFamily: 'Poppins-Bold', fontSize: 24 },
  description: { fontFamily: 'Poppins', fontSize: 14, lineHeight: 22 }, pendingRow: { gap: 8, borderBottomWidth: 1, paddingBottom: 12 },
});

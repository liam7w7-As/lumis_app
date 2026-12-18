import { useReceptionHost, useReceptionMoney, useReceptionStyles } from './ReceptionHost';
import { useMemo, useState } from 'react';
import { ActivityIndicator, Animated, FlatList, Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { VoiceStatus } from './VoiceControls';
import { catalogFilterSummary, filterCatalogProducts } from '../lib/catalogFilters';
import type { CatalogExport, CatalogFilters } from '../lib/catalogFilters';
import { calculateProductPpp } from '../lib/catalogTypes';
import type { CatalogCategory, CatalogLot, CatalogProduct, CatalogSnapshot, CatalogSupplier } from '../lib/catalogTypes';
import type { ReceptionUser } from '../lib/types';
import { Card, formatQuantity, Heading, Muted, ProductPhotoBox, TechnicalSummary } from './catalogUi';
import type { RenderCatalogPhoto } from './catalogUi';
import { CatalogExportDialog, CatalogFilterSheet } from './CatalogListDialogs';
import { CatalogArtwork, CatalogDesignerDownloads } from './CatalogDesignActions';
import { buildCatalogTechnicalSheet } from '../lib/catalogTechnicalSheet';
import { Button, colors, factorFor, Field, Notice, Page, Title } from './ReceptionScreens';
import { fonts, layout, shape } from './designTokens';
import { Icon, IconButton, usePressMotion } from './LumisPresentation';
import { SupplierLotEditor } from './SupplierLotEditor';

export { LotFormScreen, ProductFormScreen } from './CatalogForms';
export type { RenderCatalogPhoto } from './catalogUi';

function ProductCard({ item, category, admin, choosing, checked, scale, renderPhoto, onPress }: {
  item: CatalogProduct; category: string; admin: boolean; choosing: boolean; checked: boolean; scale: number;
  renderPhoto: RenderCatalogPhoto; onPress(): void;
}) {
  const formatAmount = useReceptionMoney();
  const { colors } = useReceptionHost();
  const styles = useReceptionStyles(baseStyles);
  const motion = usePressMotion();
  return <Pressable accessibilityRole={choosing ? 'checkbox' : 'button'} accessibilityState={choosing ? { checked } : undefined}
    accessibilityLabel={[item.name, category, admin && item.salePrice != null ? formatAmount(item.salePrice) : '', item.artDone ? 'Arte hecho' : 'Arte pendiente'].filter(Boolean).join('. ')}
    onPress={onPress} onPressIn={motion.onPressIn} onPressOut={motion.onPressOut} style={styles.productWrap}>
    <Animated.View style={[styles.productCard, checked && styles.productSelected, { transform: [{ scale: motion.scale }] }]}>
      <ProductPhotoBox variant="thumbnail">{renderPhoto(item, 'thumbnail')}</ProductPhotoBox>
      <View style={styles.productText}>
        <Text numberOfLines={2} style={[styles.productName, { fontSize: 16 * scale }]}>{item.name}</Text>
        <Text numberOfLines={1} style={[styles.productCategory, { fontSize: 12 * scale }]}>{category}</Text>
        {admin && item.salePrice != null && <Text style={[styles.salePrice, { fontSize: 14 * scale }]}>{formatAmount(item.salePrice)}</Text>}
        <View style={[styles.artStatus, item.artDone && styles.artDone]}>
          <Icon name={item.artDone ? 'checkmark-circle-outline' : 'time-outline'} size={12} color={item.artDone ? colors.success : colors.warning} />
          <Text style={[styles.artLabel, item.artDone && styles.artDoneLabel, { fontSize: 11 * scale }]}>{item.artDone ? 'Arte hecho' : 'Arte pendiente'}</Text>
        </View>
      </View>
      {choosing ? <View importantForAccessibility="no" style={[styles.checkbox, checked && styles.checkboxOn]}>
        {checked && <Icon name="checkmark" size={18} color={colors.onAccent} />}
      </View> : <Icon name="chevron-forward" size={18} color={colors.placeholder} />}
    </Animated.View>
  </Pressable>;
}

export function CatalogListScreen({ user, catalog, loading, syncing, online, pending, error, exportFeedback, renderPhoto, onBack, onOpen, onCreate, onRefresh, onExport }: {
  user: ReceptionUser;
  catalog: CatalogSnapshot;
  loading: boolean;
  syncing: boolean;
  online: boolean;
  pending: number;
  error?: string | null;
  exportFeedback?: string | null;
  renderPhoto: RenderCatalogPhoto;
  onBack: () => void;
  onOpen: (productId: string) => void;
  onCreate?: () => void;
  onRefresh: () => void;
  onExport?: CatalogExport;
}) {
  const host = useReceptionHost();
  const { colors } = useReceptionHost();
  const styles = useReceptionStyles(baseStyles);
  const scale = factorFor(user.textSize);
  const admin = user.role === 'admin' && host.allows('viewCosts');
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState<CatalogFilters>({});
  const [panel, setPanel] = useState<'filters' | 'export' | null>(null);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const categories = useMemo(() => new Map(catalog.categories.map(category => [category.id, category.name])), [catalog.categories]);
  const products = useMemo(() => filterCatalogProducts(catalog, query, filters, admin), [catalog, query, filters, admin]);
  const appliedFilters = catalogFilterSummary(filters, catalog, admin);
  const filterSummary = (includePriceRange: boolean) => [query.trim() && `Búsqueda «${query.trim()}»`,
    ...catalogFilterSummary(filters, catalog, admin, includePriceRange)].filter(Boolean).join(' · ') || 'Sin filtros';
  const selectedProducts = useMemo(() => (
    catalog.products.filter(product => selected.has(product.id)).sort((left, right) => left.name.localeCompare(right.name, 'es'))
  ), [catalog.products, selected]);
  const allVisibleSelected = products.length > 0 && products.every(product => selected.has(product.id));
  const hiddenSelected = selectedProducts.length - products.filter(product => selected.has(product.id)).length;

  function toggleSelection() {
    Keyboard.dismiss();
    setSelecting(!selecting);
    if (selecting) setSelected(new Set());
  }

  function toggleProduct(id: string) {
    setSelected(current => {
      const result = new Set(current);
      if (result.has(id)) result.delete(id);
      else result.add(id);
      return result;
    });
  }

  function toggleVisible() {
    setSelected(current => {
      const result = new Set(current);
      for (const product of products) {
        if (allVisibleSelected) result.delete(product.id);
        else result.add(product.id);
      }
      return result;
    });
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <FlatList
        data={products}
        extraData={selected}
        keyExtractor={product => product.id}
        contentContainerStyle={styles.list}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
        showsVerticalScrollIndicator={false}
        onRefresh={online ? onRefresh : undefined}
        refreshing={syncing}
        ListHeaderComponent={(
          <View style={styles.listSection}>
            <Title title="Productos" scale={scale} onBack={onBack} />
            {admin && host.allows('writeCatalog') && onCreate && <Button label="Registrar producto" icon="add" onPress={onCreate} scale={scale} disabled={loading} />}
            <Field label="Buscar productos" icon="search-outline" placeholder="Nombre o categoría" value={query} onChangeText={setQuery} maxLength={120} scale={scale}
              trailing={query ? <IconButton icon="close" label="Limpiar búsqueda" onPress={() => setQuery('')} /> : undefined} />
            <View style={styles.listActions}>
              <View style={[styles.listAction, scale > 1.12 && styles.listActionWide]}><Button label={appliedFilters.length ? `Filtros (${appliedFilters.length})` : 'Filtros'}
                icon="options-outline" onPress={() => { Keyboard.dismiss(); setPanel('filters'); }} tone="secondary" scale={scale} /></View>
              {admin && onExport && <View style={[styles.listAction, scale > 1.12 && styles.listActionWide]}><Button label={selecting ? 'Terminar selección' : 'Seleccionar'}
                icon={selecting ? 'checkmark' : 'checkbox-outline'} onPress={toggleSelection} disabled={!catalog.products.length} tone="secondary" scale={scale} /></View>}
            </View>
            {admin && selecting && <View style={styles.selectionSummary}>
              <Muted live scale={scale}>{selectedProducts.length} {selectedProducts.length === 1 ? 'producto seleccionado' : 'productos seleccionados'}
                {hiddenSelected > 0 ? ` · ${hiddenSelected} fuera de los filtros actuales` : ''}</Muted>
              <Button label={allVisibleSelected ? 'Deseleccionar resultados' : 'Seleccionar todos los resultados'}
                onPress={toggleVisible} disabled={!products.length} tone="secondary" scale={scale} />
            </View>}
            {!online && <Notice tone="warning" scale={scale} message={pending > 0
              ? 'Sin conexión. Los cambios guardados se enviarán al recuperar internet.'
              : 'Sin conexión. Estás viendo el catálogo de este dispositivo.'} />}
            {online && pending > 0 && <Muted scale={scale} live>{pending === 1 ? '1 cambio pendiente' : `${pending} cambios pendientes`}</Muted>}
            {error && <Notice message={error} scale={scale} />}
            {online && error && <Button label="Reintentar sincronización" onPress={onRefresh} busy={syncing} tone="secondary" scale={scale} />}
            {!loading && <Text style={[styles.resultCount, { fontSize: 13 * scale }]}>{products.length} {products.length === 1 ? 'producto' : 'productos'}</Text>}
          </View>
        )}
        ListEmptyComponent={(
          <View style={styles.listSection}>
            <Card>
              {loading ? <ActivityIndicator accessible accessibilityLabel="Cargando productos" color={colors.accent} /> : (
                <View style={styles.emptyState}>
                  <View style={styles.emptyIcon}><Icon name={query.trim() || appliedFilters.length ? 'search-outline' : 'cube-outline'} size={32} /></View>
                  <Heading scale={scale}>{query.trim() || appliedFilters.length ? 'Sin coincidencias' : 'Tu catálogo empieza aquí'}</Heading>
                  <Text style={[styles.emptyText, { fontSize: 14 * scale }]}>{query.trim() || appliedFilters.length > 0
                    ? 'Prueba con otro nombre o ajusta los filtros.' : admin ? 'Registra tu primer producto para organizar sus fichas y lotes.' : 'Aquí encontrarás las fichas que registre tu empresa.'}</Text>
                </View>
              )}
            </Card>
          </View>
        )}
        renderItem={({ item }) => {
          const choosing = admin && selecting;
          const checked = choosing && selected.has(item.id);
          return <ProductCard item={item} category={categories.get(item.categoryId) ?? 'Sin categoría'} admin={admin}
            choosing={choosing} checked={checked} scale={scale} renderPhoto={renderPhoto}
            onPress={() => choosing ? toggleProduct(item.id) : onOpen(item.id)} />;
        }}
      />
      <VoiceStatus />
      {admin && onExport && <View style={styles.exportBar}>
        <View style={styles.exportButton}>
          <Button label="Exportar PDF" icon="document-text-outline" disabled={!products.length && !selectedProducts.length} scale={scale}
            onPress={() => { Keyboard.dismiss(); setPanel('export'); }} />
          {!!exportFeedback && <Notice message={exportFeedback} scale={scale} tone="success" />}
        </View>
      </View>}
      {panel === 'filters' && <CatalogFilterSheet catalog={catalog} filters={filters} admin={admin} scale={scale}
        onApply={filters => { setFilters(filters); setPanel(null); }} onClose={() => setPanel(null)} />}
      {panel === 'export' && admin && onExport && <CatalogExportDialog visibleProducts={products} selectedProducts={selectedProducts}
        summary={filterSummary} onExport={onExport} onClose={() => setPanel(null)} scale={scale} />}
    </SafeAreaView>
  );
}
export function CatalogDetailScreen({ user, product, category, lots, suppliers, renderPhoto, statusNotice, onBack, onEdit, onAddLot, onSetArt, loadPhoto, onSupplierChange }: {
  user: ReceptionUser;
  product: CatalogProduct;
  category?: CatalogCategory;
  lots: readonly CatalogLot[];
  suppliers: readonly CatalogSupplier[];
  renderPhoto: RenderCatalogPhoto;
  statusNotice?: string;
  onBack: () => void;
  onEdit?: () => void;
  onAddLot?: () => void;
  onSetArt?: (done: boolean) => Promise<void>;
  onSupplierChange?: (operation: import('../lib/catalogTypes').CatalogOperation) => Promise<void>;
  loadPhoto?: (productId: string, version: string) => Promise<string | null>;
}) {
  const formatAmount = useReceptionMoney();
  const host = useReceptionHost();
  const styles = useReceptionStyles(baseStyles);
  const scale = factorFor(user.textSize);
  const admin = user.role === 'admin' && host.allows('viewCosts');
  const [selectedPhoto, setSelectedPhoto] = useState(0);
  const photoCount = product.photoCount ?? 1;
  const receivedLots = admin ? lots.filter(lot => lot.productId === product.id).sort((left, right) => right.receivedOn.localeCompare(left.receivedOn)) : [];
  const ppp = admin ? calculateProductPpp(product, receivedLots) : null;
  const quantities = receivedLots.reduce((total, lot) => total + lot.quantity, 0);
  const supplierNames = new Map(suppliers.map(supplier => [supplier.id, supplier.name]));

  return (
    <Page>
      <Title title={product.name} description={category?.name} scale={scale} onBack={onBack}
        readText={buildCatalogTechnicalSheet(product, category?.name)} />
      {statusNotice && <Notice tone="warning" message={statusNotice} scale={scale} />}
      <ProductPhotoBox variant="detail">{renderPhoto(product, 'detail', Math.max(0, Math.min(selectedPhoto, photoCount - 1)))}</ProductPhotoBox>
      {photoCount > 1 && <View style={styles.photoStrip}>
        {Array.from({ length: photoCount }, (_, index) => <Pressable key={index} accessibilityRole="button"
          accessibilityLabel={index ? `Ver foto ${index + 1}` : 'Ver portada'}
          accessibilityState={{ selected: index === selectedPhoto }}
          onPress={() => setSelectedPhoto(index)}
          style={[styles.photoChoice, { borderColor: index === selectedPhoto ? host.colors.accent : host.colors.border }]}>
          {renderPhoto(product, 'thumbnail', index)}
        </Pressable>)}
      </View>}
      {admin && (
        <>
          <View style={styles.pppCard}>
            <Text accessibilityRole="header" style={[styles.pppLabel, { fontSize: 16 * scale }]}>Costo promedio de compra (PPP)</Text>
            <Text style={[styles.pppValue, { fontSize: 30 * scale }]}>{ppp === null ? receivedLots.length ? 'Sin PPP comparable' : 'Sin lotes recibidos' : formatAmount(ppp)}</Text>
            {ppp === null && receivedLots.length > 0 && <Text style={[styles.pppLabel, { fontSize: 15 * scale }]}>Los lotes recibidos usan unidades diferentes de la unidad actual del producto.</Text>}
            {ppp !== null && <Text style={[styles.pppLabel, { fontSize: 15 * scale }]}>{formatQuantity(quantities)} {product.unit ?? 'Unidad'} recibidos · costo por {product.unit ?? 'Unidad'}</Text>}
          </View>
          {product.salePrice != null && <Card>
            <Muted scale={scale}>Precio de venta por {product.unit ?? 'Unidad'}</Muted>
            <Heading scale={scale}>{formatAmount(product.salePrice)}</Heading>
          </Card>}
          {onEdit && host.allows('writeCatalog') && <Button label="Editar producto" onPress={onEdit} tone="secondary" scale={scale} />}
        </>
      )}
      <TechnicalSummary product={product} scale={scale} />
      <CatalogArtwork artDone={product.artDone} admin={admin} scale={scale} onChange={host.allows('markArt') ? onSetArt : undefined} />
      {!admin && <CatalogDesignerDownloads product={product} category={category?.name} scale={scale} loadPhoto={loadPhoto} />}
      {admin && (
        <Card>
          <Heading scale={scale}>Lotes recibidos</Heading>
          {onAddLot && host.allows('writeCatalog') && <Button label="Registrar lote" onPress={onAddLot} scale={scale} />}
          {!receivedLots.length && <Muted scale={scale}>Todavía no se registraron lotes de este producto.</Muted>}
          {receivedLots.map(lot => (
            <View key={lot.id} style={styles.lot}>
              <Heading scale={scale}>{lot.receivedOn.split('-').reverse().join('/')}</Heading>
              <Muted scale={scale}>{supplierNames.get(lot.supplierId) ?? 'Proveedor sin nombre'}</Muted>
              <Text style={[styles.lotAmount, { fontSize: 16 * scale }]}>{formatQuantity(lot.quantity)} {lot.unit ?? product.unit ?? 'Unidad'} × {formatAmount(lot.unitCost)}</Text>
              {onSupplierChange && host.allows('writeCatalog') && <SupplierLotEditor lot={lot} suppliers={suppliers} scale={scale} onSave={onSupplierChange} />}
            </View>
          ))}
        </Card>
      )}
    </Page>
  );
}

const baseStyles = StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.background },
  list: { paddingHorizontal: 20, paddingTop: 16, paddingBottom: 24, gap: 12 },
  listSection: { width: '100%', maxWidth: layout.contentWidth, alignSelf: 'center', gap: 16 },
  listActions: { flexDirection: 'row', flexWrap: 'wrap', gap: 9 },
  listAction: { flexBasis: 125, flexGrow: 1 },
  listActionWide: { flexBasis: '100%' },
  selectionSummary: { gap: 8 },
  productWrap: { width: '100%', maxWidth: layout.contentWidth, alignSelf: 'center' },
  productCard: { padding: 14, gap: 14, flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: shape.card },
  productSelected: { borderColor: colors.accent },
  pressed: { backgroundColor: colors.tint },
  productText: { flex: 1, gap: 5, minWidth: 0 },
  productName: { color: colors.text, fontFamily: fonts.semibold },
  productCategory: { color: colors.muted, fontFamily: fonts.regular },
  salePrice: { color: colors.accent, fontFamily: fonts.semibold },
  artStatus: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 7, paddingVertical: 4, paddingHorizontal: 7, backgroundColor: colors.warningBackground, maxWidth: '100%' },
  artLabel: { color: colors.warning, fontFamily: fonts.medium, flexShrink: 1 },
  artDone: { backgroundColor: colors.successBackground },
  artDoneLabel: { color: colors.success },
  checkbox: { height: 29, width: 29, borderWidth: 2, borderColor: colors.accent, borderRadius: 7, alignItems: 'center', justifyContent: 'center' },
  checkboxOn: { backgroundColor: colors.accent },
  resultCount: { color: colors.muted, fontFamily: fonts.medium, paddingTop: 4 },
  emptyState: { paddingVertical: 18, alignItems: 'center', gap: 13 },
  emptyIcon: { width: 72, height: 72, borderRadius: 25, backgroundColor: colors.tint, alignItems: 'center', justifyContent: 'center', marginBottom: 2 },
  emptyText: { fontFamily: fonts.regular, color: colors.muted, textAlign: 'center' },
  exportBar: { paddingHorizontal: 20, paddingVertical: 14, backgroundColor: colors.surface, borderTopColor: colors.border, borderTopWidth: 1 },
  exportButton: { width: '100%', maxWidth: layout.contentWidth, alignSelf: 'center', gap: 8 },
  pppCard: { backgroundColor: colors.accent, borderRadius: 20, padding: 20, gap: 6 },
  pppLabel: { color: colors.surface, fontFamily: fonts.regular },
  pppValue: { color: colors.surface, fontFamily: fonts.bold },
  lot: { gap: 5, paddingTop: 14, borderTopWidth: 1, borderTopColor: colors.border },
  lotAmount: { color: colors.text, fontFamily: fonts.medium },
  photoStrip: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  photoChoice: { width: 60, height: 60, borderRadius: 12, borderWidth: 2, overflow: 'hidden' },
});

import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, TextInput, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import { router } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuth } from '../context/AuthContext';
import { useBusiness } from '../context/BusinessContext';
import { useTheme } from '../theme/ThemeContext';
import { FormModal } from '../components/FormModal';
import { SegmentedTabs } from '../components/SegmentedTabs';
import { CollectionFooter } from '../components/CollectionFooter';
import { SupplierCatalogScreen } from '../supplierCatalog/ui/SupplierCatalogScreen';
import { usePagedCollection } from '../hooks/usePagedCollection';
import { api, type Product } from '../lib/api';
import { formatMoney } from '../lib/format';

const normalize = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase().trim();

export function MyCatalogScreen() {
  const { token, user } = useAuth();
  return <CatalogWorkspace key={[token, user?.businessId, user?.id, user?.role].join(':')} />;
}

export function CatalogWorkspace() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState<'suppliers' | 'articles'>('suppliers');
  const back = () => router.canGoBack() ? router.back() : router.replace('/dashboard');
  return <View style={[styles.screen, { backgroundColor: colors.background, paddingTop: insets.top + 8, paddingBottom: insets.bottom }]}>
    <View style={styles.header}>
      <Pressable accessibilityRole="button" accessibilityLabel="Volver al inicio" onPress={back} style={styles.iconButton}>
        <Ionicons name="arrow-back" size={25} color={colors.text} />
      </Pressable>
      <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>Mi catálogo</Text>
      <View style={styles.iconButton} />
    </View>
    <View style={styles.tabs}><SegmentedTabs fullWidth options={[{ key: 'suppliers', label: 'Proveedores' }, { key: 'articles', label: 'Mis artículos' }]}
      value={tab} onChange={setTab} /></View>
    {tab === 'suppliers' ? <SupplierCatalogScreen /> : <SalesArticlesScreen embedded />}
  </View>;
}

/** Existing articles used by quotations and sales stay separate from supplier imports. */
export function SalesArticlesScreen({ embedded = false }: { embedded?: boolean } = {}) {
  const { token } = useAuth();
  const { business } = useBusiness();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [query, setQuery] = useState('');
  const [selection, setSelection] = useState<{ token: string | null; product: Product } | null>(null);
  const selected = selection?.token === token ? selection.product : null;
  const setSelected = (product: Product | null) => setSelection(product ? { token, product } : null);
  const fetchPage = useCallback(async (page: number) => {
    if (!token) return { items: [] as Product[] };
    const { products, meta } = await api.products(token, { page });
    return { items: products, meta };
  }, [token]);
  const { items, loading, refreshing, loadingMore, hasMore, error, load, loadMore } = usePagedCollection(fetchPage);
  // A search must also reach products beyond the pages already visible on screen.
  useEffect(() => {
    if (query.trim() && hasMore && !loading && !loadingMore && !error) void loadMore();
  }, [query, hasMore, loading, loadingMore, error, loadMore]);
  const products = useMemo(() => {
    const term = normalize(query);
    return term ? items.filter(product => normalize([product.name, product.marca, product.procedencia, product.codigoInterno, product.unit].filter(Boolean).join(' ')).includes(term)) : items;
  }, [items, query]);
  const money = (price: number) => formatMoney(Number(price), business?.moneda || 'Bs.');
  const back = () => router.canGoBack() ? router.back() : router.replace('/dashboard');

  return <View style={[styles.screen, { backgroundColor: colors.background, paddingTop: embedded ? 0 : insets.top + 8 }]}>
    {!embedded && <View style={styles.header}>
      <Pressable accessibilityRole="button" accessibilityLabel="Volver al inicio" onPress={back} style={styles.iconButton}>
        <Ionicons name="arrow-back" size={25} color={colors.text} />
      </Pressable>
      <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>Mi catálogo</Text>
      <View style={styles.iconButton} />
    </View>}
    <View style={[styles.search, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <Ionicons name="search-outline" size={20} color={colors.muted} />
      <TextInput accessibilityLabel="Buscar artículos de mi catálogo" placeholder="Buscar artículo, marca o código" value={query} onChangeText={setQuery}
        autoCorrect={false} autoCapitalize="none" placeholderTextColor={colors.muted} style={[styles.searchInput, { color: colors.text }]} />
      {!!query && <Pressable accessibilityRole="button" accessibilityLabel="Limpiar búsqueda del catálogo" onPress={() => setQuery('')} style={styles.clear}>
        <Ionicons name="close-circle" size={21} color={colors.muted} />
      </Pressable>}
    </View>
    <Text style={[styles.caption, { color: colors.muted }]}>{business?.nombre || 'Tu empresa'} · {items.length}{hasMore ? '+' : ''} {items.length === 1 ? 'artículo' : 'artículos'}</Text>
    <FlatList data={products} keyExtractor={product => String(product.id)} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
      contentContainerStyle={[styles.list, { paddingBottom: (embedded ? 0 : insets.bottom) + 24 }, !products.length && styles.emptyList]}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { void load(true); }} tintColor={colors.primary} colors={[colors.primary]} />}
      onEndReached={() => { if (hasMore && !loading && !loadingMore && !error) void loadMore(); }} onEndReachedThreshold={0.4}
      ListFooterComponent={<CollectionFooter loading={loadingMore} hasMore={hasMore} error={items.length ? error : null}
        onMore={() => { void loadMore(); }} onRetry={() => { void loadMore(true); }} />}
      ListHeaderComponent={error && !items.length ? <View style={[styles.message, { backgroundColor: colors.surface }]}>
        <Text style={{ color: colors.error }}>{error}</Text>
        <Pressable onPress={() => { void load(); }} accessibilityRole="button" style={styles.retry}><Text style={{ color: colors.primary }}>Reintentar</Text></Pressable>
      </View> : null}
      ListEmptyComponent={<View style={styles.empty}>
        {loading ? <ActivityIndicator accessibilityLabel="Cargando catálogo" color={colors.primary} size="large" /> : <>
          <View style={[styles.emptyIcon, { backgroundColor: colors.primary + '16' }]}><Ionicons name={query ? 'search-outline' : 'albums-outline'} size={34} color={colors.primary} /></View>
          <Text style={[styles.emptyTitle, { color: colors.text }]}>{query ? hasMore ? 'Buscando en tu catálogo…' : 'No encontramos artículos' : 'Tu catálogo empieza aquí'}</Text>
          <Text style={[styles.emptyText, { color: colors.muted }]}>{query ? hasMore ? 'Estamos revisando los demás artículos.' : 'Prueba otro nombre, marca o código.' : 'Los artículos que guardes al preparar tus cotizaciones y ventas estarán disponibles aquí.'}</Text>
          {!query && !error && <Pressable accessibilityRole="button" onPress={() => router.push('/quotes/new')} style={[styles.newButton, { backgroundColor: colors.primary }]}>
            <Text style={[styles.buttonLabel, { color: colors.onPrimary }]}>Crear cotización</Text>
          </Pressable>}
        </>}
      </View>}
      renderItem={({ item }) => <Pressable accessibilityRole="button" accessibilityLabel={`Ver ${item.name}`} onPress={() => setSelected(item)}
        style={[styles.product, { backgroundColor: colors.surface }]}>
        <View style={[styles.productIcon, { backgroundColor: colors.primary + '14' }]}><Ionicons name="cube-outline" size={23} color={colors.primary} /></View>
        <View style={styles.productInfo}><Text numberOfLines={2} style={[styles.productName, { color: colors.text }]}>{item.name || 'Artículo sin nombre'}</Text>
          <Text numberOfLines={1} style={[styles.productMeta, { color: colors.muted }]}>{[item.codigoInterno, item.marca, item.unit || 'Unidad'].filter(Boolean).join(' · ')}</Text></View>
        <View style={styles.priceColumn}><Text style={[styles.price, { color: colors.text }]}>{money(item.price)}</Text><Ionicons name="chevron-forward" size={17} color={colors.muted} /></View>
      </Pressable>} />
    <FormModal visible={!!selected} title={selected?.name || 'Artículo'} icon="cube-outline" onClose={() => setSelected(null)}>
      {selected && <>
        <Text style={[styles.detailPrice, { color: colors.primary }]}>{money(selected.price)}</Text>
        {[
          ['Unidad de medida', selected.unit || 'Unidad'], ['Marca', selected.marca], ['Procedencia', selected.procedencia],
          ['Código', selected.codigoInterno], ['Descripción', selected.description],
        ].filter(([, value]) => value).map(([label, value]) => <View key={label} style={styles.detailRow}>
          <Text style={[styles.detailLabel, { color: colors.muted }]}>{label}</Text><Text style={[styles.detailValue, { color: colors.text }]}>{value}</Text>
        </View>)}
      </>}
    </FormModal>
  </View>;
}

const styles = StyleSheet.create({
  screen: { flex: 1 }, header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 16, marginBottom: 18 },
  tabs: { marginHorizontal: 20, marginBottom: 16 },
  iconButton: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  title: { flex: 1, fontFamily: 'Poppins-Bold', fontSize: 20, textAlign: 'center' },
  search: { marginHorizontal: 20, borderRadius: 16, borderWidth: 1, minHeight: 52, paddingLeft: 14, flexDirection: 'row', alignItems: 'center', gap: 10 },
  searchInput: { flex: 1, fontFamily: 'Poppins', fontSize: 14, paddingVertical: 12 }, clear: { minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' },
  caption: { marginHorizontal: 24, marginTop: 14, marginBottom: 16, fontFamily: 'Poppins', fontSize: 12 },
  list: { paddingHorizontal: 20, gap: 10 }, emptyList: { flexGrow: 1 }, product: { padding: 16, borderRadius: 20, flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 90 },
  productIcon: { width: 44, height: 44, borderRadius: 14, alignItems: 'center', justifyContent: 'center' }, productInfo: { flex: 1, gap: 5 },
  productName: { fontFamily: 'Poppins-SemiBold', fontSize: 14 }, productMeta: { fontFamily: 'Poppins', fontSize: 11 },
  priceColumn: { gap: 8, alignItems: 'flex-end', maxWidth: '36%' }, price: { fontFamily: 'Poppins-Bold', fontSize: 14 },
  message: { borderRadius: 16, padding: 16 }, retry: { minHeight: 44, justifyContent: 'center' },
  empty: { flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24, gap: 14 }, emptyIcon: { padding: 20, borderRadius: 24 },
  emptyTitle: { textAlign: 'center', fontFamily: 'Poppins-Bold', fontSize: 19 }, emptyText: { textAlign: 'center', fontFamily: 'Poppins', fontSize: 14, lineHeight: 22 },
  newButton: { marginTop: 8, paddingHorizontal: 22, paddingVertical: 15, borderRadius: 18, minHeight: 48 }, buttonLabel: { fontFamily: 'Poppins-SemiBold', fontSize: 14 },
  detailPrice: { fontFamily: 'Poppins-Bold', fontSize: 25 }, detailRow: { gap: 5 }, detailLabel: { fontFamily: 'Poppins', fontSize: 12 }, detailValue: { fontFamily: 'Poppins', fontSize: 15 },
});

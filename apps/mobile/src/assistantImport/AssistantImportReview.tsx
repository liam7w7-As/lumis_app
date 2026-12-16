import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import Ionicons from '@expo/vector-icons/Ionicons';
import type { AssistantImportReview as Review } from '../../../api/src/contracts/assistantImport';
import { assistantInventoryLabels } from '../../../api/src/contracts/assistantInventory';
import { requestOnline } from '../lib/api';
import { useTheme } from '../theme/ThemeContext';
import { PrimaryButton } from '../components/PrimaryButton';
import { importNextStep, type ImportActivity, type ImportNotice, type ImportReadingProgress } from './status';

function ImportPhoto({ id, rowId, token }: { id: string; rowId: string; token: string }) {
  const [loaded, setLoaded] = useState<{key:string;base64:string}>();
  const key=id+':'+rowId+':'+token,image=loaded?.key===key?loaded.base64:undefined;
  useEffect(() => {
    const controller = new AbortController();
    void requestOnline<{ base64: string }>(`/api/assistant/imports/${id}/photos/${rowId}`, { token, signal: controller.signal })
      .then(({ data }) => { if (!controller.signal.aborted) setLoaded({key,base64:data.base64}); }).catch(() => {});
    return () => controller.abort();
  }, [id, rowId, token,key]);
  return image ? <Image source={{ uri: 'data:image/jpeg;base64,' + image }} style={styles.photo} resizeMode="contain" accessibilityLabel="Foto extraída del archivo" /> : null;
}

export function AssistantImportReview({ review, token, busy, reading, progress, onPage, onConfirm, onRead, onPause, onPrompt, onExport,
  activity, notice, progressInfo, saveUncertain = false, onShowProgress, onRefresh, onNewFile }: {
  review: Review; token: string; busy: boolean; reading: boolean; progress: string;
  onPage(page: number): void; onConfirm(): void; onRead(): void; onPause(): void; onPrompt(text: string): void; onExport?(): void;
  activity?: ImportActivity | null; notice?: ImportNotice | null; progressInfo?: ImportReadingProgress | null;
  saveUncertain?: boolean; onShowProgress?(): void; onRefresh?(): void; onNewFile?(): void;
}) {
  const { colors } = useTheme();
  const [expandedPage,setExpandedPage] = useState<string|null>(null);
  const pageKey=review.id+':'+review.page,expanded=expandedPage===pageKey;
  const destination = review.settings.destination;
  const processing = reading || activity?.stage === 'preparing' || activity?.stage === 'checking';
  const total = !review.complete && progressInfo ? Math.max(review.total, progressInfo.total) : review.total;
  const nextStep = importNextStep(review);
  const amount = (value: number | null, currency=review.settings.currency) => value === null ? 'Sin dato' : currency + ' ' + value.toLocaleString('es-BO', { maximumFractionDigits: 2 });
  const rows = expanded ? review.rows : review.rows.slice(0,3);
  const fieldLabels:Record<string,string> = {name:'nombre',sku:'código',description:'descripción',unit:'unidad',brand:'marca',origin:'procedencia',cost:'costo',salePrice:'precio de venta',photo:'foto'};
  return <View style={[styles.card, { backgroundColor: colors.surface, borderColor: colors.border }]}>
    <View style={styles.heading}><Ionicons name={review.mode === 'catalog' ? 'albums-outline' : 'bag-handle-outline'} size={22} color={colors.primary} />
      <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>{review.mode === 'catalog' ? 'Mi catálogo' : 'Compras'}{total || review.complete ? ' · ' + total + ' productos' : ''}</Text>
    </View>
    <Text style={[styles.text, { color: colors.muted }]} numberOfLines={2}>{review.sourceName}</Text>
    {destination && <Text style={[styles.text, { color: colors.text }]}>{assistantInventoryLabels[destination]}</Text>}
    {processing && <View accessibilityLiveRegion="polite" style={[styles.status, { backgroundColor: colors.primary + '0d' }]}>
      <View style={styles.heading}><ActivityIndicator color={colors.primary} /><Text style={[styles.name, { color: colors.text }]}>Estamos trabajando en tu archivo</Text></View>
      <Text style={[styles.text, { color: colors.muted }]}>{activity?.message || progress || 'Preparando la siguiente parte…'}</Text>
      <Text style={[styles.text, { color: colors.muted }]}>Te avisaremos cuando termine para que revises los resultados.</Text>
      {onShowProgress && <Pressable accessibilityRole="button" onPress={onShowProgress} style={styles.expand}>
        <Text style={[styles.name, { color: colors.primary }]}>Ver progreso</Text><Ionicons name="expand-outline" color={colors.primary} size={18} />
      </Pressable>}
    </View>}
    {!processing && !review.saved && notice && <View style={[styles.status, { backgroundColor: colors.primary + '0c' }]}>
      <Text accessibilityRole="header" style={[styles.name, { color: colors.text }]}>{notice.title}</Text>
      <Text style={[styles.text, { color: colors.muted }]}>{notice.message}</Text>
      {notice.action === 'refresh' && onRefresh && <PrimaryButton title="Actualizar revisión" disabled={busy} onPress={onRefresh} />}
    </View>}
    {!processing && !review.complete && !notice && <View style={[styles.status, { backgroundColor: colors.primary + '0c' }]}>
      <Text style={[styles.name, { color: colors.text }]}>Lectura pendiente de continuar</Text>
      <Text style={[styles.text, { color: colors.muted }]}>El archivo aún tiene partes por revisar. El avance confirmado se conserva.</Text>
    </View>}
    {!processing && review.complete && !review.total && !review.saved && <View style={styles.status}>
      <Ionicons name="document-text-outline" size={28} color={colors.muted} />
      <Text style={[styles.name, { color: colors.text }]}>Lectura terminada sin productos</Text>
      <Text style={[styles.text, { color: colors.muted }]}>No identificamos productos en este archivo. Puedes elegir otra copia más legible.</Text>
      {onNewFile && <PrimaryButton title="Elegir otro archivo" disabled={busy} onPress={onNewFile} />}
    </View>}
    {!processing && review.complete && !!review.total && !destination && <Text style={[styles.name, { color: colors.text }]}>¿Dónde quieres registrar estos productos?</Text>}
    {!processing && review.complete && !!review.total && !destination && <View style={styles.choices}>{(['supplier_catalog', 'articles', 'reception'] as const).map(source => <Pressable key={source}
      accessibilityRole="button" disabled={busy || reading} style={[styles.choice, { backgroundColor: colors.primary + '15' }]}
      onPress={() => onPrompt('Quiero registrar esta compra en ' + assistantInventoryLabels[source] + '.')}>
      <Text style={[styles.text, { color: colors.primary }]}>{assistantInventoryLabels[source]}</Text>
    </Pressable>)}</View>}
    {!!review.settings.supplierName && <Text style={[styles.text, { color: colors.muted }]}>Proveedor: {review.settings.supplierName}</Text>}
    {destination==='reception'&&<Text style={[styles.text,{color:colors.muted}]}>Recepción: {review.settings.receivedOn} · {review.settings.categoryName||'Sin categoría'}</Text>}
    {!!review.settings.pricing && <Text style={[styles.text, { color: colors.muted }]}>
      {review.settings.pricing.mode === 'markup' ? 'Recargo sobre costo' : 'Margen sobre venta'}: {review.settings.pricing.percent} %</Text>}
    {!!review.total && <Text style={[styles.text, { color: colors.muted }]}>{review.photos} fotos{!review.saved && review.complete && review.duplicateCount ? ' · '+review.duplicateCount+' coincidencias para revisar' : ''}{destination === 'reception'&&!review.saved ? ' · Se crearán los lotes recibidos' : ''}</Text>}
    {review.partial && <Text style={[styles.text, { color: colors.muted }]}>Lectura parcial: se guardará únicamente lo leído.</Text>}
    {!review.saved && !review.complete && (reading || !processing) && <PrimaryButton title={reading ? 'Pausar lectura' : 'Continuar lectura'} disabled={busy} onPress={reading ? onPause : onRead} />}
    {rows.map(row => <View key={row.id} style={[styles.product, { borderColor: colors.border, opacity: row.excluded ? .45 : 1 }]}>
      <View style={styles.heading}>{row.hasPhoto && <ImportPhoto id={review.id} rowId={row.id} token={token} />}
        <View style={styles.details}><Text style={[styles.name, { color: colors.text }]}>{row.position}. {row.name || 'Sin nombre'}</Text>
          {!!row.sku && <Text style={[styles.text, { color: colors.muted }]}>{row.sku}</Text>}
          {!!(row.brand||row.origin)&&<Text style={[styles.text,{color:colors.muted}]}>{[row.brand,row.origin].filter(Boolean).join(' · ')}</Text>}
          <Text style={[styles.text, { color: colors.muted }]}>{row.quantity ?? '—'} {row.unit || 'Unidad'} · Costo: {amount(row.cost)}</Text>
          <Text style={[styles.text, { color: colors.text }]}>Venta: {amount(row.salePrice)}</Text>
        </View>
      </View>
      {!review.saved&&!!row.candidates.length && <View style={styles.duplicate}>
        <Text style={[styles.name, { color: colors.text }]}>Ya existe en {destination ? assistantInventoryLabels[destination] : 'el listado'}</Text>
        {row.candidates.map(candidate => <Text key={candidate.id} style={[styles.text, { color: colors.muted }]}>
          {candidate.name} · {amount(candidate.salePrice,candidate.currency)}{candidate.code ? ' · ' + candidate.code : ''} · #{candidate.id.slice(0,8)}</Text>)}
        <Text style={[styles.text, { color: colors.muted }]}>Decisión: {row.decision === 'ask' ? 'Pendiente' : row.decision === 'keep' ? 'Conservar datos existentes' : row.decision === 'update' ? 'Actualizar: ' + row.replaceFields.map(field=>fieldLabels[field]).join(', ') : 'Crear variante'}</Text>
      </View>}
      {!review.saved && review.complete && !!row.issues.length && <Text style={[styles.text, { color: colors.muted }]}>Por revisar: {row.issues.join(' ')}</Text>}
    </View>)}
    {review.rows.length>3&&<Pressable accessibilityRole="button" accessibilityState={{expanded}} style={styles.expand} onPress={()=>setExpandedPage(value=>value===pageKey?null:pageKey)}>
      <Text style={[styles.name,{color:colors.primary}]}>{expanded?'Mostrar menos':'Ver productos de esta página ('+review.rows.length+')'}</Text>
      <Ionicons name={expanded?'chevron-up-outline':'chevron-down-outline'} size={18} color={colors.primary}/>
    </Pressable>}
    {review.total > review.pageSize && <View style={styles.pages}>
      <Pressable accessibilityRole="button" disabled={busy || reading || review.page <= 1} style={styles.page}
        onPress={() => {setExpandedPage(null);onPage(review.page - 1);}}><Text style={{ color: colors.primary }}>Anterior</Text></Pressable>
      <Text style={{ color: colors.muted }}>{review.page} / {Math.ceil(review.total / review.pageSize)}</Text>
      <Pressable accessibilityRole="button" disabled={busy || reading || review.page * review.pageSize >= review.total} style={styles.page}
        onPress={() => {setExpandedPage(null);onPage(review.page + 1);}}><Text style={{ color: colors.primary }}>Siguiente</Text></Pressable>
    </View>}
    {!processing && !review.saved && review.complete && !!review.total && <>
      {nextStep && <Text style={[styles.text, { color: colors.muted }]}>{nextStep}</Text>}
      {!review.included && <Text style={[styles.text, { color: colors.muted }]}>Los productos están excluidos de esta importación. Indica en el chat cuáles quieres conservar.</Text>}
      {!!review.included && <PrimaryButton title={saveUncertain ? 'Verificar guardado' : 'Confirmar guardado'} disabled={busy || (!review.ready && !saveUncertain)} onPress={onConfirm} />}
    </>}
    {review.saved && <>
      <Text accessibilityLiveRegion="polite" style={[styles.name, { color: colors.text }]}>
        Guardado: {review.saved.created} nuevos · {review.saved.updated} actualizados · {review.saved.kept} conservados{review.saved.lots ? ' · ' + review.saved.lots + ' lotes' : ''}</Text>
      {onExport && review.saved.catalogId && <PrimaryButton title="Exportar catálogo PDF" disabled={busy} onPress={onExport} />}
    </>}
  </View>;
}
const styles = StyleSheet.create({
  card: { borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, padding: 14, gap: 10 },
  heading: { flexDirection: 'row', alignItems: 'center', gap: 10 }, details: { flex: 1, gap: 3 },
  title: { flex: 1, fontFamily: 'Poppins-SemiBold', fontSize: 15 }, name: { fontFamily: 'Poppins-SemiBold', fontSize: 13 },
  text: { fontFamily: 'Poppins', fontSize: 12, lineHeight: 18 }, photo: { width: 58, height: 58, borderRadius: 10 },
  product: { paddingVertical: 12, borderTopWidth: StyleSheet.hairlineWidth, gap: 6 }, duplicate: { gap: 3 },
  status: { padding: 14, borderRadius: 15, gap: 8 },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 }, choice: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 12 },
  pages: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }, page: { minHeight: 44, minWidth: 65, justifyContent: 'center' },
  expand:{minHeight:44,flexDirection:'row',alignItems:'center',justifyContent:'space-between',gap:8},
});

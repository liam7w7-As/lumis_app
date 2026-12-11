import { useReceptionHost, useReceptionStyles } from './ReceptionHost';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from 'expo-router';
import { BackHandler, Image, Keyboard, Pressable, StyleSheet, Text, View } from 'react-native';
import { createCatalogId } from '../lib/catalogId';
import { CATALOG_LIMITS } from '../lib/catalogTypes';
import type { CatalogAddLotOperation, CatalogCategory, CatalogLot, CatalogProduct, CatalogSaveProductOperation, CatalogSupplier } from '../lib/catalogTypes';
import type { ReceptionUser } from '../lib/types';
import { Card, CatalogDialog, CatalogField, FormFrame, Heading, Muted, ProductPhotoBox } from './catalogUi';
import type { RenderCatalogPhoto } from './catalogUi';
import { Button, colors, describeError, factorFor, Notice, Page, Title } from './ReceptionScreens';
import { CategoryField, SupplierField, TechnicalEditor } from './catalogFormFields';
import type { Choice, SizeDraft } from './catalogFormFields';
import { sheetFormValues, type ReceptionSheet } from '../lib/catalogSheet';
import { ProductScanEntry, type SheetReaderProps } from './ProductScanEntry';
import { useReceptionVoice } from '../context/ReceptionVoiceProvider';
import { fonts } from './designTokens';
import { DEFAULT_CATALOG_UNIT, parseMeasurements, productMeasurements, validCatalogUnit } from '../lib/catalogUnits';
import { CatalogUnitField } from './CatalogUnitField';
import { CatalogDateField } from './CatalogDateField';
import { catalogDayFromDisplay, catalogDayToDisplay } from '../lib/catalogDate';

type Errors = Partial<Record<'name' | 'category' | 'unit' | 'sizes' | 'supplier' | 'quantity' | 'unitCost' | 'receivedOn' | 'salePrice' | 'photo', string>>;
type LotDraft = { supplier: Choice<CatalogSupplier> | null; quantity: string; unitCost: string; receivedOn: string };
type PhotoSource = 'camera' | 'library';

function decimal(value: string, max: number, decimals: number) {
  const raw = value.trim();
  if (!/^\d*(?:[.,]\d+)?$/.test(raw) || !raw || (raw.split(/[.,]/)[1]?.length ?? 0) > decimals) return null;
  const parsed = Number(raw.replace(',', '.'));
  return Number.isFinite(parsed) && parsed <= max ? parsed : null;
}

function today() {
  const date = new Date();
  return [date.getDate(), date.getMonth() + 1, date.getFullYear()].map(part => String(part).padStart(2, '0')).join('/');
}

function toIsoDay(input: string) {
  const parts = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(input.trim());
  if (!parts || Number(parts[3]) < 1000) return null;
  const [, day, month, year] = parts;
  const iso = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  const date = new Date(`${iso}T00:00:00Z`);
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === iso ? iso : null;
}

function createLotDraft(): LotDraft {
  return { supplier: null, quantity: '', unitCost: '', receivedOn: today() };
}

function validateLot(draft: LotDraft, errors: Errors): Omit<CatalogLot, 'id' | 'productId'> | null {
  const supplierId = draft.supplier?.value.id;
  const quantity = decimal(draft.quantity, CATALOG_LIMITS.quantity, 3);
  const unitCost = decimal(draft.unitCost, CATALOG_LIMITS.money, 2);
  const receivedOn = toIsoDay(draft.receivedOn);
  if (!supplierId) errors.supplier = 'Selecciona o agrega un proveedor.';
  if (quantity === null || quantity <= 0) errors.quantity = 'Ingresa una cantidad mayor que cero con hasta tres decimales.';
  if (unitCost === null) errors.unitCost = 'Ingresa un costo válido con hasta dos decimales.';
  if (!receivedOn) errors.receivedOn = 'Selecciona una fecha válida.';
  if (!supplierId || quantity === null || quantity <= 0 || unitCost === null || !receivedOn) return null;
  return { supplierId, quantity, unitCost, receivedOn };
}

function parseSizes(draft: SizeDraft[]) {
  return parseMeasurements(draft);
}

function useExitForm(onBack: () => void, hasChanges: boolean, busy: boolean, scale: number) {
  const [confirm, setConfirm] = useState(false);
  const exit = useCallback(() => {
    if (busy) return;
    Keyboard.dismiss();
    if (hasChanges) setConfirm(true);
    else onBack();
  }, [busy, hasChanges, onBack]);

  useFocusEffect(useCallback(() => {
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => { exit(); return true; });
    return () => subscription.remove();
  }, [exit]));

  const dialog = confirm ? (
    <CatalogDialog title="¿Salir del formulario?" scale={scale} onClose={() => setConfirm(false)}>
      <Muted scale={scale}>Se perderán los cambios de este formulario.</Muted>
      <Button label="Seguir editando" scale={scale} onPress={() => setConfirm(false)} />
      <Button label="Salir sin guardar" scale={scale} onPress={onBack} tone="secondary" />
    </CatalogDialog>
  ) : null;
  return { exit, dialog };
}

function LotFields({ draft, suppliers, update, errors, scale, disabled, detected, unit }: {
  draft: LotDraft;
  suppliers: readonly CatalogSupplier[];
  update: (next: LotDraft) => void;
  errors: Errors;
  scale: number;
  disabled: boolean;
  detected?: ReadonlySet<string>;
  unit: string;
}) {
  const { currency } = useReceptionHost();
  const styles = useReceptionStyles(baseStyles);
  return (
    <>
      <SupplierField suppliers={suppliers} value={draft.supplier} onChange={supplier => update({ ...draft, supplier })} error={errors.supplier} scale={scale} disabled={disabled} detected={detected?.has('supplier')} />
      <CatalogDateField label="Fecha de recepción" value={catalogDayFromDisplay(draft.receivedOn) ?? ''} onChange={iso => update({ ...draft, receivedOn: catalogDayToDisplay(iso) })} error={errors.receivedOn} scale={scale} disabled={disabled} />
      <View style={styles.numericFields}>
        <View style={styles.numericCell}>
          <CatalogField label={`Cantidad recibida (${unit})`} value={draft.quantity} onChangeText={quantity => update({ ...draft, quantity })} keyboardType="decimal-pad" maxLength={13} error={errors.quantity} scale={scale} editable={!disabled} detected={detected?.has('quantity')} />
        </View>
        <View style={styles.numericCell}>
          <CatalogField label={`Costo por ${unit} (${currency})`} value={draft.unitCost} onChangeText={unitCost => update({ ...draft, unitCost })} keyboardType="decimal-pad" maxLength={13} error={errors.unitCost} scale={scale} editable={!disabled} detected={detected?.has('unitCost')} />
        </View>
      </View>
    </>
  );
}

const stepNames = ['Datos básicos', 'Características', 'Precios y recepción', 'Foto del producto'];
const stepFields: (keyof Errors)[][] = [
  ['name', 'category', 'unit'], ['sizes'], ['supplier', 'quantity', 'unitCost', 'receivedOn', 'salePrice'], ['photo'],
];

export function ProductFormScreen({ user, product, categories, suppliers, units, onAddUnit, renderPhoto, loadPhoto, onPickPhoto, onPickPhotos, onSave, onSaved, onBack, online, onReadSheet }: SheetReaderProps & {
  user: ReceptionUser;
  product?: CatalogProduct;
  categories: readonly CatalogCategory[];
  suppliers: readonly CatalogSupplier[];
  units: readonly string[];
  onAddUnit(name: string): Promise<void>;
  renderPhoto?: RenderCatalogPhoto;
  onPickPhoto: (source: PhotoSource) => Promise<string | null>;
  onPickPhotos: (source: PhotoSource, limit: number) => Promise<string[]>;
  loadPhoto: (id: string, version: string, index?: number) => Promise<string | null>;
  onSave: (operation: CatalogSaveProductOperation) => Promise<void>;
  onSaved: (id: string) => void;
  onBack: () => void;
}) {
  const host = useReceptionHost();
  const styles = useReceptionStyles(baseStyles);
  const scale = factorFor(user.textSize);
  const voice = useReceptionVoice();
  const [entry, setEntry] = useState(!product);
  const [step, setStep] = useState(0);
  const [name, setName] = useState(product?.name ?? '');
  const [subtitle, setSubtitle] = useState(product?.subtitle ?? '');
  const [description, setDescription] = useState(product?.description ?? '');
  const [unit, setUnit] = useState(product?.unit ?? DEFAULT_CATALOG_UNIT);
  const [category, setCategory] = useState<Choice<CatalogCategory> | null>(() => {
    const value = categories.find(item => item.id === product?.categoryId);
    return value ? { value, created: false } : null;
  });
  const [finishes, setFinishes] = useState(product?.finishes ?? []);
  const [tones, setTones] = useState(product?.tones ?? []);
  const [sizes, setSizes] = useState<SizeDraft[]>(() => product ? productMeasurements(product).map((size, index) => ({
    key: index.toString(), name: size.name, value: String(size.value), unit: size.unit,
  })) : []);
  const [photos, setPhotos] = useState<string[]>([]);
  const [cover, setCover] = useState(0);
  const [galleryChanged, setGalleryChanged] = useState(false);
  const [galleryReady, setGalleryReady] = useState(!product?.photoVersion);
  const [galleryFailed, setGalleryFailed] = useState(false);
  const [galleryRetry, setGalleryRetry] = useState(0);
  const [savedId, setSavedId] = useState<string | null>(null);
  const [salePrice, setSalePrice] = useState(product?.salePrice?.toString() ?? '');
  const [draft, setDraft] = useState(createLotDraft);
  const [errors, setErrors] = useState<Errors>({});
  const [error, setError] = useState<string | null>(null);
  const [changed, setChanged] = useState(false);
  const [saving, setSaving] = useState(false);
  const [picking, setPicking] = useState(false);
  const [detected, setDetected] = useState<Set<string>>(new Set());
  const [unresolved, setUnresolved] = useState<string[]>([]);
  const busy = useRef(false);
  const exit = useExitForm(onBack, changed, saving || picking || !!savedId, scale);
  const existingId = product?.id;
  const existingVersion = product?.photoVersion;
  const existingCount = product?.photoCount ?? 1;
  useEffect(() => {
    if (step !== 3 || !existingId || !existingVersion || galleryReady) return;
    let active = true;
    void Promise.all(Array.from({ length: existingCount }, (_, index) => loadPhoto(existingId, existingVersion, index)))
      .then(images => {
        if (!active) return;
        if (images.every((image): image is string => !!image)) {
          setPhotos(images);
          setGalleryReady(true);
        } else setGalleryFailed(true);
      }, () => { if (active) setGalleryFailed(true); });
    return () => { active = false; };
  }, [step, existingId, existingVersion, existingCount, galleryReady, galleryRetry, loadPhoto, online]);

  function change<T>(setter: (next: T) => void, field?: string) {
    return (next: T) => {
      setter(next); setChanged(true);
      if (field) setDetected(previous => { const next = new Set(previous); next.delete(field); return next; });
    };
  }

  function applySheet(sheet: ReceptionSheet, selectedPhoto: string) {
    const values = sheetFormValues(sheet, categories, suppliers, createCatalogId);
    setName(values.name); setSubtitle(values.subtitle); setDescription(values.description);
    setCategory(values.category); setFinishes(values.finishes); setSizes(values.measurements); setTones(values.tones);
    setUnit(values.unit || DEFAULT_CATALOG_UNIT);
    setSalePrice(values.salePrice); setDraft(previous => ({ ...previous, supplier: values.supplier,
      unitCost: values.unitCost, quantity: values.quantity }));
    setPhotos([selectedPhoto]); setGalleryChanged(true); setChanged(true); setUnresolved(values.unresolved);
    setDetected(new Set(Object.entries(values).filter(([, value]) => value !== '' && value !== null && (!Array.isArray(value) || value.length > 0)).map(([key]) => key)));
    setEntry(false);
  }

  async function pick(source: PhotoSource) {
    if (busy.current) return;
    busy.current = true;
    setPicking(true);
    setError(null);
    try {
      const selected = await onPickPhotos(source, CATALOG_LIMITS.photos - photos.length);
      if (selected.length) {
        setPhotos(previous => [...previous, ...new Set(selected.filter(image => !previous.includes(image)))]);
        setGalleryChanged(true); setChanged(true);
        setErrors(previous => ({ ...previous, photo: undefined }));
      }
    } catch (cause) {
      setError(describeError(cause, 'No se pudo cargar la foto. Inténtalo de nuevo.'));
    } finally {
      busy.current = false;
      setPicking(false);
    }
  }

  async function advance() {
    if (busy.current || savedId || !host.allows('writeCatalog', user.role === 'admin')) return;
    const problems: Errors = {};
    const parsedSizes = parseSizes(sizes);
    const parsedPrice = decimal(salePrice, CATALOG_LIMITS.money, 2);
    const lot = product ? null : validateLot(draft, problems);
    if (!name.trim()) problems.name = 'Escribe el nombre del producto.';
    if (!category) problems.category = 'Selecciona o agrega una categoría.';
    if (!validCatalogUnit(unit)) problems.unit = 'Selecciona una unidad de medida válida.';
    if (!parsedSizes) problems.sizes = 'Revisa el valor y la unidad de cada medida. Usa hasta tres decimales.';
    if (parsedPrice === null) problems.salePrice = 'Ingresa un precio de venta válido con hasta dos decimales.';
    if (!photos.length && !product?.photoVersion) problems.photo = 'Toma una foto o elige una de la galería.';
    const blockedStep = [
      !!(problems.name || problems.category || problems.unit),
      !!problems.sizes,
      !!(problems.supplier || problems.quantity || problems.unitCost || problems.receivedOn || problems.salePrice),
      !!problems.photo,
    ].findIndex((blocked, index) => blocked && index <= step);
    const visited = stepFields.slice(0, step + 1).flat();
    setErrors(Object.fromEntries(Object.entries(problems).filter(([field]) => visited.includes(field as keyof Errors))));
    setError(null);
    if (blockedStep !== -1) {
      if (blockedStep !== step) setStep(blockedStep);
      return;
    }
    Keyboard.dismiss();
    voice?.cancel();
    if (step < 3) {
      setStep(step + 1);
      return;
    }
    if (!category || !parsedSizes || parsedPrice === null) return;

    const id = product?.id ?? createCatalogId();
    busy.current = true;
    setSaving(true);
    try {
      await onSave({
        id: createCatalogId(),
        kind: 'save-product',
        product: { id, name: name.trim(), subtitle: subtitle.trim(), description: description.trim(), categoryId: category.value.id, unit, measurements: parsedSizes, finishes, sizes: [], tones, salePrice: parsedPrice },
        ...(galleryChanged ? { photo: photos[cover], additionalPhotos: photos.filter((_, index) => index !== cover) } : {}),
        firstLot: lot ? { ...lot, productId: id, id: createCatalogId(), unit } : undefined,
        category: category.created ? category.value : undefined,
        supplier: lot && draft.supplier?.created ? draft.supplier.value : undefined,
      });
      setChanged(false);
      if (product) onSaved(id);
      else setSavedId(id);
    } catch (cause) {
      setError(describeError(cause, 'No se pudo guardar el producto en este dispositivo.'));
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  const price = decimal(salePrice, CATALOG_LIMITS.money, 2);
  const cost = decimal(draft.unitCost, CATALOG_LIMITS.money, 2);
  const editingDisabled = saving || picking || !!savedId;
  const galleryDisabled = editingDisabled || !galleryReady;
  if (!host.allows('writeCatalog', user.role === 'admin')) return <Page>
    <Title title="Producto" scale={scale} onBack={onBack} />
    <Notice message="Tienes acceso de consulta. No se guardarán cambios en el producto." scale={scale} tone="warning" />
  </Page>;
  if (entry) return <ProductScanEntry scale={scale} online={online} onPickPhoto={onPickPhoto} onReadSheet={onReadSheet}
    onBack={onBack} onRead={applySheet} onManual={selected => {
      if (selected) { setPhotos([selected]); setGalleryChanged(true); setChanged(true); }
      setEntry(false);
    }} />;
  return (
    <FormFrame
      key={step}
      footer={(
        <>
          <View style={styles.backButton}><Button label={step ? 'Atrás' : 'Cancelar'} scale={scale} tone="secondary" disabled={editingDisabled} onPress={() => {
            if (!step) exit.exit();
            else { Keyboard.dismiss(); voice?.cancel(); setError(null); setStep(step - 1); }
          }} /></View>
          <View style={styles.nextButton}><Button label={step < 3 ? 'Siguiente' : 'Guardar producto'} scale={scale} busy={saving} disabled={picking} onPress={() => void advance()} /></View>
        </>
      )}
    >
      <Title title={product ? 'Editar producto' : 'Registrar producto'} scale={scale}
        readText={`${product ? 'Editar' : 'Registrar'} producto. Paso ${step + 1} de 4. ${stepNames[step]}. Revisa los campos antes de continuar.`} />
      {detected.size > 0 && <Notice message="Revisa que los datos leídos de la ficha estén bien. Todo es editable." scale={scale} tone="warning" />}
      <View style={styles.steps}>
        <View style={styles.stepHeading}>
          <View style={styles.stepNumber}><Text style={[styles.stepNumberText, { fontSize: 14 * scale }]}>{step + 1}</Text></View>
          <View style={styles.stepCaption}>
            <Text style={[styles.stepOverline, { fontSize: 12 * scale }]}>Paso {step + 1} de 4</Text>
            <Heading scale={scale}>{stepNames[step]}</Heading>
          </View>
        </View>
        <View accessibilityRole="progressbar" accessibilityLabel="Progreso del registro" accessibilityValue={{ min: 0, max: 4, now: step + 1 }} style={styles.progress}>
          {stepNames.map((name, index) => <View key={name} style={[styles.progressSegment, index <= step && styles.progressFill]} />)}
        </View>
      </View>
      {step === 0 && (
        <Card>
          <CatalogField label="Nombre del producto" value={name} onChangeText={change(setName, 'name')} maxLength={120} error={errors.name} scale={scale} detected={detected.has('name')} />
          <CategoryField categories={categories} value={category} onChange={change(setCategory, 'category')} scale={scale} error={errors.category} detected={detected.has('category')} />
          <CatalogUnitField units={units} value={unit} onChange={change(setUnit, 'unit')} onAdd={onAddUnit} scale={scale} error={errors.unit} disabled={!!product || editingDisabled} />
          {!!product && <Muted scale={scale}>Sus lotes recibidos utilizan esta unidad.</Muted>}
          <CatalogField label="Subtítulo (opcional)" value={subtitle} onChangeText={change(setSubtitle, 'subtitle')} maxLength={160} scale={scale} detected={detected.has('subtitle')} />
          <CatalogField label="Descripción (opcional)" value={description} onChangeText={change(setDescription, 'description')} multiline textAlignVertical="top" style={styles.descriptionInput} maxLength={3000} scale={scale} detected={detected.has('description')} />
        </Card>
      )}
      {step === 1 && <>
        {unresolved.length > 0 && <Notice message={`Elige el color de los acabados detectados antes de añadirlos. ${unresolved.join(', ')}`} scale={scale} tone="warning" />}
        <TechnicalEditor scale={scale} finishes={finishes} onFinishes={change(setFinishes, 'finishes')} sizes={sizes} onSizes={change(setSizes, 'sizes')} sizeError={errors.sizes} tones={tones} onTones={change(setTones, 'tones')} detected={detected} units={units} onAddUnit={onAddUnit} />
      </>}
      {step === 2 && (
        <>
          {!product && <Card>
            <Heading scale={scale}>Primer lote</Heading>
            <LotFields draft={draft} suppliers={suppliers} update={next => {
              setDraft(next); setChanged(true);
              setDetected(previous => { const remaining = new Set(previous);
                for (const field of ['supplier', 'quantity', 'unitCost'] as const) if (next[field] !== draft[field]) remaining.delete(field);
                return remaining;
              });
            }} errors={errors} scale={scale} disabled={editingDisabled} detected={detected} unit={unit} />
          </Card>}
          <Card>
            <CatalogField label={`Precio de venta por ${unit} (${host.currency})`} value={salePrice} onChangeText={change(setSalePrice, 'salePrice')} keyboardType="decimal-pad" maxLength={13} error={errors.salePrice} scale={scale} detected={detected.has('salePrice')} />
            {price !== null && cost !== null && price < cost && <Notice tone="warning" message="El precio de venta es menor que el costo del lote. Puedes guardarlo si es correcto." scale={scale} />}
          </Card>
        </>
      )}
      {step === 3 && (
        <Card>
          {(photos[cover] || (product && renderPhoto)) && <ProductPhotoBox variant="detail">
            {photos[cover] ? <Image source={{ uri: `data:image/jpeg;base64,${photos[cover]}` }} style={styles.preview} resizeMode="contain" accessibilityLabel="Vista previa de la portada" /> : product && renderPhoto?.(product, 'detail')}
          </ProductPhotoBox>}
          {photos.length > 0 && <View style={styles.gallery}>
            {photos.map((image, index) => <View key={index} style={styles.galleryItem}>
              <Pressable accessibilityRole="button" accessibilityState={{ selected: index === cover }} accessibilityLabel={`Elegir foto ${index + 1} como portada`}
                disabled={galleryDisabled} onPress={() => { setCover(index); setGalleryChanged(true); setChanged(true); }}
                style={[styles.galleryPhoto, { borderColor: index === cover ? host.colors.accent : host.colors.border }]}>
                <Image source={{ uri: `data:image/jpeg;base64,${image}` }} style={styles.preview} resizeMode="cover" />
              </Pressable>
              <Muted scale={scale}>{index === cover ? 'Portada' : 'Foto ' + (index + 1)}</Muted>
              {photos.length > 1 && <Pressable accessibilityRole="button" accessibilityLabel={`Quitar foto ${index + 1}`}
                style={styles.galleryRemove} disabled={galleryDisabled} onPress={() => {
                  setPhotos(previous => previous.filter((_, position) => position !== index));
                  setCover(previous => previous === index ? 0 : previous > index ? previous - 1 : previous);
                  setGalleryChanged(true); setChanged(true);
                }}><Text style={{ color: host.colors.error }}>Quitar</Text></Pressable>}
            </View>)}
          </View>}
          <Button label="Tomar foto" icon="camera-outline" onPress={() => void pick('camera')} scale={scale} tone="secondary" disabled={galleryDisabled || photos.length >= CATALOG_LIMITS.photos} />
          <Button label="Añadir de la galería" icon="images-outline" onPress={() => void pick('library')} scale={scale} tone="secondary" disabled={galleryDisabled || photos.length >= CATALOG_LIMITS.photos} />
          {picking && <Muted scale={scale} live>Preparando fotos…</Muted>}
          {!galleryReady && (galleryFailed
            ? <Button label="Reintentar cargar fotos" onPress={() => { setGalleryFailed(false); setGalleryRetry(value => value + 1); }} scale={scale} tone="secondary" />
            : <Muted scale={scale} live>Cargando fotos…</Muted>)}
          {errors.photo && <Notice message={errors.photo} scale={scale} />}
        </Card>
      )}
      {error && <Notice message={error} scale={scale} />}
      {exit.dialog}
      {savedId && <CatalogDialog title="Producto registrado" icon="checkmark-circle-outline" scale={scale} onClose={() => onSaved(savedId)}>
        <Muted scale={scale}>{name.trim()} ya está en el catálogo de Recepción.</Muted>
        <Button label="Ver producto" onPress={() => onSaved(savedId)} scale={scale} />
      </CatalogDialog>}
    </FormFrame>
  );
}

export function LotFormScreen({ user, product, suppliers, onSave, onBack }: {
  user: ReceptionUser;
  product: CatalogProduct;
  suppliers: readonly CatalogSupplier[];
  onSave: (operation: CatalogAddLotOperation) => Promise<void>;
  onBack: () => void;
}) {
  const host = useReceptionHost();
  const styles = useReceptionStyles(baseStyles);
  const scale = factorFor(user.textSize);
  const [draft, setDraft] = useState(createLotDraft);
  const [changed, setChanged] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const busy = useRef(false);
  const exit = useExitForm(onBack, changed, saving, scale);
  const cost = decimal(draft.unitCost, CATALOG_LIMITS.money, 2);

  async function save() {
    if (busy.current || !host.allows('writeCatalog', user.role === 'admin')) return;
    const problems: Errors = {};
    const lot = validateLot(draft, problems);
    setErrors(problems);
    setError(null);
    if (!lot) return;
    Keyboard.dismiss();
    busy.current = true;
    setSaving(true);
    try {
      await onSave({ id: createCatalogId(), kind: 'add-lot', lot: { ...lot, id: createCatalogId(), productId: product.id, unit: product.unit ?? DEFAULT_CATALOG_UNIT }, supplier: draft.supplier?.created ? draft.supplier.value : undefined });
    } catch (cause) {
      setError(describeError(cause, 'No se pudo guardar el lote en este dispositivo.'));
    } finally {
      busy.current = false;
      setSaving(false);
    }
  }

  if (!host.allows('writeCatalog', user.role === 'admin')) return <Page>
    <Title title="Lote" scale={scale} onBack={onBack} />
    <Notice message="Tienes acceso de consulta. No se guardarán cambios en los lotes." scale={scale} tone="warning" />
  </Page>;
  return (
    <FormFrame footer={(
      <>
        <View style={styles.backButton}><Button label="Cancelar" onPress={exit.exit} scale={scale} tone="secondary" disabled={saving} /></View>
        <View style={styles.nextButton}><Button label="Guardar lote" onPress={() => void save()} scale={scale} busy={saving} /></View>
      </>
    )}>
      <Title title="Registrar lote" description={product.name} scale={scale} />
      <Card>
        <LotFields draft={draft} suppliers={suppliers} update={next => { setDraft(next); setChanged(true); }} errors={errors} scale={scale} disabled={saving} unit={product.unit ?? DEFAULT_CATALOG_UNIT} />
        {cost !== null && product.salePrice != null && product.salePrice < cost && <Notice tone="warning" message="El costo del lote supera el precio de venta actual. Puedes guardar el lote y ajustar el precio en el producto." scale={scale} />}
      </Card>
      {error && <Notice message={error} scale={scale} />}
      {exit.dialog}
    </FormFrame>
  );
}

const baseStyles = StyleSheet.create({
  backButton: { flex: 1 },
  nextButton: { flex: 2 },
  steps: { gap: 15, paddingBottom: 4 },
  stepHeading: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  stepNumber: { minWidth: 38, minHeight: 38, padding: 6, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.tint },
  stepNumberText: { color: colors.accent, fontFamily: fonts.bold },
  stepCaption: { flex: 1, gap: 2 },
  stepOverline: { color: colors.muted, fontFamily: fonts.medium },
  progress: { flexDirection: 'row', gap: 7 },
  progressSegment: { flex: 1, height: 4, borderRadius: 2, backgroundColor: colors.border },
  progressFill: { backgroundColor: colors.accent },
  descriptionInput: { minHeight: 120 },
  numericFields: { flexDirection: 'row', flexWrap: 'wrap', gap: 12 },
  numericCell: { flexBasis: 135, flexGrow: 1 },
  preview: { flex: 1, width: '100%' },
  gallery: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  galleryItem: { width: 82, alignItems: 'center', gap: 4 },
  galleryPhoto: { width: 78, height: 70, borderWidth: 2, borderRadius: 12, overflow: 'hidden' },
  galleryRemove: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 10 },
});

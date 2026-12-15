import { useReceptionHost, useReceptionStyles } from './ReceptionHost';
import { useEffect, useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { useReceptionCatalog } from '../context/ReceptionCatalogProvider';
import { useReceptionSession } from '../context/ReceptionSessionProvider';
import type { CatalogProduct } from '../lib/catalogTypes';
import { colors } from './ReceptionScreens';
import { fonts } from './designTokens';
import { Icon } from './LumisPresentation';

function CatalogPhoto({ product, variant, index }: { product: CatalogProduct; variant: 'thumbnail' | 'detail'; index: number }) {
  const { colors } = useReceptionHost();
  const styles = useReceptionStyles(baseStyles);
  const { loadPhoto, lastSyncAt } = useReceptionCatalog();
  const { online } = useReceptionSession();
  const [uri, setUri] = useState<string>();
  const [invalid, setInvalid] = useState(false);
  const retry = uri ? null : lastSyncAt;

  useEffect(() => {
    let active = true;
    if (product.photoCount === 0) return;
    void loadPhoto(product.id, product.photoVersion, index).then(base64 => {
      if (active && base64) setUri(`data:image/jpeg;base64,${base64}`);
    }).catch(() => {});
    return () => { active = false; };
  }, [loadPhoto, online, product.id, product.photoVersion, product.photoCount, index, retry]);

  if (uri && !invalid) return <Image source={{ uri }} style={styles.photo} resizeMode="contain"
    accessible={variant === 'detail'} accessibilityLabel={`Foto de ${product.name}`}
    onError={() => setInvalid(true)} />;

  return <View style={styles.placeholder}>
    {variant === 'detail' && <Icon name="image-outline" size={34} color={colors.placeholder} />}
    <Text style={styles.label} accessible={variant === 'detail'} importantForAccessibility={variant === 'thumbnail' ? 'no' : 'auto'}>
      {variant === 'thumbnail' ? Array.from(product.name)[0]?.toUpperCase() : 'Foto no disponible'}
    </Text>
  </View>;
}

export function renderCatalogPhoto(product: CatalogProduct, variant: 'thumbnail' | 'detail', index = 0) {
  return <CatalogPhoto key={`${product.id}:${product.photoVersion}:${index}`} product={product} variant={variant} index={index} />;
}

const baseStyles = StyleSheet.create({
  photo: { width: '100%', height: '100%' },
  placeholder: {
    width: '100%', height: '100%', alignItems: 'center', justifyContent: 'center', backgroundColor: colors.tint,
  },
  label: { color: colors.accent, fontSize: 16, fontFamily: fonts.semibold },
});

import type { ProductSheetProposal } from '../../apps/api/src/contracts/assistantProductSheet';

export const sampleProductSheet: ProductSheetProposal = {
  product: { source: 'reception', id: '8d69f079-7ad1-46e2-bbed-121220260001', name: 'Producto de muestra Lumis',
    subtitle: 'Ficha de demostración - datos ficticios', description: 'Una presentación clara para compartir los detalles de tu producto con tus clientes.\n\nEsta ficha utiliza información de prueba para revisar el diseño.',
    unit: 'Unidad', price: 120, attributes: [{ label: 'Categoría', value: 'Demostración' }, { label: 'Material', value: 'Información del producto' },
      { label: 'Medida', value: '20 cm' }, { label: 'Potencia', value: '12 W' }],
    finishes: [{ name: 'Blanco', color: '#ffffff' }, { name: 'Negro', color: '#232330' }], tones: ['Cálido', 'Neutro'],
    photoCount: 2, photoVersion: 'version-de-muestra',
  },
  version: 'a'.repeat(64), includePrice: true, price: 120, photo: 'stored', note: 'Consulta disponibilidad y condiciones de entrega.',
};

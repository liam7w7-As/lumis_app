import test from 'node:test';
import assert from 'node:assert/strict';
import { catalogInput, catalogPrice, catalogSearchKey, itemInput, supplierInput } from '../../apps/mobile/src/supplierCatalog/ui/catalogFormModel';

test('los precios del proveedor conservan vacío y cero y admiten decimales de los dos formatos', () => {
  for (const [value, expected] of [['', null], ['  ', null], ['0', 0], ['0,00', 0], ['12,50', 12.5], ['12.50', 12.5],
    ['1.234,56', 1234.56], ['1,234.56', 1234.56], ['9999999999.99', 9999999999.99]] as const)
    assert.equal(catalogPrice(value), expected, value);
  for (const value of ['null', '-1', '12x', '1e2', '3.456', '1,2.34', '10000000000', 'Infinity'])
    assert.throws(() => catalogPrice(value), /precio/, value);
});

test('el formulario valida los límites del contrato antes de encolar y conserva códigos con ceros iniciales', () => {
  const supplier = { id: 's', name: ' Proveedor ', contact: '', email: '', phone: '1'.repeat(50), notes: '' };
  assert.equal(supplierInput(supplier).name, 'Proveedor');
  assert.throws(() => supplierInput({ ...supplier, phone: '1'.repeat(51) }), /teléfono/);
  assert.throws(() => supplierInput({ ...supplier, email: 'correo inválido' }), /correo/);
  assert.throws(() => supplierInput({ ...supplier, name: ' ' }), /nombre/);
  const catalog = { id: 'c', supplierId: 's', name: ' Lista nueva ', currency: ' Bs. ', source: 'manual' as const, sourceName: '' };
  assert.equal(catalogInput(catalog).currency, 'Bs.');
  const item = itemInput({ id: 'p', catalogId: 'c', sku: '00045', name: 'Lámpara', unit: '', brand: '', origin: '', description: '', supplierPrice: '', salePrice: '0' });
  assert.equal(item.sku, '00045'); assert.equal(item.unit, 'Unidad');
  assert.equal(item.supplierPrice, null); assert.equal(item.salePrice, 0);
  assert.equal(catalogSearchKey('  LÁMPARA  '), 'lampara');
});

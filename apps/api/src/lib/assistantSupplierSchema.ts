import { z } from 'zod';
export const supplierSearchInput = z.object({ query: z.string().trim().max(150) }).strict();
const fields = ['supplierId', 'supplierQuery', 'lotId', 'productQuery', 'name', 'phone', 'nit', 'address', 'contact', 'newSupplierId', 'newSupplierName'] as const;
export const supplierIntentSchema = z.object({ target: z.enum(['details', 'lot']),
  ...Object.fromEntries(fields.map(field => [field, z.string().trim().max(150).nullable().optional()])),
}).strict();
export const supplierIntentOutput = { anyOf: [{ type: 'null' }, { type: 'object', additionalProperties: false,
  required: ['target', ...fields], properties: { target: { type: 'string', enum: ['details', 'lot'] },
    ...Object.fromEntries(fields.map(field => [field, { type: ['string', 'null'], maxLength: 150 }])) } }] };
export const supplierSearchTool = { type: 'function', name: 'search_reception_suppliers', strict: true,
  description: 'Consulta proveedores y lotes reales de Recepción. Query es SOLO el nombre del producto/proveedor o su ID, sin la orden de edición. Selecciona después por fecha entre los lotes devueltos. No modifica datos.',
  parameters: { type: 'object', additionalProperties: false, required: ['query'], properties: { query: { type: 'string', maxLength: 150 } } } };
export const supplierInstructions = 'Puedes editar proveedores de Recepción con task.kind=edit_supplier, action=none y supplier. Consulta search_reception_suppliers antes: nunca inventes IDs. target=details cambia SOLO datos expresos del proveedor compartido (name,phone,nit,address,contact) y afecta los lotes vinculados. target=lot reasigna el proveedor de UN lote real con lotId y newSupplierId; newSupplierName permite crear uno si no existe. Si hay varios lotes pregunta cuál por fecha y producto. No cambies cantidad, costo ni PPP. null conserva datos; vacío borra un dato opcional expresamente solicitado. La app mostrará antes/después y pedirá confirmar. ';

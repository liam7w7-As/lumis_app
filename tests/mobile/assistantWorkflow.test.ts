import test from 'node:test';
import assert from 'node:assert/strict';
import { createAssistantWorkflow, advanceAssistantWorkflow, resolveAssistantWorkflowStep } from '../../apps/mobile/src/lib/assistantWorkflow';
import type { AssistantWorkflowStep } from '../../apps/api/src/contracts/assistantWorkflow';

test('encadena resultados reales sin inventar ni reemplazar documentos', () => {
  const steps: AssistantWorkflowStep[] = [
    { task: { kind: 'convert_quote', document: { paymentMethod: 'por_pagar', initialPayment: 10 } }, from: 'quote' },
    { task: { kind: 'delivery' }, from: 'sale' },
  ];
  const initial = createAssistantWorkflow(steps)!;
  assert.equal(initial.completed, 0);
  assert.equal(initial.total, 3);
  assert.throws(() => resolveAssistantWorkflowStep(steps[0], initial.artifacts), /confirmado/);
  const quote = advanceAssistantWorkflow(initial, { kind: 'quote', id: 73 });
  assert.deepEqual(resolveAssistantWorkflowStep(quote.steps[0], quote.artifacts), { ...steps[0].task, reference: 73 });
  const sale = advanceAssistantWorkflow(quote, { kind: 'sale', id: 88 });
  assert.deepEqual(sale.artifacts, { quote: 73, sale: 88 });
  assert.equal(resolveAssistantWorkflowStep(sale.steps[0], sale.artifacts).reference, 88);
  const complete = advanceAssistantWorkflow(sale);
  assert.equal(complete.completed, 3);
  assert.equal(complete.steps.length, 0);
  assert.throws(() => advanceAssistantWorkflow(complete), /terminada/);
  assert.throws(() => resolveAssistantWorkflowStep({ from: 'quote', task: { kind: 'convert_quote', reference: 99 } }, sale.artifacts), /no coincide/);
  assert.equal(createAssistantWorkflow([]), undefined);
  assert.equal(createAssistantWorkflow(Array(4).fill(steps[0])), undefined);
});

test('vincula el artículo registrado a la ficha o a una única línea identificada', () => {
  const artifact = { product: 12 };
  const sheet = resolveAssistantWorkflowStep({ from: 'product', task: { kind: 'product_sheet', sheet: { includePrice: false } } }, artifact);
  assert.equal(sheet.reference, 12);
  assert.equal(sheet.sheet?.source, 'products');
  const task = { kind: 'draft_quote' as const, client: 'David', document: { items: [
    { action: 'add' as const, quantity: 3 }, { action: 'add' as const, productId: 65, quantity: 1 },
  ] } };
  const quote = resolveAssistantWorkflowStep({ from: 'product', task }, artifact);
  assert.deepEqual(quote.document?.items?.map(item => item.productId), [12, 65]);
  assert.equal(task.document.items[0].productId, undefined, 'Resolver no cambia la intención original.');
  for (const invalid of [
    { from: 'product' as const, task: { kind: 'product_sheet' as const, sheet: { source: 'reception' as const } } },
    { from: 'product' as const, task: { kind: 'product_sheet' as const, reference: 5 } },
    { from: 'product' as const, task: { kind: 'draft_quote' as const, document: { items: [{ action: 'add' as const }, { action: 'add' as const }] } } },
    { from: 'sale' as const, task: { kind: 'edit_quote' as const } },
  ]) assert.throws(() => resolveAssistantWorkflowStep(invalid, { ...artifact, sale: 88 }));
});

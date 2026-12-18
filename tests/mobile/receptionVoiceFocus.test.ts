import assert from 'node:assert/strict';
import test from 'node:test';
import { createVoiceFocus, type VoiceFocusState, type VoiceField } from '../../apps/recepcion/src/lib/voiceFocus';

test('hay un único destino de voz y usa el valor actual del campo seleccionado', () => {
  const states: VoiceFocusState[] = [], results:string[]=[];
  let cancelled=0;
  const focus=createVoiceFocus(state=>states.push(state),()=>cancelled++);
  focus.registerSurface('form');
  let field:VoiceField|null={id:'name',label:'Nombre',onResult:text=>results.push('old:'+text)};
  const remove=focus.registerTarget('name',()=>field);
  focus.selectTarget('name');const selectedAt=cancelled;
  focus.selectTarget('name');assert.equal(cancelled,selectedAt,'Volver a tocar el mismo campo no cancela el dictado.');
  field={...field!,onResult:text=>results.push('new:'+text)};
  focus.getTarget()!.onResult('Lámpara');assert.deepEqual(results,['new:Lámpara']);
  assert.equal(states.at(-1)?.target?.label,'Nombre');
  remove();assert.equal(focus.getTarget(),null);assert.equal(states.at(-1)?.target,null);assert.ok(cancelled>selectedAt);
});

test('un modal no puede dictar en el campo de la pantalla que queda detrás', () => {
  const states:VoiceFocusState[]=[];
  const focus=createVoiceFocus(state=>states.push(state),()=>{});
  focus.registerSurface('page');
  focus.registerTarget('page-price',()=>({id:'page-price',label:'Precio',numeric:true,onResult(){}}));
  focus.selectTarget('page-price');assert.equal(focus.getTarget()?.id,'page-price');
  const close=focus.registerSurface('supplier-modal');
  assert.equal(states.at(-1)?.surface,'supplier-modal');assert.equal(focus.getTarget(),null);
  focus.registerTarget('phone',()=>({id:'phone',label:'Teléfono',onResult(){}}));
  focus.selectTarget('phone');assert.equal(focus.getTarget()?.id,'phone');
  close();assert.equal(states.at(-1)?.surface,'page');assert.equal(focus.getTarget(),null);
});

test('no selecciona campos no registrados o que quedaron deshabilitados', () => {
  const focus=createVoiceFocus(()=>{},()=>{});focus.registerSurface('form');
  focus.selectTarget('password');assert.equal(focus.getTarget(),null);
  let editable=true;
  focus.registerTarget('price',()=>editable?{id:'price',label:'Precio',numeric:true,onResult(){}}:null);
  focus.selectTarget('price');assert.equal(focus.getTarget()?.id,'price');
  editable=false;assert.equal(focus.getTarget(),null);
  focus.clear();assert.equal(focus.getTarget(),null);
});

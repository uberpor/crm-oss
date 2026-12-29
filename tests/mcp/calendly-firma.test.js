import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firmar, revisarFirma } from '../../supabase/functions/calendly/firma.ts';

test('firma de Calendly: válida, alterada, vencida y ausente', async () => {
  const clave = 'clave-de-prueba';
  const cuerpo = JSON.stringify({ event: 'invitee.created', payload: { uri: 'x' } });
  const t = String(Math.floor(Date.now() / 1000));
  const v1 = await firmar(clave, t, cuerpo);
  assert.equal(await revisarFirma(`t=${t},v1=${v1}`, cuerpo, clave), null);
  assert.equal(await revisarFirma(`t=${t},v1=${v1}`, cuerpo + ' ', clave), 'firma inválida');
  assert.equal(await revisarFirma(`t=${t},v1=${v1}`, cuerpo, 'otra'), 'firma inválida');
  assert.equal(await revisarFirma(`t=${Number(t) - 3600},v1=${await firmar(clave, String(Number(t) - 3600), cuerpo)}`, cuerpo, clave), 'firma vencida');
  assert.equal(await revisarFirma(null, cuerpo, clave), 'falta la firma');
  assert.equal(await revisarFirma('basura', cuerpo, clave), 'firma mal formada');
});

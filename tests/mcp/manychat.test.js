// Avisos de ManyChat: sin el secreto no entra nada, y de lo que manda solo pasa lo que el CRM usa.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crearManejador, igualSeguro } from '../../supabase/functions/manychat/core.ts';

const SECRETO = 'secreto-de-prueba-con-mas-de-32-letras';
const armar = (secreto = SECRETO) => {
  const llegaron = [];
  const manejar = crearManejador({ secreto: () => secreto, registrar: async (e) => { llegaron.push(e); return { ok: true, resultado: 'registrado' }; } });
  const pedir = (cuerpo, { clave = SECRETO, metodo = 'POST' } = {}) => manejar(new Request('http://x/manychat', {
    method: metodo, headers: clave === null ? {} : { 'x-crm-secreto': clave }, body: metodo === 'POST' ? (typeof cuerpo === 'string' ? cuerpo : JSON.stringify(cuerpo)) : undefined }));
  return { pedir, llegaron };
};
const BUENO = { tipo: 'comento', manychat_id: 123456, instagram: 'ana.demo', palabra: 'GUIA', reel: 'https://www.instagram.com/reel/AAAAA11111/' };

test('un aviso falso no entra: sin secreto, con otro, o con el CRM sin configurar', async () => {
  const { pedir, llegaron } = armar();
  assert.equal((await pedir(BUENO, { clave: null })).status, 401);
  assert.equal((await pedir(BUENO, { clave: 'otro' })).status, 401);
  assert.equal((await pedir(BUENO, { clave: SECRETO + ' x' })).status, 401);
  assert.equal((await pedir(null, { metodo: 'GET' })).status, 405);
  for (const s of ['', 'corto', null]) assert.equal((await armar(s ?? '').pedir(BUENO, { clave: s ?? '' })).status, 503);
  assert.equal(llegaron.length, 0);
  assert.equal(await igualSeguro('a', 'a'), true);
  assert.equal(await igualSeguro('a', 'b'), false);
});

test('solo pasa lo que el CRM usa: ni el nombre, ni el mensaje, ni el correo', async () => {
  const { pedir, llegaron } = armar();
  assert.equal((await pedir({ ...BUENO, nombre: 'Ana', last_input_text: 'privado', email: 'a@b.c' })).status, 200);
  assert.deepEqual(llegaron, [{ tipo: 'comento', manychat_id: '123456', instagram: 'ana.demo', palabra: 'GUIA', reel: BUENO.reel }]);
});

test('una variable sin reemplazar cuenta como vacía; sin persona, con otro tipo o roto, se rechaza', async () => {
  const { pedir, llegaron } = armar();
  await pedir({ ...BUENO, instagram: '{{ig_username}}', reel: '' });
  assert.equal(llegaron[0].instagram, null);
  assert.equal(llegaron[0].reel, null);
  assert.equal((await pedir({ ...BUENO, manychat_id: '{{user_id}}' })).status, 400);
  assert.equal((await pedir({ ...BUENO, tipo: 'compro' })).status, 400);
  for (const malo of ['no es json', '[]', 'null', '"x"']) assert.equal((await pedir(malo)).status, 400, malo);
  assert.equal((await pedir({ ...BUENO, relleno: 'x'.repeat(20000) })).status, 413);
  assert.equal(llegaron.length, 1);
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { crearManejador } from '../../supabase/functions/fathom/core.ts';
import { revisarFirma } from '../../supabase/functions/fathom/firma.ts';

const CLAVE = 'whsec_x6EV6NIAAz3ldclszNJTwrow'; // el ejemplo de la documentación de Fathom
// Firmado aparte, como muestra la documentación: así la prueba no depende de nuestro propio código
const firmar = (id, t, cuerpo, clave = CLAVE) => createHmac('sha256', Buffer.from(clave.split('_')[1], 'base64')).update(`${id}.${t}.${cuerpo}`).digest('base64');
const ahora = () => String(Math.floor(Date.now() / 1000));

test('firma de Fathom: válida, entre varias, alterada, vencida y ausente', async () => {
  const t = ahora();
  const f = firmar('msg_1', t, '{"a":1}');
  assert.equal(await revisarFirma({ id: 'msg_1', t, firma: `v1,${f}` }, '{"a":1}', CLAVE), null);
  assert.equal(await revisarFirma({ id: 'msg_1', t, firma: `v2,QVBJ v1,${f}` }, '{"a":1}', CLAVE), null);
  assert.equal(await revisarFirma({ id: 'msg_1', t, firma: `v1,${f}` }, '{"a":2}', CLAVE), 'firma inválida');
  assert.equal(await revisarFirma({ id: 'msg_2', t, firma: `v1,${f}` }, '{"a":1}', CLAVE), 'firma inválida');
  const vieja = String(Number(t) - 3600);
  assert.equal(await revisarFirma({ id: 'msg_1', t: vieja, firma: `v1,${firmar('msg_1', vieja, '{}')}` }, '{}', CLAVE), 'firma vencida');
  assert.equal(await revisarFirma({ id: null, t, firma: null }, '{}', CLAVE), 'falta la firma');
});

test('función fathom: solo registra lo firmado, sin resumen ni transcripción, y un error pide reintento', async () => {
  const vistos = [];
  let falla = false;
  let clave = CLAVE;
  const m = crearManejador({ clave: () => clave, registrar: async (p) => { if (falla) throw new Error('x'); vistos.push(p); return { ok: true }; } });
  const pedir = (p, { f } = {}) => {
    const cuerpo = JSON.stringify(p); const t = ahora();
    return m(new Request('http://x/', { method: 'POST', body: cuerpo, headers: { 'webhook-id': 'm', 'webhook-timestamp': t, 'webhook-signature': f ?? `v1,${firmar('m', t, cuerpo)}` } }));
  };
  const p = { recording_id: 5, share_url: 'https://fathom.video/share/a', transcript: [{ text: 'SECRETO' }], default_summary: { markdown_formatted: 'SECRETO' },
    action_items: [{ description: 'SECRETO' }], recorded_by: { email: 'd@x.com', name: 'D' }, calendar_invitees: [{ email: 'a@x.com', name: 'A' }] };
  assert.equal((await pedir(p)).status, 200);
  assert.doesNotMatch(JSON.stringify(vistos), /SECRETO/);
  assert.deepEqual(vistos[0].calendar_invitees, [{ email: 'a@x.com' }]);
  assert.equal((await pedir(p, { f: 'v1,bWFsYQ==' })).status, 401);
  assert.equal((await pedir({ otra: 1 })).status, 200);
  assert.equal(vistos.length, 1);
  falla = true;
  assert.equal((await pedir(p)).status, 500);
  clave = undefined;
  assert.equal((await pedir(p)).status, 503);
});

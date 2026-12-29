// conectar-calendly.mjs COMPLETO, con Calendly y Supabase simulados (nunca toca un Calendly ni un proyecto de verdad).
// La firma de los avisos se revisa con el mismo código que usa la función del CRM (firma.ts).
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const TOKEN = 'tok_de_prueba_1234567890abcdefghij';
const REAL = `https://${'b'.repeat(20)}.supabase.co/functions/v1/calendly`;
let caja;

before(() => {
  caja = mkdtempSync(join(tmpdir(), 'prueba-calendly-'));
  for (const f of ['scripts', 'package.json', 'cliente.json']) cpSync(join(raiz, f), join(caja, f), { recursive: true });
  writeFileSync(join(caja, 'entornos.json'), JSON.stringify({ pruebas: { ref: 'a'.repeat(20) }, produccion: { ref: 'b'.repeat(20) } }));
  mkdirSync(join(caja, 'node_modules', 'supabase'), { recursive: true });
  mkdirSync(join(caja, 'tmp')); // propia: otras pruebas corren a la vez y usan la del sistema
  writeFileSync(join(caja, 'node_modules', 'supabase', 'package.json'), JSON.stringify({ name: 'supabase', type: 'module', bin: { supabase: 'cli.js' } }));
  writeFileSync(join(caja, 'node_modules', 'supabase', 'cli.js'), "import '../../cli.mjs';\n");
  writeFileSync(join(caja, 'cli.mjs'), `
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
const aqui = (f) => new URL(f, import.meta.url);
const args = process.argv.slice(2);
const a = args.join(' ');
const anotar = (x) => appendFileSync(aqui('registro.txt'), x + '\\n');
if (a.startsWith('projects list')) {
  console.log(JSON.stringify([{ ref: '${'a'.repeat(20)}', status: process.env.PAUSADO ? 'INACTIVE' : 'ACTIVE_HEALTHY' }, { ref: '${'b'.repeat(20)}', status: 'ACTIVE_HEALTHY' }]));
} else if (a.startsWith('secrets set')) {
  const linea = readFileSync(args[args.indexOf('--env-file') + 1], 'utf8').trim();
  if (!/^CALENDLY_SIGNING_KEY=[\\w-]{40,}$/.test(linea)) { console.error('secreto mal formado'); process.exit(1); }
  writeFileSync(aqui('secreto.txt'), linea.split('=')[1]);
  anotar('secreto ' + args.find((x) => x.startsWith('--remote=')));
  console.log('Finished supabase secrets set.');
} else if (a.startsWith('db query') && args.includes('--read-only')) {
  const l = existsSync(aqui('llamada.json')) ? JSON.parse(readFileSync(aqui('llamada.json'), 'utf8')) : null;
  console.log(JSON.stringify({ rows: l ? [l] : [] }));
} else { console.error('comando no simulado: ' + a); process.exit(1); }
`);
  // Red simulada: Calendly y la función del CRM
  writeFileSync(join(caja, 'red.mjs'), `
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { revisarFirma } from ${JSON.stringify(pathToFileURL(join(raiz, 'supabase', 'functions', 'calendly', 'firma.ts')).href)};
const aqui = (f) => new URL(f, import.meta.url);
const anotar = (x) => appendFileSync(aqui('registro.txt'), x + '\\n');
const org = 'https://api.calendly.com/organizations/ORG1';
const yo = 'https://api.calendly.com/users/U1';
const env = process.env;
globalThis.fetch = async (url, init = {}) => {
  const metodo = init.method ?? 'GET';
  if (url.startsWith('https://api.calendly.com/')) {
    const ruta = url.slice('https://api.calendly.com'.length);
    anotar('calendly ' + metodo + ' ' + ruta.split('?')[0]);
    if (init.headers?.authorization !== 'Bearer ${TOKEN}') return Response.json({ title: 'Unauthenticated', message: 'The access token is invalid' }, { status: 401 });
    if (ruta === '/users/me' && env.SIN_PERMISO) return Response.json({ title: 'Permission Denied', message: "Insufficient scope: This operation requires the scopes listed in the 'required_scopes' array.", details: { required_scopes: ['users:read'] } }, { status: 403 });
    if (ruta === '/users/me') return Response.json({ resource: { uri: yo, current_organization: org, name: 'Cuenta Prueba' } });
    if (ruta.startsWith('/organization_memberships')) return Response.json({ collection: [{ role: env.ROL ?? 'owner' }] });
    if (ruta.startsWith('/webhook_subscriptions?')) {
      const q = new URLSearchParams(ruta.split('?')[1]);
      const hay = env.YA_EXISTE && q.get('scope') === 'organization';
      return Response.json({ collection: hay ? [{ uri: 'https://api.calendly.com/webhook_subscriptions/W0', callback_url: ${JSON.stringify(REAL)}, state: 'active' }] : [], pagination: { next_page: null } });
    }
    if (metodo === 'DELETE') return new Response(null, { status: 204 });
    if (metodo === 'POST' && ruta === '/webhook_subscriptions') {
      if (env.SIN_PLAN) return Response.json({ title: 'Permission Denied', message: 'Please upgrade to a paid Calendly account.' }, { status: 403 });
      const b = JSON.parse(init.body);
      writeFileSync(aqui('webhook.json'), init.body);
      return Response.json({ resource: { uri: 'https://api.calendly.com/webhook_subscriptions/W1', callback_url: b.url, state: 'active', scope: b.scope } }, { status: 201 });
    }
    return Response.json({ title: 'Resource Not Found' }, { status: 404 });
  }
  if (url === 'https://${'a'.repeat(20)}.supabase.co/functions/v1/calendly') {
    const clave = readFileSync(aqui('secreto.txt'), 'utf8');
    const problema = await revisarFirma(init.headers['calendly-webhook-signature'], init.body, clave);
    if (problema) return Response.json({ error: problema }, { status: 401 });
    const { event, payload } = JSON.parse(init.body);
    anotar('aviso ' + event);
    const estado = event === 'invitee.created' ? 'agendada' : 'cancelada';
    const ig = payload.questions_and_answers[0].answer.replace('@', '');
    writeFileSync(aqui('llamada.json'), JSON.stringify({ estado, fuente: 'calendly', instagram: env.OTRO_IG ? 'otro' : ig }));
    return Response.json({ ok: true, resultado: estado + ': L1' });
  }
  anotar('OTRA DIRECCIÓN ' + url);
  return new Response('{}', { status: 404 });
};
`);
});
after(() => rmSync(caja, { recursive: true, force: true }));
beforeEach(() => {
  for (const f of ['registro.txt', 'secreto.txt', 'llamada.json', 'webhook.json']) rmSync(join(caja, f), { force: true });
});

const temporales = () => readdirSync(join(caja, 'tmp')).filter((f) => f.startsWith('crm-secreto-'));
function correr(entorno, entrada = '', env = {}) {
  const r = spawnSync(process.execPath, ['--import', pathToFileURL(join(caja, 'red.mjs')).href, join(caja, 'scripts', 'conectar-calendly.mjs'), entorno], {
    cwd: caja, encoding: 'utf8', input: entrada,
    env: { ...process.env, TMPDIR: join(caja, 'tmp'), TEMP: join(caja, 'tmp'), TMP: join(caja, 'tmp'), npm_config_offline: 'true', ENTRADA_SIN_TERMINAL: '1', CALENDLY_ESPERA_MS: '10', ...env },
  });
  const registro = existsSync(join(caja, 'registro.txt')) ? readFileSync(join(caja, 'registro.txt'), 'utf8').trim().split('\n') : [];
  const secreto = existsSync(join(caja, 'secreto.txt')) ? readFileSync(join(caja, 'secreto.txt'), 'utf8') : null;
  const salida = r.stdout + r.stderr;
  assert.ok(!salida.includes(TOKEN), 'nunca muestra el token');
  if (secreto) assert.ok(!salida.includes(secreto), 'nunca muestra la clave de firma');
  return { estado: r.status, salida, registro, secreto };
}

test('pruebas: ensaya con avisos inventados y firmados, sin pedir token ni usar Calendly', () => {
  const antes = temporales();
  const r = correr('pruebas');
  assert.equal(r.estado, 0, r.salida);
  assert.match(r.salida, /reserva inventada creó.*\n.*cancelada.*\n.*firma falsa fue rechazado/s);
  assert.deepEqual(r.registro, [`secreto --remote=${'a'.repeat(20)}`, 'aviso invitee.created', 'aviso invitee.canceled']);
  assert.deepEqual(temporales(), antes, 'borra el archivo temporal del secreto');
});

test('pruebas: si la llamada no queda bien en la base, falla', () => {
  const r = correr('pruebas', '', { OTRO_IG: '1' });
  assert.notEqual(r.estado, 0);
  assert.match(r.salida, /no quedó como se esperaba/);
});

test('producción: guarda la clave y DESPUÉS crea el aviso, con esa misma clave, sin mostrar nada secreto', () => {
  const antes = temporales();
  const r = correr('produccion', `${TOKEN}\n`);
  assert.equal(r.estado, 0, r.salida);
  const i = r.registro.indexOf(`secreto --remote=${'b'.repeat(20)}`);
  assert.ok(i >= 0 && i < r.registro.indexOf('calendly POST /webhook_subscriptions'), r.registro.join('\n'));
  assert.ok(!r.registro.some((l) => l.startsWith('aviso')), 'nunca manda reservas inventadas al CRM real');
  const w = JSON.parse(readFileSync(join(caja, 'webhook.json'), 'utf8'));
  assert.deepEqual(w, { url: REAL, events: ['invitee.created', 'invitee.canceled'], organization: 'https://api.calendly.com/organizations/ORG1', scope: 'organization', signing_key: r.secreto });
  assert.match(r.salida, /Conectado.*todas las personas/);
  assert.deepEqual(temporales(), antes);
});

test('producción: si la persona no es dueña ni admin, conecta solo su calendario', () => {
  const r = correr('produccion', `${TOKEN}\n`, { ROL: 'user' });
  assert.equal(r.estado, 0, r.salida);
  const w = JSON.parse(readFileSync(join(caja, 'webhook.json'), 'utf8'));
  assert.equal(w.scope, 'user');
  assert.equal(w.user, 'https://api.calendly.com/users/U1');
});

test('producción: una conexión anterior se reemplaza solo con un SI', () => {
  const no = correr('produccion', `${TOKEN}\nno\n`, { YA_EXISTE: '1' });
  assert.notEqual(no.estado, 0);
  assert.equal(no.secreto, null, 'no tocó el secreto');
  assert.ok(!no.registro.some((l) => /DELETE|POST/.test(l)));
  const si = correr('produccion', `${TOKEN}\nsi\n`, { YA_EXISTE: '1' });
  assert.equal(si.estado, 0, si.salida);
  assert.ok(si.registro.indexOf('calendly DELETE /webhook_subscriptions/W0') < si.registro.indexOf('calendly POST /webhook_subscriptions'));
});

test('producción: token malo o plan sin permiso → mensaje claro y nada cambiado', () => {
  const malo = correr('produccion', 'tok_equivocado_1234567890abcdefghij\n');
  assert.match(malo.salida, /no aceptó el token/);
  assert.equal(malo.secreto, null);
  const plan = correr('produccion', `${TOKEN}\n`, { SIN_PLAN: '1' });
  assert.match(plan.salida, /plan de Calendly no lo permite/);
  assert.ok(!existsSync(join(caja, 'webhook.json')));
});

test('con el proyecto pausado se detiene antes de cambiar nada, y explica cómo reactivarlo', () => {
  const r = correr('pruebas', '', { PAUSADO: '1' });
  assert.notEqual(r.estado, 0);
  assert.match(r.salida, /no está activo en Supabase \(estado: INACTIVE\).*Restore project.*No cambié nada/s);
  assert.equal(r.secreto, null);
  assert.deepEqual(r.registro, []);
});

test('producción: si al token le faltan permisos, dice cuáles y no cambia nada', () => {
  const r = correr('produccion', `${TOKEN}\n`, { SIN_PERMISO: '1' });
  assert.notEqual(r.estado, 0);
  assert.match(r.salida, /para este paso Calendly pide users:read\. No cambié nada\. .*webhooks:write/);
  assert.equal(r.secreto, null);
  assert.deepEqual(r.registro, ['calendly GET /users/me']);
});

test('producción: sin una Terminal no pide el token (se vería en pantalla)', () => {
  const r = correr('produccion', `${TOKEN}\n`, { ENTRADA_SIN_TERMINAL: '' });
  assert.notEqual(r.estado, 0);
  assert.match(r.salida, /Corre este comando en una Terminal/);
  assert.deepEqual(r.registro, []);
  assert.match(correr('otro').salida, /Uso:/);
});

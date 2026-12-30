#!/usr/bin/env node
/**
 * Restaura en un proyecto de Firebase una copia de seguridad de SATGest
 * (archivo satgest-copia-*.json descargado en Administración → Auditoría y copias).
 *
 * Usa el SDK de administración de Firebase con una clave de cuenta de servicio, que se salta
 * las reglas de seguridad: guarde esa clave fuera del repositorio y bórrela al terminar.
 * Instrucciones completas en docs/OPERACION.md («Restaurar una copia»).
 *
 *   node scripts/restaurar-copia.mjs --copia satgest-copia-20270101-0900.json --clave clave.json
 *
 * Opciones:
 *   --copia <archivo>    Copia de seguridad (obligatoria).
 *   --clave <archivo>    Clave privada de una cuenta de servicio del proyecto de destino
 *                        (Configuración del proyecto → Cuentas de servicio → Generar nueva clave privada).
 *   --proyecto <id>      Proyecto de destino; por defecto, el de la clave.
 *   --vaciar             Borra antes los datos actuales de las colecciones de la copia. Sin esta
 *                        opción, el proyecto de destino debe estar vacío (sin instalación).
 *   --si                 No pide confirmación.
 *
 * Con los emuladores (FIRESTORE_EMULATOR_HOST definido) no hace falta clave: indique --proyecto.
 */
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { cert, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp } from 'firebase-admin/firestore';

const fail = (msg) => {
  console.error(`\n✖ ${msg}\n`);
  process.exit(1);
};

const { values: opt } = parseArgs({
  options: {
    copia: { type: 'string' },
    clave: { type: 'string' },
    proyecto: { type: 'string' },
    vaciar: { type: 'boolean', default: false },
    si: { type: 'boolean', default: false },
  },
});

if (!opt.copia) fail('Indique la copia de seguridad: --copia satgest-copia-….json');
const emulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST);

let backup;
try {
  backup = JSON.parse(readFileSync(opt.copia, 'utf8'));
} catch (e) {
  fail(`No se puede leer la copia (${e.message}).`);
}
if (backup?.format !== 'satgest-firestore' || !backup.collections) fail('El archivo no es una copia de seguridad de SATGest.');
if (backup.version !== 2) fail(`Versión de copia no admitida (${backup.version}). Este script restaura copias de la versión 2.`);

let key = null;
if (opt.clave) {
  try {
    key = JSON.parse(readFileSync(opt.clave, 'utf8'));
  } catch (e) {
    fail(`No se puede leer la clave de la cuenta de servicio (${e.message}).`);
  }
} else if (!emulator) {
  fail('Indique la clave de la cuenta de servicio: --clave clave.json');
}
const projectId = opt.proyecto ?? key?.project_id;
if (!projectId) fail('Indique el proyecto de destino: --proyecto <id>');

initializeApp({ projectId, ...(key ? { credential: cert(key) } : {}) });
const db = getFirestore();
const auth = getAuth();

/** Deshace la codificación de la copia: {"$fecha": "ISO"} vuelve a ser una fecha de Firestore. */
function decode(v) {
  if (Array.isArray(v)) return v.map(decode);
  if (v && typeof v === 'object') {
    const keys = Object.keys(v);
    if (keys.length === 1 && keys[0] === '$fecha' && typeof v.$fecha === 'string') return Timestamp.fromDate(new Date(v.$fecha));
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, decode(x)]));
  }
  return v;
}

const names = Object.keys(backup.collections);
const count = (name) => {
  let n = 0;
  for (const row of Object.values(backup.collections[name])) {
    n += 1;
    for (const [k, sub] of Object.entries(row)) if (k !== 'data') n += Object.keys(sub).length;
  }
  return n;
};
const total = names.reduce((a, n) => a + count(n), 0);
const users = Object.entries(backup.collections.users ?? {});

console.log('\nRestaurar copia de seguridad de SATGest');
console.log(`  Copia:     ${opt.copia}`);
console.log(`  Creada:    ${backup.createdAt} por ${backup.createdBy ?? '—'} (proyecto ${backup.projectId ?? '—'})`);
console.log(`  Archivos:  ${backup.includeFiles ? 'incluidos' : 'no incluidos'}`);
console.log(`  Contenido: ${total} documentos en ${names.length} colecciones, ${users.length} usuarios`);
console.log(`  Destino:   ${projectId}${emulator ? ' (emuladores)' : ''}`);

const installed = (await db.doc('meta/setup').get()).exists;
if (installed && !opt.vaciar) {
  fail('El proyecto de destino ya tiene datos. Para sustituirlos por los de la copia, añada --vaciar.');
}
if (opt.vaciar) console.log('\n  ATENCIÓN: se borrarán los datos actuales de esas colecciones antes de restaurar.');

if (!opt.si) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`\nEscriba el identificador del proyecto (${projectId}) para continuar: `);
  rl.close();
  if (answer.trim() !== projectId) fail('Cancelado.');
}

if (opt.vaciar) {
  for (const name of names) {
    process.stdout.write(`Borrando ${name}… `);
    await db.recursiveDelete(db.collection(name));
    console.log('hecho');
  }
}

const writer = db.bulkWriter();
let errors = 0;
writer.onWriteError((err) => {
  if (err.failedAttempts < 5) return true;
  errors += 1;
  console.error(`  Error en ${err.documentRef.path}: ${err.message}`);
  return false;
});
for (const name of names) {
  for (const [id, row] of Object.entries(backup.collections[name])) {
    writer.set(db.collection(name).doc(id), decode(row.data));
    for (const [sub, docs] of Object.entries(row)) {
      if (sub === 'data') continue;
      for (const [subId, data] of Object.entries(docs)) writer.set(db.collection(name).doc(id).collection(sub).doc(subId), decode(data));
    }
  }
  console.log(`Restaurando ${name}: ${count(name)} documentos`);
}
await writer.close();

// Cuentas de acceso: las contraseñas no están en la copia. Si la cuenta no existe en el proyecto de
// destino, se crea con el mismo identificador y correo, y la persona elige contraseña con
// «¿Ha olvidado su contraseña?» en la pantalla de acceso.
let created = 0;
for (const [uid, row] of users) {
  const u = decode(row.data);
  if (!u.email || String(u.email).startsWith('eliminado-')) continue;
  try {
    await auth.getUser(uid);
  } catch (e) {
    if (e.code !== 'auth/user-not-found') throw e;
    await auth.createUser({ uid, email: u.email, displayName: u.name ?? undefined, disabled: u.active === false });
    created += 1;
  }
}

console.log(`\n${errors ? '⚠' : '✔'} Restauración terminada: ${total - errors} documentos escritos${errors ? `, ${errors} con error` : ''}.`);
if (created) {
  console.log(`  Se han creado ${created} cuentas de acceso sin contraseña: cada persona debe usar «¿Ha olvidado su contraseña?».`);
}
console.log('  Los códigos de acceso a los equipos no se guardan en las copias: vuelva a pedirlos si siguen siendo necesarios.\n');
process.exit(errors ? 1 : 0);

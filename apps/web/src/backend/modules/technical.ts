import { doc } from 'firebase/firestore';
import { z } from 'zod';
import { nowIso, ref } from '../core/db';
import { conflict, forbidden, notFound } from '../core/errors';
import { optDate, optStr, parse, reqStr } from '../core/http';
import { can, Router } from '../core/router';
import { transact } from '../core/tx';
import { audit, logActivity } from './shared';
import { assertCanWork, loadTicket, OPEN_STATUSES, saveTicket, ticketIndex, docToTicket } from './tickets-core';

const reportSchema = z.object({
  detectedProblem: optStr(5000),
  cause: optStr(5000),
  diagnosis: optStr(5000),
  solution: optStr(5000),
  replacedComponents: optStr(5000),
  testsSummary: optStr(5000),
  finalResult: optStr(5000),
  recommendations: optStr(5000),
});

const fmtMin = (m: number) => `${Math.floor(m / 60)} h ${m % 60} min`;
const today = () => new Date().toLocaleDateString('sv-SE');

interface Timer {
  ticketId: string;
  number: string;
  entryId: string;
  startedAt: string;
}

export function registerTechnical(r: Router) {
  const opts = { perms: ['tech.work', 'tickets.view'] } as const;

  r.put('/tickets/:id/report', { perms: [...opts.perms] }, async ({ ctx, user, params, body }) => {
    const data = parse(reportSchema.partial(), body);
    return transact(ctx, async (t) => {
      const tk = await loadTicket(ctx, user, params.id!, t);
      assertCanWork(user, tk);
      const before = tk.technicalReport;
      const base = before ?? { detectedProblem: null, cause: null, diagnosis: null, solution: null, replacedComponents: null, testsSummary: null, finalResult: null, recommendations: null };
      const report = { ...base, ...Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined)), updatedAt: nowIso(), updatedBy: { name: user.name } };
      tk.technicalReport = report as typeof tk.technicalReport;
      if (data.diagnosis && data.diagnosis !== before?.diagnosis) logActivity(t, ctx, tk, 'DIAGNOSTICO', data.diagnosis, { isPublic: true });
      if (data.solution && data.solution !== before?.solution) logActivity(t, ctx, tk, 'SOLUCION', data.solution, { isPublic: true });
      logActivity(t, ctx, tk, 'COMENTARIO_TECNICO', 'Ficha técnica actualizada');
      saveTicket(t, ctx, tk);
      return report;
    });
  });

  r.post('/tickets/:id/comments', { perms: [...opts.perms] }, async ({ ctx, user, params, body }) => {
    const data = parse(z.object({ content: reqStr(5000), isPublic: z.boolean().default(false) }), body);
    return transact(ctx, async (t) => {
      const tk = await loadTicket(ctx, user, params.id!, t);
      assertCanWork(user, tk);
      return logActivity(t, ctx, tk, 'COMENTARIO_TECNICO', data.content, { isPublic: data.isPublic });
    });
  });

  // ── Pruebas de funcionamiento ──

  r.post('/tickets/:id/tests', { perms: [...opts.perms] }, async ({ ctx, user, params, body }) => {
    const data = parse(z.object({ description: reqStr(500), passed: z.boolean(), notes: optStr(2000) }), body);
    return transact(ctx, async (t) => {
      const tk = await loadTicket(ctx, user, params.id!, t);
      assertCanWork(user, tk);
      const test = { id: crypto.randomUUID(), description: data.description, passed: data.passed, notes: data.notes ?? null, createdAt: nowIso(), user: { id: user.id, name: user.name } };
      tk.tests = [...tk.tests, test];
      logActivity(t, ctx, tk, 'PRUEBA', `Prueba "${data.description}": ${data.passed ? 'correcta' : 'fallida'}`, { isPublic: true });
      saveTicket(t, ctx, tk);
      return test;
    });
  });

  r.delete('/tickets/:id/tests/:testId', { perms: [...opts.perms] }, async ({ ctx, user, params }) => {
    await transact(ctx, async (t) => {
      const tk = await loadTicket(ctx, user, params.id!, t);
      assertCanWork(user, tk);
      tk.tests = tk.tests.filter((x) => x.id !== params.testId);
      saveTicket(t, ctx, tk);
    });
  });

  // ── Control de tiempos (un cronómetro en marcha por técnico, guardado en su perfil) ──

  r.post('/tickets/:id/time/start', { perms: [...opts.perms] }, async ({ ctx, user, params }) => {
    return transact(ctx, async (t) => {
      const profileRef = ref(ctx, 'users', user.id);
      const profile = await t.get(profileRef);
      const timer = (profile.data()?.timer ?? null) as Timer | null;
      const tk = await loadTicket(ctx, user, params.id!, t);
      // Si hay otro cronómetro en marcha (en otro ticket), se lee antes de escribir.
      const other = timer && timer.ticketId !== tk.id ? await t.get(doc(ctx.db, 'tickets', timer.ticketId)) : null;
      assertCanWork(user, tk);
      const now = new Date();
      const close = (entries: typeof tk.timeEntries) =>
        entries.map((e) => (e.user.id === user.id && !e.endedAt ? { ...e, endedAt: now.toISOString(), minutes: Math.max(1, Math.round((now.getTime() - new Date(e.startedAt).getTime()) / 60000)) } : e));
      if (other?.exists()) {
        const o = docToTicket(other);
        o.timeEntries = close(o.timeEntries);
        saveTicket(t, ctx, o);
      }
      const entry = { id: crypto.randomUUID(), startedAt: now.toISOString(), endedAt: null, minutes: 0, description: null, user: { id: user.id, name: user.name } };
      tk.timeEntries = [...close(tk.timeEntries), entry];
      saveTicket(t, ctx, tk);
      t.update(profileRef, { timer: { ticketId: tk.id, number: tk.number, entryId: entry.id, startedAt: entry.startedAt } });
      return { ...entry, ticketId: tk.id, userId: user.id };
    });
  });

  r.post('/tickets/:id/time/stop', { perms: [...opts.perms] }, async ({ ctx, user, params, body }) => {
    const { description } = parse(z.object({ description: optStr(500) }), body);
    return transact(ctx, async (t) => {
      const profileRef = ref(ctx, 'users', user.id);
      const profile = await t.get(profileRef);
      const tk = await loadTicket(ctx, user, params.id!, t);
      const entry = tk.timeEntries.find((e) => e.user.id === user.id && !e.endedAt);
      if (!entry) throw conflict('No hay ningún cronómetro en marcha para este ticket');
      const now = new Date();
      const minutes = Math.max(1, Math.round((now.getTime() - new Date(entry.startedAt).getTime()) / 60000));
      const updated = { ...entry, endedAt: now.toISOString(), minutes, description: description ?? null };
      tk.timeEntries = tk.timeEntries.map((e) => (e.id === entry.id ? updated : e));
      logActivity(t, ctx, tk, 'TIEMPO', `Tiempo registrado: ${fmtMin(minutes)}${description ? ` · ${description}` : ''}`);
      saveTicket(t, ctx, tk);
      if ((profile.data()?.timer as Timer | null)?.entryId === entry.id) t.update(profileRef, { timer: null });
      return { ...updated, ticketId: tk.id, userId: user.id };
    });
  });

  r.post('/tickets/:id/time', { perms: [...opts.perms] }, async ({ ctx, user, params, body }) => {
    const data = parse(z.object({ startedAt: optDate, minutes: z.coerce.number().int().min(1).max(24 * 60), description: optStr(500) }), body);
    return transact(ctx, async (t) => {
      const tk = await loadTicket(ctx, user, params.id!, t);
      assertCanWork(user, tk);
      const startedAt = data.startedAt ?? new Date(Date.now() - data.minutes * 60000);
      const entry = {
        id: crypto.randomUUID(),
        startedAt: startedAt.toISOString(),
        endedAt: new Date(startedAt.getTime() + data.minutes * 60000).toISOString(),
        minutes: data.minutes,
        description: data.description ?? null,
        user: { id: user.id, name: user.name },
      };
      tk.timeEntries = [...tk.timeEntries, entry];
      logActivity(t, ctx, tk, 'TIEMPO', `Tiempo registrado: ${fmtMin(data.minutes)}${data.description ? ` · ${data.description}` : ''}`);
      saveTicket(t, ctx, tk);
      return entry;
    });
  });

  r.delete('/tickets/:id/time/:entryId', { perms: [...opts.perms] }, async ({ ctx, user, params }) => {
    const { tk, entry } = await transact(ctx, async (t) => {
      const profileRef = ref(ctx, 'users', user.id);
      const profile = await t.get(profileRef);
      const tk = await loadTicket(ctx, user, params.id!, t);
      const entry = tk.timeEntries.find((e) => e.id === params.entryId);
      if (!entry) throw notFound('Registro de tiempo');
      if (entry.user.id !== user.id && !can(user, 'tickets.assign')) throw forbidden('Solo puede eliminar sus propios registros');
      tk.timeEntries = tk.timeEntries.filter((e) => e.id !== entry.id);
      saveTicket(t, ctx, tk);
      if ((profile.data()?.timer as Timer | null)?.entryId === entry.id) t.update(profileRef, { timer: null });
      return { tk, entry };
    });
    await audit(ctx, { action: 'ELIMINAR_TIEMPO', entity: 'Ticket', entityId: tk.id, summary: `${entry.minutes} min` });
  });

  // ── Materiales y repuestos utilizados ──

  r.post('/tickets/:id/materials', { perms: [...opts.perms] }, async ({ ctx, user, params, body }) => {
    const data = parse(
      z.object({
        description: reqStr(300),
        quantity: z.coerce.number().int().min(1).max(10000),
        // Precio orientativo para proponer las líneas del presupuesto (opcional).
        unitPrice: z.coerce.number().min(0).max(1_000_000).optional(),
      }),
      body,
    );
    return transact(ctx, async (t) => {
      const tk = await loadTicket(ctx, user, params.id!, t);
      assertCanWork(user, tk);
      const m = { id: crypto.randomUUID(), description: data.description, quantity: data.quantity, unitPrice: data.unitPrice ?? 0, createdAt: nowIso(), addedBy: { name: user.name } };
      tk.materials = [...tk.materials, m];
      logActivity(t, ctx, tk, 'MATERIAL', `Material añadido: ${data.quantity} × ${m.description}`);
      saveTicket(t, ctx, tk);
      return m;
    });
  });

  r.delete('/tickets/:id/materials/:materialId', { perms: [...opts.perms] }, async ({ ctx, user, params }) => {
    await transact(ctx, async (t) => {
      const tk = await loadTicket(ctx, user, params.id!, t);
      assertCanWork(user, tk);
      const m = tk.materials.find((x) => x.id === params.materialId);
      if (!m) throw notFound('Material');
      tk.materials = tk.materials.filter((x) => x.id !== m.id);
      logActivity(t, ctx, tk, 'MATERIAL', `Material retirado: ${m.quantity} × ${m.description}`);
      saveTicket(t, ctx, tk);
    });
  });

  // ── Espacio de trabajo del técnico ──

  /** El perfil se mantiene en vivo (ver backend/index.ts), así que no cuesta lecturas. */
  r.get('/workshop/timer', { access: 'staff' }, async ({ user }) => {
    const timer = (user.timer ?? null) as Timer | null;
    if (!timer) return null;
    return { id: timer.entryId, ticketId: timer.ticketId, userId: user.id, startedAt: timer.startedAt, endedAt: null, ticket: { id: timer.ticketId, number: timer.number } };
  });

  r.get('/workshop/summary', { access: 'staff' }, async ({ ctx, user }) => {
    const all = await ticketIndex(ctx).all();
    const mine = all.filter((t) => t.assignedTechId === user.id && OPEN_STATUSES.includes(t.status));
    const day = today();
    const minutesToday = all.reduce(
      (s, t) => s + t.time.filter(([uid, start]) => uid === user.id && new Date(start).toLocaleDateString('sv-SE') === day).reduce((a, [, , m]) => a + m, 0),
      0,
    );
    return {
      assigned: mine.length,
      pendingAcceptance: mine.filter((t) => !t.acceptedAt).length,
      unassigned: all.filter((t) => !t.assignedTechId && ['RECIBIDO', 'PENDIENTE_DIAGNOSTICO'].includes(t.status)).length,
      inRepair: mine.filter((t) => ['EN_DIAGNOSTICO', 'EN_REPARACION', 'PRESUPUESTO_APROBADO'].includes(t.status)).length,
      testing: mine.filter((t) => t.status === 'EN_PRUEBAS').length,
      waitingParts: mine.filter((t) => t.status === 'PENDIENTE_REPUESTOS').length,
      minutesToday,
    };
  });
}

import { and, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { dayIsoInTz, dayLabelInTz, timeInTz } from "@/lib/time/slots";
import { getOrCreateConversation } from "@/server/inbox/ingest";
import { getSettings } from "@/server/agenda/settings";
import { sendTemplate } from "@/server/whatsapp/templates";
import { crearNotaDelSistema } from "@/server/recordatorios/notas";
import { leerConfig } from "@/server/recordatorios/settings";
import {
  dentroDeVentana,
  MARGEN_ANTES_DE_CITA_MS,
  planDeRecordatorios,
  type TipoRecordatorio,
} from "@/server/recordatorios/ventana";

/**
 * fork: 103 — F3-05 a F3-07 y F3-10. El motor de recordatorios.
 *
 * RECONCILIA en vez de engancharse a cada camino que crea o mueve una cita
 * (agenda simple, agenda PRO, el agente, la API v1, la recepción…): cada
 * barrido mira las citas próximas y deja `booking_reminder` como debe estar
 * según la hora ACTUAL de la cita. Así ningún camino nuevo del autor puede
 * olvidarse de programar o anular un recordatorio, y un recordatorio huérfano
 * es imposible por construcción. El barrido corre cada minuto.
 *
 * Y antes de ENVIAR se vuelve a comprobar todo (la cita sigue agendada, a la
 * misma hora, el paciente no se dio de baja…): entre el barrido y el envío
 * pueden pasar cosas.
 */

/**
 * Cuánto hacia adelante se miran las citas. NO basta con 24 h: el de 24 h de
 * una cita del lunes cae el domingo y se adelanta al sábado a las 14:59 (≈41 h
 * antes); con un lunes festivo, la del martes se adelanta igual (≈65 h). Si
 * la cita no entra al horizonte antes de esa hora, el recordatorio se pierde.
 * Cinco días cubren el peor caso (puentes y Semana Santa) con margen.
 */
export const HORIZONTE_MS = 5 * 24 * 3_600_000;
const POR_TANDA = 20;
const LEASE_MS = 2 * 60_000;
/** Reintentos ante fallo de envío (R9): 1, 5 y 15 minutos. */
export const ESPERAS_REINTENTO_MS = [60_000, 5 * 60_000, 15 * 60_000];
/** Máximo de recordatorios por paciente y día (R4, Ley 2300). */
export const MAX_POR_DIA = 2;

type Db = ReturnType<typeof getDb>;

/**
 * PURA. Un payload por botón de respuesta rápida, en el orden de la guía
 * (Confirmo, Cancelar, Cambiar hora). Meta rechaza el envío si se mandan
 * parámetros para botones que la plantilla no tiene: sin botones, no va
 * ninguno (el paciente contesta con texto y lo atiende el agente).
 */
export function payloadsParaBotones(reminderId: string, botones: number): string[] | undefined {
  const todos = [`rc:${reminderId}:confirmar`, `rc:${reminderId}:cancelar`, `rc:${reminderId}:cambiar`];
  const n = Math.max(0, Math.min(botones, todos.length));
  return n === 0 ? undefined : todos.slice(0, n);
}

async function botonesDePlantilla(org: string, templateId: string): Promise<number> {
  const [t] = await getDb()
    .select({ n: schema.template.quickReplies })
    .from(schema.template)
    .where(scoped(schema.template.organizationId, org, eq(schema.template.id, templateId)))
    .limit(1);
  return t?.n ?? 0;
}

function tiposActivos(cfg: { send24h: boolean; send2h: boolean }): TipoRecordatorio[] {
  return [...(cfg.send24h ? (["24h"] as const) : []), ...(cfg.send2h ? (["2h"] as const) : [])];
}

/**
 * Deja los recordatorios de UNA organización como deben estar. Devuelve
 * cuántos programó, reprogramó y anuló (para logs y pruebas).
 */
export async function reconciliar(org: string, now = new Date()): Promise<{ programados: number; anulados: number }> {
  const db = getDb();
  const cfg = await leerConfig(org);
  let programados = 0;
  let anulados = 0;

  // 1. Pendientes que ya no deben salir: cita cancelada/realizada/no_show,
  //    de prueba, paciente dado de baja, recordatorios apagados o tipo apagado.
  const pendientes = await db
    .select({
      id: schema.bookingReminder.id,
      kind: schema.bookingReminder.kind,
      dueAt: schema.bookingReminder.dueAt,
      bookingId: schema.bookingReminder.bookingId,
      status: schema.booking.status,
      isTest: schema.booking.isTest,
      scheduledAt: schema.booking.scheduledAt,
      optOut: schema.contact.reminderOptOutAt,
    })
    .from(schema.bookingReminder)
    .innerJoin(schema.booking, eq(schema.booking.id, schema.bookingReminder.bookingId))
    .leftJoin(schema.contact, eq(schema.contact.id, schema.booking.contactId))
    .where(scoped(schema.bookingReminder.organizationId, org, eq(schema.bookingReminder.status, "pendiente")));

  const tipos = cfg.enabled && cfg.templateId ? tiposActivos(cfg) : [];
  for (const p of pendientes) {
    if (p.status !== "agendada" || p.isTest || p.optOut || !tipos.includes(p.kind)) {
      await db
        .update(schema.bookingReminder)
        .set({ status: "anulado", updatedAt: now })
        .where(and(eq(schema.bookingReminder.id, p.id), eq(schema.bookingReminder.status, "pendiente")));
      anulados++;
    }
  }
  if (tipos.length === 0) return { programados, anulados };

  // 2. Citas próximas: programar o reprogramar según su hora actual.
  const { timezone } = await getSettings(org);
  const citas = await db
    .select({ id: schema.booking.id, scheduledAt: schema.booking.scheduledAt })
    .from(schema.booking)
    .leftJoin(schema.contact, eq(schema.contact.id, schema.booking.contactId))
    .where(
      scoped(
        schema.booking.organizationId,
        org,
        eq(schema.booking.kind, "session"),
        eq(schema.booking.status, "agendada"),
        eq(schema.booking.isTest, false),
        isNull(schema.contact.reminderOptOutAt),
        gte(schema.booking.scheduledAt, now),
        lte(schema.booking.scheduledAt, new Date(now.getTime() + HORIZONTE_MS))
      )
    );
  if (citas.length === 0) return { programados, anulados };

  const existentes = await db
    .select()
    .from(schema.bookingReminder)
    .where(
      scoped(
        schema.bookingReminder.organizationId,
        org,
        inArray(
          schema.bookingReminder.bookingId,
          citas.map((c) => c.id)
        )
      )
    );

  for (const c of citas) {
    for (const p of planDeRecordatorios({ inicioCita: c.scheduledAt, now, tz: timezone, tipos })) {
      const ya = existentes.find((e) => e.bookingId === c.id && e.kind === p.kind);
      if (ya && ya.status !== "pendiente" && ya.status !== "anulado" && ya.status !== "omitido") continue; // enviado/enviando/fallido: no se toca
      // Uno pendiente que ya venció se deja: re-planearlo «desde ahora» lo
      // daría por pasado y se perdería solo porque el barrido llegó tarde
      // (reinicio, caída). Al enviarlo se re-valida todo.
      if (ya?.status === "pendiente" && ya.dueAt.getTime() <= now.getTime()) continue;
      // Uno que está en reintentos (falló y espera 1, 5 o 15 min) tampoco se
      // re-planea: hacerlo le devolvería la hora ideal y le borraría los
      // intentos, y nunca llegaría a «fallido» ni a avisar al equipo. Si la
      // cita se cancela, el paso 1 lo anula igual; al enviar se re-valida.
      if (ya?.status === "pendiente" && ya.attempts > 0) continue;
      const status = p.dueAt ? "pendiente" : "omitido";
      const dueAt = p.dueAt ?? c.scheduledAt;
      if (ya && ya.status === status && ya.dueAt.getTime() === dueAt.getTime()) continue;
      await db
        .insert(schema.bookingReminder)
        .values({ id: newId("bookingReminder"), organizationId: org, bookingId: c.id, kind: p.kind, dueAt, status })
        .onConflictDoUpdate({
          target: [schema.bookingReminder.bookingId, schema.bookingReminder.kind],
          set: { dueAt, status, attempts: 0, lastError: null, updatedAt: now },
          // Solo se reescribe lo que no salió: un enviado nunca vuelve a pendiente.
          setWhere: sql`${schema.bookingReminder.status} in ('pendiente','anulado','omitido')`,
        });
      if (status === "pendiente") programados++;
    }
  }
  return { programados, anulados };
}

/**
 * Toma los recordatorios vencidos con lease (FOR UPDATE SKIP LOCKED): dos
 * procesos a la vez nunca toman el mismo (R5). Un lease vencido (proceso que
 * murió a mitad) se retoma.
 */
async function tomarVencidos(db: Db, now: Date) {
  // Instantes como texto ISO con zona, convertidos explícitamente a UTC: las
  // columnas son `timestamp` sin zona en UTC (invariante del repo).
  const t = (d: Date) => sql`(${d.toISOString()}::timestamptz at time zone 'UTC')`;
  const res = await db.execute<{ id: string; organization_id: string }>(sql`
    update booking_reminder set status = 'enviando', lease_until = ${t(new Date(now.getTime() + LEASE_MS))}, updated_at = ${t(now)}
    where id in (
      select id from booking_reminder
      where (status = 'pendiente' and due_at <= ${t(now)})
         or (status = 'enviando' and lease_until < ${t(now)})
      order by due_at
      limit ${POR_TANDA}
      for update skip locked
    )
    returning id, organization_id`);
  return [...res] as { id: string; organization_id: string }[];
}

export type Resultado = "enviado" | "anulado" | "omitido" | "reintento" | "fallido";

/** Envía UN recordatorio ya tomado. Nunca lanza: el resultado queda en la fila. */
export async function enviarUno(reminderId: string, org: string, now = new Date()): Promise<Resultado> {
  const db = getDb();
  const [r] = await db
    .select({
      rem: schema.bookingReminder,
      booking: schema.booking,
      contact: schema.contact,
    })
    .from(schema.bookingReminder)
    .innerJoin(schema.booking, eq(schema.booking.id, schema.bookingReminder.bookingId))
    .leftJoin(schema.contact, eq(schema.contact.id, schema.booking.contactId))
    .where(scoped(schema.bookingReminder.organizationId, org, eq(schema.bookingReminder.id, reminderId)))
    .limit(1);
  if (!r) return "anulado";
  const marcar = (set: Partial<typeof schema.bookingReminder.$inferInsert>) =>
    db
      .update(schema.bookingReminder)
      .set({ ...set, leaseUntil: null, updatedAt: now })
      .where(eq(schema.bookingReminder.id, reminderId));

  const cfg = await leerConfig(org);
  const b = r.booking;
  // Re-validación al enviar (R1, R8, R10, R11).
  if (!cfg.enabled || !cfg.templateId || b.status !== "agendada" || b.isTest || !r.contact || r.contact.reminderOptOutAt) {
    await marcar({ status: "anulado" });
    return "anulado";
  }
  if (b.scheduledAt.getTime() - now.getTime() < MARGEN_ANTES_DE_CITA_MS) {
    await marcar({ status: "omitido", lastError: "faltan menos de 30 minutos para la cita" });
    return "omitido";
  }

  const { timezone } = await getSettings(org);
  // Un envío atrasado (el servidor estuvo caído) no sale fuera del horario
  // de la Ley 2300: se omite antes que incumplir.
  if (!dentroDeVentana(now, timezone)) {
    await marcar({ status: "omitido", lastError: "fuera del horario permitido (Ley 2300)" });
    return "omitido";
  }
  // R4 — máximo por paciente y día (en la zona del negocio).
  const hoy = dayIsoInTz(now, timezone);
  const enviadosHoy = await db
    .select({ sentAt: schema.bookingReminder.sentAt })
    .from(schema.bookingReminder)
    .innerJoin(schema.booking, eq(schema.booking.id, schema.bookingReminder.bookingId))
    .where(
      scoped(
        schema.bookingReminder.organizationId,
        org,
        eq(schema.booking.contactId, r.contact.id),
        eq(schema.bookingReminder.status, "enviado"),
        gte(schema.bookingReminder.sentAt, new Date(now.getTime() - 26 * 3_600_000))
      )
    );
  if (enviadosHoy.filter((e) => e.sentAt && dayIsoInTz(e.sentAt, timezone) === hoy).length >= MAX_POR_DIA) {
    await marcar({ status: "omitido", lastError: "máximo de recordatorios del día" });
    return "omitido";
  }

  const conversation = await getOrCreateConversation(org, r.contact.id);
  const servicio = b.serviceId
    ? ((
        await db
          .select({ name: schema.service.name })
          .from(schema.service)
          .where(and(eq(schema.service.id, b.serviceId), eq(schema.service.organizationId, org)))
          .limit(1)
      )[0]?.name ?? "tu cita")
    : "tu cita";
  const cuando = `${dayLabelInTz(b.scheduledAt.toISOString(), timezone, now)} a las ${timeInTz(b.scheduledAt.toISOString(), timezone)}`;
  const nombre = (r.contact.name ?? "").trim().split(/\s+/)[0] || "hola";

  try {
    await sendTemplate({
      organizationId: org,
      conversationId: conversation.id,
      templateId: cfg.templateId,
      variables: [nombre, servicio, cuando],
      buttonPayloads: payloadsParaBotones(reminderId, await botonesDePlantilla(org, cfg.templateId)),
    });
    await marcar({ status: "enviado", sentAt: now, lastError: null, attempts: r.rem.attempts + 1 });
    return "enviado";
  } catch (err) {
    const intento = r.rem.attempts + 1;
    const motivo = err instanceof Error ? err.message.slice(0, 300) : String(err);
    if (intento < ESPERAS_REINTENTO_MS.length + 1) {
      await marcar({
        status: "pendiente",
        attempts: intento,
        lastError: motivo,
        dueAt: new Date(now.getTime() + ESPERAS_REINTENTO_MS[intento - 1]!),
      });
      return "reintento";
    }
    await marcar({ status: "fallido", attempts: intento, lastError: motivo });
    // R9 — el equipo lo ve en la conversación.
    await crearNotaDelSistema(
      org,
      conversation.id,
      `⚠ No se pudo enviar el recordatorio (${r.rem.kind}) de la cita del ${cuando}: ${motivo}. Confírmala por otro medio.`
    ).catch(() => {});
    return "fallido";
  }
}

/** Un barrido completo: reconciliar cada organización con recordatorios y enviar lo vencido. */
export async function barrido(now = new Date()): Promise<{ enviados: number }> {
  const db = getDb();
  const orgs = await db
    .select({ org: schema.reminderSettings.organizationId })
    .from(schema.reminderSettings)
    .where(eq(schema.reminderSettings.enabled, true));
  for (const { org } of orgs) {
    await reconciliar(org, now).catch((err) => console.error(`[recordatorios] reconciliar ${org}:`, err));
  }
  let enviados = 0;
  for (;;) {
    const lote = await tomarVencidos(db, now);
    if (lote.length === 0) break;
    for (const t of lote) {
      if ((await enviarUno(t.id, t.organization_id, now)) === "enviado") enviados++;
    }
    if (lote.length < POR_TANDA) break;
  }
  return { enviados };
}

// Para pruebas: citas próximas de una organización con su estado de recordatorios.
export async function recordatoriosDeCita(org: string, bookingId: string) {
  return getDb()
    .select()
    .from(schema.bookingReminder)
    .where(scoped(schema.bookingReminder.organizationId, org, eq(schema.bookingReminder.bookingId, bookingId)))
    .orderBy(schema.bookingReminder.kind);
}

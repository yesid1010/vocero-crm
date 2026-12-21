import { and, desc, eq, gte, inArray } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { dayLabelInTz, timeInTz } from "@/lib/time/slots";
import { cancelBooking } from "@/server/agenda/service";
import { getSettings } from "@/server/agenda/settings";
import { despachoActivo } from "@/server/brains/config";
import { publish } from "@/server/events/bus";
import { sendText } from "@/server/inbox/send";
import { recordatoriosEnabled } from "@/server/recordatorios/flag";
import { esTextoDeBaja, marcarBaja, normalizar } from "@/server/recordatorios/baja";
import { crearNotaDelSistema } from "@/server/recordatorios/notas";
import { confirmarCita } from "@/server/recordatorios/settings";

/**
 * fork: 103 — F3-08. Lo que pasa cuando el paciente toca un botón del
 * recordatorio. El botón trae el payload `rc:<recordatorio>:<acción>` que se
 * puso al enviar (R6), así que se sabe EXACTAMENTE a qué cita responde.
 *
 *  - confirmar → `confirmed_at` y «¡Listo, te esperamos!» (la respuesta del
 *    paciente abrió la ventana de 24 h: este mensaje no se cobra).
 *  - cancelar  → cancela la cita, libera el hueco y avisa al equipo (D4).
 *  - cambiar   → lo atiende el agente (D3): el mensaje le llega como siempre.
 *                Sin agente activo, pasa a la recepción.
 *
 * También resuelve la baja por texto (F3-09, R8) y el rótulo de un botón que
 * llega sin payload (R6).
 *
 * Confirmar y cancelar los contesta el CRM, así que ese mensaje NO despierta
 * al agente (no contestarían dos). Una respuesta a una cita que ya no está
 * agendada no hace nada especial: entra al agente o a la bandeja (R7).
 */

export type Accion = "confirmar" | "cancelar" | "cambiar";
const ACCIONES = new Set<Accion>(["confirmar", "cancelar", "cambiar"]);

/** PURA: `rc:<id>:<acción>` → partes, o null si no es de un recordatorio. */
export function leerPayload(payload: unknown): { reminderId: string; accion: Accion } | null {
  if (typeof payload !== "string") return null;
  const m = /^rc:([A-Za-z0-9_-]{1,64}):(confirmar|cancelar|cambiar)$/.exec(payload.trim());
  if (!m || !ACCIONES.has(m[2] as Accion)) return null;
  return { reminderId: m[1]!, accion: m[2] as Accion };
}

export type RespuestaPreparada =
  | {
      accion: Accion;
      bookingId: string;
      contactId: string;
      scheduledAt: Date;
      /** Si el CRM contesta solo (confirmar/cancelar): el agente no se despierta. */
      callarAlAgente: boolean;
    }
  | { accion: "baja"; contactId: string; callarAlAgente: true };

/**
 * R6 — el rótulo del botón sin payload (algunos clientes de WhatsApp no lo
 * mandan) se resuelve contra el último recordatorio ENVIADO a ese paciente
 * en las últimas 48 h. Solo en mensajes de tipo botón: un «cancelar» escrito
 * a mano es conversación y lo atiende el agente o la recepción.
 */
const ROTULOS: Record<string, Accion> = {
  confirmo: "confirmar",
  confirmar: "confirmar",
  cancelar: "cancelar",
  "cambiar hora": "cambiar",
  cambiar: "cambiar",
};
const VENTANA_ROTULO_MS = 48 * 3_600_000;

type MensajeEntrante = {
  type?: string;
  button?: { payload?: unknown; text?: unknown };
  text?: { body?: unknown };
};

async function citaDelRecordatorio(organizationId: string, reminderId: string) {
  const [r] = await getDb()
    .select({
      bookingId: schema.booking.id,
      status: schema.booking.status,
      contactId: schema.booking.contactId,
      scheduledAt: schema.booking.scheduledAt,
    })
    .from(schema.bookingReminder)
    .innerJoin(schema.booking, eq(schema.booking.id, schema.bookingReminder.bookingId))
    .where(scoped(schema.bookingReminder.organizationId, organizationId, eq(schema.bookingReminder.id, reminderId)))
    .limit(1);
  return r ?? null;
}

async function contactoPorIdentidad(organizationId: string, identity: string) {
  const [c] = await getDb()
    .select({ id: schema.contact.id, optOutAt: schema.contact.reminderOptOutAt })
    .from(schema.contact)
    .where(scoped(schema.contact.organizationId, organizationId, eq(schema.contact.waIdentity, identity)))
    .limit(1);
  return c ?? null;
}

async function ultimoEnviadoA(organizationId: string, contactId: string, now: Date) {
  const db = getDb();
  const [r] = await db
    .select({ id: schema.bookingReminder.id })
    .from(schema.bookingReminder)
    .where(
      scoped(
        schema.bookingReminder.organizationId,
        organizationId,
        eq(schema.bookingReminder.status, "enviado"),
        gte(schema.bookingReminder.sentAt, new Date(now.getTime() - VENTANA_ROTULO_MS)),
        inArray(
          schema.bookingReminder.bookingId,
          db
            .select({ id: schema.booking.id })
            .from(schema.booking)
            .where(scoped(schema.booking.organizationId, organizationId, eq(schema.booking.contactId, contactId)))
        )
      )
    )
    .orderBy(desc(schema.bookingReminder.sentAt))
    .limit(1);
  return r?.id ?? null;
}

/**
 * Resuelve el mensaje ANTES de guardarlo: hay que saber si el agente debe
 * despertarse. null = no es nuestro (sigue el camino normal): no es un botón
 * de recordatorio, su cita ya no está agendada (R7) o no es una baja.
 */
export async function prepararRespuestaDeBoton(
  organizationId: string,
  msg: MensajeEntrante,
  quien?: { identity: string },
  now = new Date()
): Promise<RespuestaPreparada | null> {
  if (!recordatoriosEnabled()) return null;
  const textoLibre = msg.type === "text" && typeof msg.text?.body === "string" ? msg.text.body : null;
  const rotulo =
    msg.type === "button"
      ? typeof msg.button?.text === "string"
        ? msg.button.text
        : typeof msg.button?.payload === "string"
          ? msg.button.payload
          : null
      : null;

  // 1. El payload que pusimos al enviar: sabemos exactamente qué cita es.
  let leido = msg.type === "button" ? leerPayload(msg.button?.payload) : null;

  if (!leido) {
    if (!quien) return null;
    // 2. Baja (R8): texto exacto o un botón «No quiero recordatorios».
    if (esTextoDeBaja(textoLibre) || esTextoDeBaja(rotulo)) {
      const c = await contactoPorIdentidad(organizationId, quien.identity);
      // Ya dado de baja: no hay nada que hacer, que lo vea el equipo/agente.
      if (!c || c.optOutAt) return null;
      return { accion: "baja", contactId: c.id, callarAlAgente: true };
    }
    // 3. Rótulo de botón sin payload → último recordatorio enviado (R6).
    const accion = rotulo ? ROTULOS[normalizar(rotulo)] : undefined;
    if (!accion) return null;
    const c = await contactoPorIdentidad(organizationId, quien.identity);
    if (!c) return null;
    const reminderId = await ultimoEnviadoA(organizationId, c.id, now);
    if (!reminderId) return null;
    leido = { reminderId, accion };
  }

  const r = await citaDelRecordatorio(organizationId, leido.reminderId);
  if (!r || r.status !== "agendada" || !r.contactId) return null;
  return {
    accion: leido.accion,
    bookingId: r.bookingId,
    contactId: r.contactId,
    scheduledAt: r.scheduledAt,
    callarAlAgente: leido.accion !== "cambiar",
  };
}

async function conversacionDe(organizationId: string, contactId: string) {
  const [c] = await getDb()
    .select({ id: schema.conversation.id, aiEnabled: schema.conversation.aiEnabled, handoffAt: schema.conversation.handoffAt })
    .from(schema.conversation)
    .where(
      scoped(
        schema.conversation.organizationId,
        organizationId,
        eq(schema.conversation.contactId, contactId),
        eq(schema.conversation.channel, "whatsapp")
      )
    )
    .orderBy(desc(schema.conversation.lastMessageAt))
    .limit(1);
  return c ?? null;
}

/** Aplica la acción. Nunca lanza hacia el webhook: los fallos se registran. */
export async function aplicarRespuestaDeBoton(organizationId: string, r: RespuestaPreparada): Promise<void> {
  const conv = await conversacionDe(organizationId, r.contactId);
  if (!conv) return;

  if (r.accion === "baja") {
    const { cambio } = await marcarBaja(organizationId, r.contactId, true);
    if (!cambio) return;
    await sendText({
      organizationId,
      conversationId: conv.id,
      text: "Listo, no te enviaremos más recordatorios de tus citas. Si cambias de opinión, escríbenos por aquí.",
    });
    await crearNotaDelSistema(organizationId, conv.id, "El paciente pidió no recibir recordatorios. Se puede revertir desde el panel del contacto.");
    return;
  }

  const { timezone } = await getSettings(organizationId);
  const cuando = `${dayLabelInTz(r.scheduledAt.toISOString(), timezone)} a las ${timeInTz(r.scheduledAt.toISOString(), timezone)}`;

  if (r.accion === "confirmar") {
    const { nueva } = await confirmarCita(organizationId, r.bookingId, "paciente");
    // Un webhook repetido o un segundo toque no manda otro «¡Listo!».
    if (!nueva) return;
    publish(organizationId, { type: "booking.updated", data: { bookingId: r.bookingId } });
    await sendText({ organizationId, conversationId: conv.id, text: `¡Listo! Quedó confirmada tu cita del ${cuando}. Te esperamos.` });
    return;
  }

  if (r.accion === "cancelar") {
    await cancelBooking({ organizationId, bookingId: r.bookingId });
    await sendText({
      organizationId,
      conversationId: conv.id,
      text: `Listo, cancelamos tu cita del ${cuando}. Si quieres agendar otra, escríbenos por aquí.`,
    });
    await crearNotaDelSistema(organizationId, conv.id, `El paciente canceló por el recordatorio su cita del ${cuando}. El hueco quedó libre.`);
    return;
  }

  // cambiar: si hay agente que lo atienda, el mensaje ya le llegó.
  if (despachoActivo() && conv.aiEnabled && !conv.handoffAt) return;
  const ahora = new Date();
  const [pasada] = await getDb()
    .update(schema.conversation)
    .set({ aiEnabled: false, handoffAt: ahora, handoffReason: "cliente", updatedAt: ahora })
    .where(and(eq(schema.conversation.id, conv.id), eq(schema.conversation.organizationId, organizationId)))
    .returning({ id: schema.conversation.id });
  if (pasada) {
    publish(organizationId, { type: "conversation.updated", data: { conversation: { id: conv.id, handoffReason: "cliente" } } });
  }
  await crearNotaDelSistema(organizationId, conv.id, `El paciente quiere cambiar la hora de su cita del ${cuando}. Escríbele para reagendar.`);
}

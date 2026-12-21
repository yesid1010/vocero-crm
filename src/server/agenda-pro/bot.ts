import { and, asc, eq, gte } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { addDaysISO, todayInTz } from "@/lib/time/slots";
import { clearOffers, findOffered, getOffers, replaceOffers, type OfferedSlot } from "@/server/agenda/offers";
import { BookingError, type BookingResult } from "@/server/agenda/service";
import { getSettings } from "@/server/agenda/settings";
import { armarHuecos, daysWithAgenda } from "@/server/agenda/spread";
import { candidatosDelDiaPro, disponibilidadPro, moverPro, reservarPro } from "@/server/agenda-pro/reservas";

/**
 * fork: 102 — F2-09. La agenda multiprofesional vista por quien conduce la
 * conversación (`/api/bot/availability` y `/api/bot/bookings`).
 *
 * Mismo contrato que la agenda simple —mismo reparto por días, mismo `query`,
 * misma oferta registrada, mismos códigos— más tres cosas:
 *  - `serviceId`: la duración sale del servicio. Sin él se usa el servicio
 *    por defecto de la clínica; si no hay, 422 `service_required` con la
 *    lista de servicios para que el agente pregunte qué necesita el paciente.
 *  - `professionalId` opcional (D2). Sin él, cada hora trae el profesional que
 *    asigna el reparto R6.
 *  - Cada hueco trae `professionalId` y `professionalName`. Si el agente le
 *    nombra el profesional al paciente, debe mandar ese `professionalId` al
 *    reservar para que la cita quede con ESE profesional.
 */

export class ServicioRequerido extends Error {
  constructor(public services: { id: string; name: string; durationMinutes: number }[]) {
    super("En agenda multiprofesional hay que indicar serviceId");
  }
}

export async function serviciosActivos(organizationId: string) {
  return getDb()
    .select({
      id: schema.service.id,
      name: schema.service.name,
      durationMinutes: schema.service.durationMinutes,
    })
    .from(schema.service)
    .where(scoped(schema.service.organizationId, organizationId, eq(schema.service.active, true)))
    .orderBy(asc(schema.service.name));
}

/**
 * El servicio de la consulta: el que mandó el agente o, si no mandó ninguno,
 * el servicio POR DEFECTO de la clínica (F2-10, p. ej. "Valoración"). Así un
 * cerebro que todavía no conoce servicios sigue agendando. Sin servicio por
 * defecto activo: 422 `service_required` con la lista para preguntar.
 */
async function exigirServicio(organizationId: string, serviceId: string | null | undefined): Promise<string> {
  if (serviceId) return serviceId;
  const [porDefecto] = await getDb()
    .select({ id: schema.service.id })
    .from(schema.service)
    .where(
      scoped(
        schema.service.organizationId,
        organizationId,
        eq(schema.service.isDefault, true),
        eq(schema.service.active, true)
      )
    )
    .limit(1);
  if (porDefecto) return porDefecto.id;
  throw new ServicioRequerido(await serviciosActivos(organizationId));
}

export type ConsultaBot = {
  organizationId: string;
  conversationId: string;
  serviceId?: string | null;
  professionalId?: string | null;
  date: string | null;
  limit: number;
  perDay: number;
  days: number;
  now?: Date;
};

export async function huecosParaBot(q: ConsultaBot) {
  const serviceId = await exigirServicio(q.organizationId, q.serviceId);
  const settings = await getSettings(q.organizationId);
  const now = q.now ?? new Date();
  const hoy = todayInTz(now, settings.timezone);
  const dentro = !q.date || (q.date >= hoy && q.date <= addDaysISO(hoy, settings.maxDaysAhead));
  const base = { organizationId: q.organizationId, serviceId, professionalId: q.professionalId ?? null, now };

  const huecos = dentro
    ? await disponibilidadPro({ ...base, ...(q.date ? { desde: q.date, hasta: q.date } : {}) })
    : [];
  const porInicio = new Map(huecos.map((h) => [h.startUtc, h]));

  const { slots, query } = armarHuecos({
    todos: huecos.map((h) => ({ startUtc: h.startUtc, endUtc: h.endUtc, label: h.label })),
    timezone: settings.timezone,
    now,
    maxDaysAhead: settings.maxDaysAhead,
    limit: q.limit,
    perDay: q.perDay,
    days: q.days,
    date: q.date,
    candidatosDelDia: q.date && dentro ? await candidatosDelDiaPro({ ...base, dia: q.date }) : 0,
  });

  // Misma regla que la agenda simple: una consulta por día vacía no borra lo
  // ya ofrecido.
  if (!q.date || slots.length > 0) {
    await replaceOffers(
      q.organizationId,
      q.conversationId,
      slots.map((s) => ({
        startUtc: s.startUtc,
        label: s.label,
        serviceId,
        professionalId: porInicio.get(s.startUtc)?.professionalId,
      }))
    );
  }

  return {
    slots: slots.map((s) => {
      const h = porInicio.get(s.startUtc);
      return {
        startUtc: s.startUtc,
        endUtc: s.endUtc,
        label: s.label,
        dayIso: s.dayIso,
        dayLabel: s.dayLabel,
        time: s.time,
        professionalId: h?.professionalId ?? null,
        professionalName: h?.professionalName ?? null,
        // Misma forma que Vocero Cloud (`agenda.name`): Nea ya la lee para
        // decir «con quién» en cada horario.
        agenda: h ? { id: h.professionalId, name: h.professionalName } : null,
      };
    }),
    diasConAgenda: daysWithAgenda(slots),
    query,
  };
}

export async function reservarParaBot(input: {
  organizationId: string;
  conversationId: string;
  startUtc: string;
  serviceId?: string | null;
  professionalId?: string | null;
  notes?: string | null;
}): Promise<BookingResult> {
  // F2-10b — lo que se ofreció manda: si el cerebro no repite servicio o
  // profesional, se toman de la oferta registrada para ese instante.
  const oferta = await ofertaDe(input.organizationId, input.conversationId, input.startUtc);
  const serviceId = await exigirServicio(input.organizationId, input.serviceId ?? oferta?.serviceId);
  return reservarPro({
    organizationId: input.organizationId,
    conversationId: input.conversationId,
    startUtc: input.startUtc,
    serviceId,
    professionalId: input.professionalId ?? oferta?.professionalId ?? null,
    notes: input.notes ?? null,
    source: "ai",
    // La regla innegociable: el agente solo reserva lo que ya ofreció.
    requireOffer: true,
  });
}

/**
 * Mover la próxima cita activa del contacto de la conversación, a un instante
 * que se le OFRECIÓ (misma regla que crear). Conserva profesional salvo que
 * el agente mande otro.
 */
export async function moverParaBot(input: {
  organizationId: string;
  conversationId: string;
  startUtc: string;
  professionalId?: string | null;
  now?: Date;
}): Promise<BookingResult> {
  const db = getDb();
  const org = input.organizationId;
  const now = input.now ?? new Date();
  const [conv] = await db
    .select({ contactId: schema.conversation.contactId })
    .from(schema.conversation)
    .where(scoped(schema.conversation.organizationId, org, eq(schema.conversation.id, input.conversationId)))
    .limit(1);
  if (!conv) throw new BookingError("not_found", "Conversación no encontrada");

  const ofertas = await getOffers(org, input.conversationId);
  if (!findOffered(ofertas, input.startUtc)) {
    throw new BookingError("slot_not_offered", "Ese horario no se ofreció en esta conversación", ofertas);
  }

  const [cita] = await db
    .select({ id: schema.booking.id })
    .from(schema.booking)
    .where(
      scoped(
        schema.booking.organizationId,
        org,
        and(
          eq(schema.booking.contactId, conv.contactId),
          eq(schema.booking.kind, "session"),
          eq(schema.booking.status, "agendada"),
          gte(schema.booking.scheduledAt, now)
        )
      )
    )
    .orderBy(asc(schema.booking.scheduledAt))
    .limit(1);
  if (!cita) throw new BookingError("not_found", "No hay una cita activa que mover");

  const ofrecida = findOffered(ofertas, input.startUtc);
  const r = await moverPro({
    organizationId: org,
    bookingId: cita.id,
    startUtc: input.startUtc,
    professionalId: input.professionalId ?? ofrecida?.professionalId ?? null,
    now: input.now,
  });
  await clearOffers(org, input.conversationId).catch(() => {});
  return r;
}

async function ofertaDe(org: string, conversationId: string, startUtc: string): Promise<OfferedSlot | null> {
  return findOffered(await getOffers(org, conversationId), startUtc);
}

/** 422 con la lista de servicios: el agente pregunta y vuelve a intentar. */
export function servicioRequeridoResponse(err: ServicioRequerido): Response {
  return Response.json(
    { error: { code: "service_required", message: err.message }, services: err.services },
    { status: 422 }
  );
}

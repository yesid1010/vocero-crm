import { and, eq, gte, inArray, lt, lte, max, ne } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { addDaysISO, dayIsoInTz, todayInTz, zonedWallClockToUtc } from "@/lib/time/slots";
import { publish } from "@/server/events/bus";
import { clearOffers, findOffered, getOffers, replaceOffers, sameInstant, type OfferedSlot } from "@/server/agenda/offers";
import { advanceLeadStage, BookingError, cancelBooking, type BookingResult } from "@/server/agenda/service";
import { getSettings, type CalendarSettings, type WeeklyHours } from "@/server/agenda/settings";
import {
  calcularHuecos,
  elegirProfesional,
  huecosSinPreferencia,
  type CargaProfesional,
  type EntradaDisponibilidad,
  type HuecoPro,
  type Ocupado,
  type ServicioDisp,
} from "@/server/agenda-pro/disponibilidad";
import { pgErrorCode } from "@/server/agenda-pro/pg-errors";

/**
 * fork: 102 — F2-07. Reservar, mover y cancelar en la agenda multiprofesional.
 *
 * Mismas dos reglas innegociables que la agenda simple (spec 015):
 *  1. El agente solo reserva un instante que se ofreció a ESA conversación.
 *  2. Se re-valida al confirmar y la BASE cierra la carrera (EXCLUDE, 23P01).
 *     Si se ocupó, `slot_taken` con alternativas frescas y no se crea nada.
 *
 * Diferencia clave: un choque de la base no siempre significa "no hay": puede
 * haberse ocupado el sillón elegido pero quedar otro (u otro profesional, si el
 * paciente no pidió a nadie). Por eso se recalcula y se reintenta, con tope.
 *
 * Las citas de consultorio son presenciales: no hablan con conectores de
 * reunión (Zoom/Google). `connector` queda null y cancelar no llama a nadie.
 */

/** D3: en modo multiprofesional las citas pueden empezar cada 15 minutos. */
export const GRANULARIDAD_PRO = 15;
const ALTERNATIVAS = 3;
const INTENTOS = 3;
const ACTIVAS = ["agendada", "realizada"] as const;

type Db = ReturnType<typeof getDb>;
type BookingRow = typeof schema.booking.$inferSelect;

export type ConsultaPro = {
  organizationId: string;
  serviceId: string;
  /** Si el paciente pidió a alguien (D2). Sin él, reparto R6. */
  professionalId?: string | null;
  /** Días de pared `YYYY-MM-DD`; por defecto hoy … hoy + maxDaysAhead. */
  desde?: string;
  hasta?: string;
  /** Reprogramar: la propia cita no se bloquea a sí misma. */
  excludeBookingId?: string;
  /** Reprogramar: duración y buffer CONGELADOS de la cita (R1), no los actuales del servicio. */
  servicioCongelado?: Pick<ServicioDisp, "durationMinutes" | "bufferMinutes">;
  /** Reprogramar: probar primero el sillón que ya tenía la cita. */
  preferirUnidad?: string | null;
  now?: Date;
};

type Contexto = {
  settings: CalendarSettings;
  entrada: EntradaDisponibilidad;
  carga: Map<string, CargaProfesional>;
};

async function cargarContexto(db: Db, q: ConsultaPro): Promise<Contexto> {
  const org = q.organizationId;
  const settings = await getSettings(org);
  const now = q.now ?? new Date();
  const tz = settings.timezone;
  const desde = q.desde ?? todayInTz(now, tz);
  const hasta = q.hasta ?? addDaysISO(desde, settings.maxDaysAhead);

  const [svc] = await db
    .select()
    .from(schema.service)
    .where(scoped(schema.service.organizationId, org, eq(schema.service.id, q.serviceId)))
    .limit(1);
  if (!svc) throw new BookingError("not_found", "Servicio no encontrado");
  if (!svc.active) throw new BookingError("invalid", "El servicio está desactivado");

  const pros = await db
    .select({
      id: schema.professional.id,
      name: schema.professional.name,
      weeklyHours: schema.professional.weeklyHours,
    })
    .from(schema.professional)
    .innerJoin(
      schema.professionalService,
      and(
        eq(schema.professionalService.professionalId, schema.professional.id),
        eq(schema.professionalService.organizationId, schema.professional.organizationId)
      )
    )
    .where(
      scoped(
        schema.professional.organizationId,
        org,
        eq(schema.professionalService.serviceId, svc.id),
        eq(schema.professional.active, true),
        q.professionalId ? eq(schema.professional.id, q.professionalId) : undefined
      )
    )
    .orderBy(schema.professional.id);

  if (q.professionalId && pros.length === 0) {
    throw new BookingError("invalid", "Ese profesional no presta este servicio o no está activo");
  }

  let unidades: string[] = [];
  if (svc.requiresRoom) {
    const permitidas = await db
      .select({ roomId: schema.serviceRoom.roomId })
      .from(schema.serviceRoom)
      .where(scoped(schema.serviceRoom.organizationId, org, eq(schema.serviceRoom.serviceId, svc.id)));
    const activas = await db
      .select({ id: schema.room.id })
      .from(schema.room)
      .where(scoped(schema.room.organizationId, org, eq(schema.room.active, true)))
      .orderBy(schema.room.name, schema.room.id);
    const set = new Set(permitidas.map((p) => p.roomId));
    unidades = activas.map((r) => r.id).filter((id) => set.size === 0 || set.has(id));
    if (q.preferirUnidad && unidades.includes(q.preferirUnidad)) {
      unidades = [q.preferirUnidad, ...unidades.filter((u) => u !== q.preferirUnidad)];
    }
  }

  // Ventana de ocupado: un día de margen a cada lado cubre citas que cruzan
  // la medianoche UTC y la diferencia entre día de pared y día UTC.
  const desdeUtc = zonedWallClockToUtc(addDaysISO(desde, -1), "00:00", tz) ?? new Date(0);
  const hastaUtc =
    zonedWallClockToUtc(addDaysISO(hasta, 2), "00:00", tz) ?? new Date(now.getTime() + 86_400_000 * 62);

  const ocupados = await db
    .select({
      id: schema.booking.id,
      kind: schema.booking.kind,
      professionalId: schema.booking.professionalId,
      roomId: schema.booking.roomId,
      scheduledAt: schema.booking.scheduledAt,
      occupiedUntil: schema.booking.occupiedUntil,
    })
    .from(schema.booking)
    .where(
      scoped(
        schema.booking.organizationId,
        org,
        inArray(schema.booking.status, [...ACTIVAS]),
        eq(schema.booking.isTest, false),
        lt(schema.booking.scheduledAt, hastaUtc),
        gte(schema.booking.occupiedUntil, desdeUtc),
        q.excludeBookingId ? ne(schema.booking.id, q.excludeBookingId) : undefined
      )
    );

  const porPro = new Map<string, Ocupado[]>();
  const porUnidad = new Map<string, Ocupado[]>();
  const bloqueosClinica: Ocupado[] = [];
  const citasPorDia = new Map<string, Map<string, number>>();
  const push = (m: Map<string, Ocupado[]>, k: string, o: Ocupado) => m.set(k, [...(m.get(k) ?? []), o]);

  for (const b of ocupados) {
    const o: Ocupado = {
      startUtc: b.scheduledAt.toISOString(),
      endUtc: (b.occupiedUntil ?? b.scheduledAt).toISOString(),
    };
    if (b.professionalId) push(porPro, b.professionalId, o);
    if (b.roomId) push(porUnidad, b.roomId, o);
    if (b.kind === "block" && !b.professionalId && !b.roomId) bloqueosClinica.push(o);
    if (b.kind === "session" && b.professionalId) {
      const dia = dayIsoInTz(b.scheduledAt, tz);
      const m = citasPorDia.get(b.professionalId) ?? new Map<string, number>();
      m.set(dia, (m.get(dia) ?? 0) + 1);
      citasPorDia.set(b.professionalId, m);
    }
  }

  const ultimas =
    pros.length === 0
      ? []
      : await db
          .select({ professionalId: schema.booking.professionalId, ultima: max(schema.booking.occupiedUntil) })
          .from(schema.booking)
          .where(
            scoped(
              schema.booking.organizationId,
              org,
              inArray(schema.booking.professionalId, pros.map((p) => p.id)),
              eq(schema.booking.kind, "session"),
              inArray(schema.booking.status, [...ACTIVAS]),
              lte(schema.booking.occupiedUntil, now)
            )
          )
          .groupBy(schema.booking.professionalId);
  const ultimaPor = new Map(ultimas.map((u) => [u.professionalId!, u.ultima]));

  const carga = new Map<string, CargaProfesional>();
  for (const p of pros) {
    const u = ultimaPor.get(p.id);
    carga.set(p.id, {
      citasPorDia: citasPorDia.get(p.id) ?? new Map(),
      ultimaCitaUtc: u ? new Date(u).toISOString() : null,
    });
  }

  return {
    settings,
    carga,
    entrada: {
      clinica: {
        weeklyHours: settings.weeklyHours,
        timezone: tz,
        granularidadMinutos: GRANULARIDAD_PRO,
        minNoticeHours: settings.minNoticeHours,
      },
      servicio: {
        durationMinutes: q.servicioCongelado?.durationMinutes ?? svc.durationMinutes,
        bufferMinutes: q.servicioCongelado?.bufferMinutes ?? svc.bufferMinutes,
        requiresRoom: svc.requiresRoom,
      },
      profesionales: pros.map((p) => ({
        id: p.id,
        name: p.name,
        weeklyHours: (p.weeklyHours as WeeklyHours | null) ?? null,
      })),
      unidades,
      ocupadoPorProfesional: porPro,
      ocupadoPorUnidad: porUnidad,
      bloqueosClinica,
      desde,
      hasta,
      now,
    },
  };
}

/**
 * Huecos para ofrecer. Con profesional: todos los suyos. Sin profesional: uno
 * por hora, ya con el profesional que asigna R6 (lo que ve el paciente).
 */
export async function disponibilidadPro(q: ConsultaPro): Promise<HuecoPro[]> {
  const ctx = await cargarContexto(getDb(), q);
  const huecos = calcularHuecos(ctx.entrada);
  if (q.professionalId) return huecos;
  const tz = ctx.settings.timezone;
  return huecosSinPreferencia(huecos, ctx.carga, (iso) => dayIsoInTz(new Date(iso), tz));
}

/**
 * Cuántos inicios tendría el día si NADA estuviera ocupado (ni aviso mínimo):
 * distingue "ese día no se atiende" de "ese día está lleno" para el agente.
 */
export async function candidatosDelDiaPro(q: ConsultaPro & { dia: string }): Promise<number> {
  const ctx = await cargarContexto(getDb(), { ...q, desde: q.dia, hasta: q.dia });
  return calcularHuecos({
    ...ctx.entrada,
    clinica: { ...ctx.entrada.clinica, minNoticeHours: 0 },
    ocupadoPorProfesional: new Map(),
    ocupadoPorUnidad: new Map(),
    bloqueosClinica: [],
    now: new Date(0),
  }).length;
}

/** El hueco exacto de un instante, recalculado AHORA. null si ya no existe. */
async function huecoEn(
  db: Db,
  q: ConsultaPro & { startUtc: string }
): Promise<{ hueco: HuecoPro | null; ctx: Contexto }> {
  const settings = await getSettings(q.organizationId);
  const dia = dayIsoInTz(new Date(q.startUtc), settings.timezone);
  const ctx = await cargarContexto(db, { ...q, desde: dia, hasta: dia });
  const candidatos = calcularHuecos(ctx.entrada).filter((h) => sameInstant(h.startUtc, q.startUtc));
  return { hueco: elegirProfesional(candidatos, ctx.carga, dia), ctx };
}

async function alternativas(q: ConsultaPro, conversationId?: string | null): Promise<OfferedSlot[]> {
  let ofertas: OfferedSlot[] = [];
  try {
    ofertas = (await disponibilidadPro({ ...q, desde: undefined, hasta: undefined }))
      .slice(0, ALTERNATIVAS)
      // Con servicio y profesional: si el paciente acepta una alternativa, la
      // cita queda con lo que se le ofreció aunque el cerebro no lo repita.
      .map((h) => ({ startUtc: h.startUtc, label: h.label, serviceId: q.serviceId, professionalId: h.professionalId }));
  } catch (err) {
    console.warn(`[agenda-pro] no pude calcular alternativas: ${err}`);
    return [];
  }
  if (conversationId && ofertas.length > 0) {
    await replaceOffers(q.organizationId, conversationId, ofertas).catch((err) =>
      console.warn(`[agenda-pro] no pude registrar la nueva oferta: ${err}`)
    );
  }
  return ofertas;
}

/**
 * Se recalcula y se reintenta ante:
 *  - 23P01 (EXCLUDE) o 23505 (índice simple): el instante se ocupó.
 *  - 40P01 (deadlock): con reservas simultáneas que chocan, Postgres puede
 *    abortar a una por interbloqueo al verificar la EXCLUDE (visto en la prueba
 *    de 50 reservas a la vez). Es transitorio: reintentar da la respuesta real.
 *  - 40001 (serialization_failure): mismo caso si algún día se sube el
 *    aislamiento.
 */
const REINTENTABLES = new Set(["23P01", "23505", "40P01", "40001"]);
function esChoque(err: unknown): boolean {
  const c = pgErrorCode(err);
  return c !== null && REINTENTABLES.has(c);
}

export type ReservaProInput = {
  organizationId: string;
  serviceId: string;
  professionalId?: string | null;
  startUtc: string;
  source: "manual" | "ai";
  conversationId?: string | null;
  contactId?: string | null;
  notes?: string | null;
  /** true ⇒ el instante debe estar entre los ofrecidos a la conversación (agente). */
  requireOffer: boolean;
  now?: Date;
};

export async function reservarPro(input: ReservaProInput): Promise<BookingResult> {
  const db = getDb();
  const org = input.organizationId;
  if (Number.isNaN(Date.parse(input.startUtc))) throw new BookingError("invalid", "Instante inválido");

  let isTest = false;
  let contactId = input.contactId ?? null;
  if (input.conversationId) {
    const [conv] = await db
      .select({ contactId: schema.conversation.contactId, isTest: schema.conversation.isTest })
      .from(schema.conversation)
      .where(scoped(schema.conversation.organizationId, org, eq(schema.conversation.id, input.conversationId)))
      .limit(1);
    if (!conv) throw new BookingError("not_found", "Conversación no encontrada");
    isTest = conv.isTest;
    contactId = contactId ?? conv.contactId;
  }
  if (!contactId) throw new BookingError("invalid", "La cita necesita un contacto");
  const [contacto] = await db
    .select({ id: schema.contact.id })
    .from(schema.contact)
    .where(scoped(schema.contact.organizationId, org, eq(schema.contact.id, contactId)))
    .limit(1);
  if (!contacto) throw new BookingError("not_found", "Contacto no encontrado");

  if (input.requireOffer) {
    if (!input.conversationId) throw new BookingError("invalid", "Se necesita la conversación para validar la oferta");
    const ofertas = await getOffers(org, input.conversationId);
    if (!findOffered(ofertas, input.startUtc)) {
      throw new BookingError("slot_not_offered", "Ese horario no se ofreció en esta conversación", ofertas);
    }
  }

  const [lead] = await db
    .select({ id: schema.lead.id })
    .from(schema.lead)
    .where(scoped(schema.lead.organizationId, org, eq(schema.lead.contactId, contactId)))
    .limit(1);

  const consulta: ConsultaPro = {
    organizationId: org,
    serviceId: input.serviceId,
    professionalId: input.professionalId ?? null,
    now: input.now,
  };

  for (let intento = 1; intento <= INTENTOS; intento++) {
    const { hueco, ctx } = await huecoEn(db, { ...consulta, startUtc: input.startUtc });
    if (!hueco) {
      throw new BookingError(
        "slot_taken",
        "Ese horario ya no está disponible",
        await alternativas(consulta, input.conversationId)
      );
    }
    try {
      const [creada] = await db
        .insert(schema.booking)
        .values({
          id: newId("booking"),
          organizationId: org,
          kind: "session",
          source: input.source === "ai" ? "ai" : "manual",
          contactId,
          conversationId: input.conversationId ?? null,
          leadId: lead?.id ?? null,
          scheduledAt: new Date(hueco.startUtc),
          durationMinutes: ctx.entrada.servicio.durationMinutes,
          bufferMinutes: ctx.entrada.servicio.bufferMinutes,
          professionalId: hueco.professionalId,
          serviceId: input.serviceId,
          roomId: hueco.roomId,
          connector: null,
          isTest,
          notes: input.notes ?? null,
        })
        .returning();

      if (input.conversationId) {
        await clearOffers(org, input.conversationId).catch((err) =>
          console.warn(`[agenda-pro] no pude limpiar la oferta: ${err}`)
        );
      }
      await advanceLeadStage(org, contactId, input.source === "ai" ? "bot" : "dueno").catch((err) =>
        console.warn(`[agenda-pro] avance de etapa falló: ${err}`)
      );
      publish(org, { type: "booking.updated", data: { bookingId: creada!.id } });
      return { booking: creada!, meetingLink: null, linkPending: false, label: hueco.label };
    } catch (err) {
      // Otra reserva ganó el profesional o el sillón entre el cálculo y el
      // INSERT. Se recalcula: puede quedar otro sillón u otro profesional.
      if (!esChoque(err)) throw err;
    }
  }
  throw new BookingError(
    "slot_taken",
    "Ese horario acaba de ocuparse",
    await alternativas(consulta, input.conversationId)
  );
}

export type MoverProInput = {
  organizationId: string;
  bookingId: string;
  startUtc: string;
  /** Cambiar de profesional al mover. Sin él, se queda con el mismo. */
  professionalId?: string | null;
  now?: Date;
};

async function citaPropia(db: Db, org: string, id: string): Promise<BookingRow> {
  const [b] = await db
    .select()
    .from(schema.booking)
    .where(scoped(schema.booking.organizationId, org, eq(schema.booking.id, id)))
    .limit(1);
  if (!b) throw new BookingError("not_found", "Cita no encontrada");
  return b;
}

/**
 * Reprogramar. Un solo UPDATE: si la base lo rechaza, la cita queda EXACTAMENTE
 * como estaba (hora, profesional y sillón). Conserva duración y buffer con los
 * que nació (R1) aunque el servicio haya cambiado después.
 */
export async function moverPro(input: MoverProInput): Promise<BookingResult> {
  const db = getDb();
  const org = input.organizationId;
  if (Number.isNaN(Date.parse(input.startUtc))) throw new BookingError("invalid", "Instante inválido");
  const cita = await citaPropia(db, org, input.bookingId);
  if (cita.status === "cancelada") throw new BookingError("invalid", "La cita está cancelada");
  if (cita.kind !== "session" || !cita.serviceId) {
    throw new BookingError("invalid", "Esta cita no es de la agenda multiprofesional");
  }

  const consulta: ConsultaPro = {
    organizationId: org,
    serviceId: cita.serviceId,
    professionalId: input.professionalId ?? cita.professionalId,
    excludeBookingId: cita.id,
    servicioCongelado: { durationMinutes: cita.durationMinutes, bufferMinutes: cita.bufferMinutes },
    preferirUnidad: cita.roomId,
    now: input.now,
  };

  for (let intento = 1; intento <= INTENTOS; intento++) {
    const { hueco } = await huecoEn(db, { ...consulta, startUtc: input.startUtc });
    if (!hueco) {
      throw new BookingError("slot_taken", "Ese horario ya no está disponible", await alternativas(consulta));
    }
    // El motor ya probó primero el sillón actual (`preferirUnidad`): si sigue
    // libre a la nueva hora se conserva; si no, el siguiente libre.
    try {
      const [movida] = await db
        .update(schema.booking)
        .set({
          scheduledAt: new Date(hueco.startUtc),
          professionalId: hueco.professionalId,
          roomId: hueco.roomId,
          updatedAt: new Date(),
        })
        .where(and(eq(schema.booking.id, cita.id), eq(schema.booking.organizationId, org)))
        .returning();
      publish(org, { type: "booking.updated", data: { bookingId: cita.id } });
      return { booking: movida!, meetingLink: null, linkPending: false, label: hueco.label };
    } catch (err) {
      if (!esChoque(err)) throw err;
    }
  }
  throw new BookingError("slot_taken", "Ese horario acaba de ocuparse", await alternativas(consulta));
}

/** Cancelar es igual que en la agenda simple (libera el hueco; sin conector). */
export async function cancelarPro(input: { organizationId: string; bookingId: string }): Promise<void> {
  await cancelBooking(input);
}

import { and, eq, gte, inArray, lt } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { addDaysISO, zonedWallClockToUtc } from "@/lib/time/slots";
import { getSettings } from "@/server/agenda/settings";

/**
 * fork: 102 — F2-12. Las citas y bloqueos de un rango, con nombre de
 * profesional, servicio, unidad y contacto, para la vista por profesional.
 * Incluye canceladas (la UI decide si mostrarlas) y excluye las de prueba.
 */

export const RANGO_MAX_DIAS = 14;

export type CitaCalendario = {
  id: string;
  kind: "session" | "block";
  status: "agendada" | "realizada" | "no_show" | "cancelada";
  startUtc: string;
  endUtc: string;
  occupiedUntilUtc: string;
  professionalId: string | null;
  serviceId: string | null;
  serviceName: string | null;
  roomId: string | null;
  roomName: string | null;
  contactId: string | null;
  contactName: string | null;
  notes: string | null;
  /** fork: 103 — confirmada por el paciente o la recepción (D5). */
  confirmedAt: string | null;
  confirmedVia: "paciente" | "recepcion" | null;
};

export async function citasDelRango(org: string, desde: string, hasta: string): Promise<CitaCalendario[]> {
  const settings = await getSettings(org);
  const tz = settings.timezone;
  const ini = zonedWallClockToUtc(desde, "00:00", tz);
  const fin = zonedWallClockToUtc(addDaysISO(hasta, 1), "00:00", tz);
  if (!ini || !fin) return [];
  const db = getDb();
  const filas = await db
    .select({
      id: schema.booking.id,
      kind: schema.booking.kind,
      status: schema.booking.status,
      scheduledAt: schema.booking.scheduledAt,
      durationMinutes: schema.booking.durationMinutes,
      occupiedUntil: schema.booking.occupiedUntil,
      professionalId: schema.booking.professionalId,
      serviceId: schema.booking.serviceId,
      roomId: schema.booking.roomId,
      contactId: schema.booking.contactId,
      notes: schema.booking.notes,
      confirmedAt: schema.booking.confirmedAt,
      confirmedVia: schema.booking.confirmedVia,
    })
    .from(schema.booking)
    .where(
      scoped(
        schema.booking.organizationId,
        org,
        eq(schema.booking.isTest, false),
        gte(schema.booking.scheduledAt, ini),
        lt(schema.booking.scheduledAt, fin)
      )
    )
    .orderBy(schema.booking.scheduledAt);

  const ids = <K extends "serviceId" | "roomId" | "contactId">(k: K) =>
    [...new Set(filas.map((f) => f[k]).filter((v): v is string => !!v))];
  const [svcs, rooms, contacts] = await Promise.all([
    ids("serviceId").length
      ? db
          .select({ id: schema.service.id, name: schema.service.name })
          .from(schema.service)
          .where(and(eq(schema.service.organizationId, org), inArray(schema.service.id, ids("serviceId"))))
      : [],
    ids("roomId").length
      ? db
          .select({ id: schema.room.id, name: schema.room.name })
          .from(schema.room)
          .where(and(eq(schema.room.organizationId, org), inArray(schema.room.id, ids("roomId"))))
      : [],
    ids("contactId").length
      ? db
          .select({ id: schema.contact.id, name: schema.contact.name })
          .from(schema.contact)
          .where(and(eq(schema.contact.organizationId, org), inArray(schema.contact.id, ids("contactId"))))
      : [],
  ]);
  const nombre = (lista: { id: string; name: string | null }[], id: string | null) =>
    id ? (lista.find((x) => x.id === id)?.name ?? null) : null;

  return filas.map((f) => ({
    id: f.id,
    kind: f.kind,
    status: f.status,
    startUtc: f.scheduledAt.toISOString(),
    endUtc: new Date(f.scheduledAt.getTime() + f.durationMinutes * 60_000).toISOString(),
    occupiedUntilUtc: (f.occupiedUntil ?? f.scheduledAt).toISOString(),
    professionalId: f.professionalId,
    serviceId: f.serviceId,
    serviceName: nombre(svcs, f.serviceId),
    roomId: f.roomId,
    roomName: nombre(rooms, f.roomId),
    contactId: f.contactId,
    contactName: nombre(contacts, f.contactId),
    notes: f.notes,
    confirmedAt: f.confirmedAt ? f.confirmedAt.toISOString() : null,
    confirmedVia: f.confirmedVia,
  }));
}

import { and, eq, inArray, isNotNull, isNull } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { RecordatoriosError } from "@/server/recordatorios/settings";

/**
 * fork: 103 — F3-09 (R8). La baja de recordatorios de un paciente: por texto
 * («No quiero recordatorios») o marcada a mano por la recepción. Reversible a
 * mano. El motor no programa ni envía a un contacto dado de baja, y al enviar
 * lo vuelve a comprobar.
 */

/** PURA: minúsculas, sin tildes, sin signos ni espacios repetidos. */
export function normalizar(texto: string): string {
  return texto
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Frases EXACTAS (tras normalizar) que dan de baja. Exactas a propósito: «no
 * quiero recordatorios de la cita del martes, mejor llámenme» no es una baja,
 * es una conversación, y la atiende el agente o la recepción.
 */
const FRASES_DE_BAJA = new Set([
  "no quiero recordatorios",
  "no quiero mas recordatorios",
  "no mas recordatorios",
  "no me envien recordatorios",
  "no me envien mas recordatorios",
]);

export function esTextoDeBaja(texto: string | null | undefined): boolean {
  return typeof texto === "string" && FRASES_DE_BAJA.has(normalizar(texto));
}

export type EstadoBaja = { optOut: boolean; optOutAt: string | null };

export async function leerBaja(org: string, contactId: string): Promise<EstadoBaja> {
  const [c] = await getDb()
    .select({ at: schema.contact.reminderOptOutAt })
    .from(schema.contact)
    .where(scoped(schema.contact.organizationId, org, eq(schema.contact.id, contactId)))
    .limit(1);
  if (!c) throw new RecordatoriosError("not_found", "No existe ese contacto");
  return { optOut: c.at !== null, optOutAt: c.at?.toISOString() ?? null };
}

/**
 * Da de baja o la revierte. Idempotente: dar de baja dos veces conserva la
 * primera fecha. Devuelve si cambió algo (para no repetir avisos).
 */
export async function marcarBaja(
  org: string,
  contactId: string,
  optOut: boolean,
  now = new Date()
): Promise<{ estado: EstadoBaja; cambio: boolean }> {
  const db = getDb();
  const filas = await db
    .update(schema.contact)
    .set({ reminderOptOutAt: optOut ? now : null })
    .where(
      scoped(
        schema.contact.organizationId,
        org,
        and(
          eq(schema.contact.id, contactId),
          optOut ? isNull(schema.contact.reminderOptOutAt) : isNotNull(schema.contact.reminderOptOutAt)
        )
      )
    )
    .returning({ id: schema.contact.id });
  const estado = await leerBaja(org, contactId); // también valida que exista
  if (filas.length > 0 && optOut) {
    // Lo pendiente se anula YA (sin esperar al barrido).
    await db
      .update(schema.bookingReminder)
      .set({ status: "anulado", updatedAt: now })
      .where(
        and(
          eq(schema.bookingReminder.organizationId, org),
          eq(schema.bookingReminder.status, "pendiente"),
          inArray(
            schema.bookingReminder.bookingId,
            db
              .select({ id: schema.booking.id })
              .from(schema.booking)
              .where(scoped(schema.booking.organizationId, org, eq(schema.booking.contactId, contactId)))
          )
        )
      );
  }
  return { estado, cambio: filas.length > 0 };
}

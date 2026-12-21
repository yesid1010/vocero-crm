import { and, asc, eq, isNull, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { isExclusionViolation } from "@/server/agenda-pro/pg-errors";

/**
 * fork: 102 — F2-05. Pasar una organización de agenda simple a multiprofesional.
 *
 * 1. Si no tiene profesionales, crea "Profesional principal" (hereda el
 *    horario de la clínica). Si ya tiene, usa el más antiguo activo.
 * 2. Asigna ese profesional a las CITAS existentes sin profesional, en orden
 *    cronológico. Los BLOQUEOS sin profesional se quedan así a propósito:
 *    son bloqueos de toda la clínica (R7).
 *
 * Idempotente: correrla dos veces no crea otro profesional ni cambia nada.
 * Serializada por organización con un advisory lock: dos activaciones a la vez
 * no crean dos profesionales.
 *
 * Una cita que se cruza con otra ya asignada (datos viejos que el índice
 * simple dejaba pasar: 9:00 de 60 min y 9:30) no se puede asignar sin romper
 * la EXCLUDE. No se fuerza ni se borra: queda sin profesional y se reporta en
 * `enConflicto` para que la recepción la reasigne a mano.
 */

export type ResultadoActivacion = {
  professionalId: string;
  creado: boolean;
  asignadas: number;
  enConflicto: string[];
};

export const NOMBRE_PROFESIONAL_POR_DEFECTO = "Profesional principal";

export async function activarAgendaPro(organizationId: string): Promise<ResultadoActivacion> {
  if (!organizationId) throw new Error("activarAgendaPro: organizationId vacío");
  const db = getDb();
  const { professional, booking } = schema;

  return db.transaction(async (tx) => {
    await tx.execute(
      sql`select pg_advisory_xact_lock(hashtext(${"agenda-pro:" + organizationId}))`
    );

    const [existente] = await tx
      .select({ id: professional.id })
      .from(professional)
      .where(scoped(professional.organizationId, organizationId, eq(professional.active, true)))
      .orderBy(asc(professional.createdAt), asc(professional.id))
      .limit(1);

    let professionalId = existente?.id;
    let creado = false;
    if (!professionalId) {
      professionalId = newId("professional");
      await tx.insert(professional).values({
        id: professionalId,
        organizationId,
        name: NOMBRE_PROFESIONAL_POR_DEFECTO,
        weeklyHours: null,
      });
      creado = true;
    }

    const pendientes = await tx
      .select({ id: booking.id })
      .from(booking)
      .where(
        scoped(
          booking.organizationId,
          organizationId,
          eq(booking.kind, "session"),
          isNull(booking.professionalId)
        )
      )
      .orderBy(asc(booking.scheduledAt), asc(booking.createdAt), asc(booking.id));

    let asignadas = 0;
    const enConflicto: string[] = [];
    for (const { id } of pendientes) {
      try {
        // Savepoint por cita: un choque no aborta la activación entera.
        await tx.transaction(async (sp) => {
          await sp
            .update(booking)
            .set({ professionalId, updatedAt: new Date() })
            .where(and(eq(booking.id, id), eq(booking.organizationId, organizationId)));
        });
        asignadas++;
      } catch (err) {
        if (!isExclusionViolation(err)) throw err;
        enConflicto.push(id);
      }
    }

    return { professionalId, creado, asignadas, enConflicto };
  });
}

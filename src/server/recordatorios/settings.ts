import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";

/**
 * fork: 103 — F3-03. Configuración de recordatorios por organización.
 * Sin fila = apagados. La plantilla tiene que ser de ESTA organización y estar
 * aprobada por Meta (R11); si no, no se guarda.
 */

export class RecordatoriosError extends Error {
  constructor(
    public code: "not_found" | "invalid",
    message: string
  ) {
    super(message);
  }
}

export type ConfigRecordatorios = {
  enabled: boolean;
  templateId: string | null;
  send24h: boolean;
  send2h: boolean;
};

export const CONFIG_POR_DEFECTO: ConfigRecordatorios = { enabled: false, templateId: null, send24h: true, send2h: true };

export const configSchema = z.object({
  enabled: z.boolean(),
  templateId: z.string().min(1).nullable(),
  send24h: z.boolean(),
  send2h: z.boolean(),
});

export async function leerConfig(org: string): Promise<ConfigRecordatorios> {
  const [r] = await getDb()
    .select()
    .from(schema.reminderSettings)
    .where(scoped(schema.reminderSettings.organizationId, org))
    .limit(1);
  return r ? { enabled: r.enabled, templateId: r.templateId, send24h: r.send24h, send2h: r.send2h } : CONFIG_POR_DEFECTO;
}

export async function guardarConfig(org: string, data: ConfigRecordatorios): Promise<ConfigRecordatorios> {
  if (data.templateId) {
    const [t] = await getDb()
      .select({ status: schema.template.status })
      .from(schema.template)
      .where(scoped(schema.template.organizationId, org, eq(schema.template.id, data.templateId)))
      .limit(1);
    if (!t) throw new RecordatoriosError("not_found", "Plantilla no encontrada");
    if (t.status !== "approved") throw new RecordatoriosError("invalid", "La plantilla tiene que estar aprobada por Meta");
  }
  if (data.enabled && !data.templateId) {
    throw new RecordatoriosError("invalid", "Para activar los recordatorios elige una plantilla aprobada");
  }
  if (data.enabled && !data.send24h && !data.send2h) {
    throw new RecordatoriosError("invalid", "Activa al menos uno: 24 h o 2 h antes");
  }
  await getDb()
    .insert(schema.reminderSettings)
    .values({ id: newId("reminderSettings"), organizationId: org, ...data })
    .onConflictDoUpdate({
      target: schema.reminderSettings.organizationId,
      set: { ...data, updatedAt: new Date() },
    });
  return leerConfig(org);
}

/**
 * F3-02 — La recepción confirma a mano (por ejemplo, tras una llamada).
 * Solo una cita `agendada`, de la organización, que no esté ya confirmada.
 * Idempotente: confirmar dos veces no cambia la primera hora.
 */
export async function confirmarCita(
  org: string,
  bookingId: string,
  via: "paciente" | "recepcion",
  now = new Date()
): Promise<{ confirmedAt: Date; nueva: boolean }> {
  const db = getDb();
  const [cita] = await db
    .select({ status: schema.booking.status, kind: schema.booking.kind, confirmedAt: schema.booking.confirmedAt })
    .from(schema.booking)
    .where(scoped(schema.booking.organizationId, org, eq(schema.booking.id, bookingId)))
    .limit(1);
  if (!cita) throw new RecordatoriosError("not_found", "Cita no encontrada");
  if (cita.kind !== "session" || cita.status !== "agendada") {
    throw new RecordatoriosError("invalid", "Solo se confirma una cita agendada");
  }
  if (cita.confirmedAt) return { confirmedAt: cita.confirmedAt, nueva: false };
  await db
    .update(schema.booking)
    .set({ confirmedAt: now, confirmedVia: via, updatedAt: now })
    .where(and(eq(schema.booking.id, bookingId), eq(schema.booking.organizationId, org), isNull(schema.booking.confirmedAt)));
  return { confirmedAt: now, nueva: true };
}

/**
 * fork: 103 — botones de respuesta rápida de la plantilla elegida (null sin
 * plantilla). Ajustes advierte si son menos de 3: sin ellos el paciente no
 * puede confirmar ni cancelar con un toque.
 */
export async function botonesDeLaElegida(org: string, templateId: string | null): Promise<number | null> {
  if (!templateId) return null;
  const [t] = await getDb()
    .select({ n: schema.template.quickReplies })
    .from(schema.template)
    .where(scoped(schema.template.organizationId, org, eq(schema.template.id, templateId)))
    .limit(1);
  return t?.n ?? null;
}

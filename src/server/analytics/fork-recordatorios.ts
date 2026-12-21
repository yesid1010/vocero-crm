import { and, eq, gte, lt, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import type { ResolvedPeriod } from "@/server/analytics/period";

/**
 * fork: 103 — F3-11. ¿Sirven los recordatorios? Citas del periodo (por la
 * hora de la cita, sin Laboratorio) separadas en «recibió al menos un
 * recordatorio» y «no recibió»: confirmación, asistencia e inasistencia de
 * cada grupo, y cómo salieron los envíos. La comparación es orientativa (las
 * citas sin recordatorio suelen ser las agendadas a última hora).
 */

export type Grupo = {
  citas: number;
  confirmadas: number;
  confirmadasPorPaciente: number;
  realizadas: number;
  inasistencias: number;
  canceladas: number;
  pendientes: number;
  /** confirmadas / citas; null sin citas. */
  tasaConfirmacion: number | null;
  /** inasistencias / (realizadas + inasistencias); null sin base. */
  tasaInasistencia: number | null;
};

export type BloqueRecordatorios = {
  period: ResolvedPeriod["dto"];
  conRecordatorio: Grupo;
  sinRecordatorio: Grupo;
  envios: { enviados: number; fallidos: number; omitidos: number };
};

export type FilaCita = {
  recordada: boolean;
  status: "agendada" | "realizada" | "no_show" | "cancelada";
  confirmedVia: string | null;
  n: number;
};

const vacio = (): Grupo => ({
  citas: 0,
  confirmadas: 0,
  confirmadasPorPaciente: 0,
  realizadas: 0,
  inasistencias: 0,
  canceladas: 0,
  pendientes: 0,
  tasaConfirmacion: null,
  tasaInasistencia: null,
});

/** PURA: agrupa (recordada, estado, vía de confirmación, n). */
export function resumirCitas(filas: FilaCita[]): Pick<BloqueRecordatorios, "conRecordatorio" | "sinRecordatorio"> {
  const con = vacio();
  const sin = vacio();
  for (const f of filas) {
    const g = f.recordada ? con : sin;
    g.citas += f.n;
    if (f.confirmedVia) g.confirmadas += f.n;
    if (f.confirmedVia === "paciente") g.confirmadasPorPaciente += f.n;
    if (f.status === "realizada") g.realizadas += f.n;
    else if (f.status === "no_show") g.inasistencias += f.n;
    else if (f.status === "cancelada") g.canceladas += f.n;
    else g.pendientes += f.n;
  }
  for (const g of [con, sin]) {
    g.tasaConfirmacion = g.citas === 0 ? null : g.confirmadas / g.citas;
    const base = g.realizadas + g.inasistencias;
    g.tasaInasistencia = base === 0 ? null : g.inasistencias / base;
  }
  return { conRecordatorio: con, sinRecordatorio: sin };
}

export async function bloqueRecordatorios(organizationId: string, period: ResolvedPeriod): Promise<BloqueRecordatorios> {
  const db = getDb();
  const b = schema.booking;
  const r = schema.bookingReminder;
  const delPeriodo = and(
    eq(b.organizationId, organizationId),
    eq(b.kind, "session"),
    eq(b.isTest, false),
    gte(b.scheduledAt, period.start),
    lt(b.scheduledAt, period.end)
  );
  // Nombres escritos a mano y con alias: Drizzle deja las columnas sin
  // calificar en una consulta de una sola tabla, y `booking_id = id` dentro
  // de la subconsulta compararía columnas del propio recordatorio.
  const recordada = sql<boolean>`exists (
    select 1 from booking_reminder br
    where br.booking_id = "booking"."id" and br.organization_id = "booking"."organization_id" and br.status = 'enviado'
  )`;
  const [filas, envios] = await Promise.all([
    db
      .select({ recordada, status: b.status, confirmedVia: b.confirmedVia, n: sql<number>`count(*)::int` })
      .from(b)
      .where(delPeriodo)
      .groupBy(recordada, b.status, b.confirmedVia),
    db
      .select({ status: r.status, n: sql<number>`count(*)::int` })
      .from(r)
      .innerJoin(b, and(eq(b.id, r.bookingId), eq(b.organizationId, r.organizationId)))
      .where(delPeriodo)
      .groupBy(r.status),
  ]);
  const cuenta = (s: string) => envios.find((e) => e.status === s)?.n ?? 0;
  return {
    period: period.dto,
    ...resumirCitas(filas),
    envios: { enviados: cuenta("enviado"), fallidos: cuenta("fallido"), omitidos: cuenta("omitido") },
  };
}

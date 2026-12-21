import { and, eq, gte, isNotNull, lt, sql } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import type { ResolvedPeriod } from "@/server/analytics/period";

/**
 * fork: 102 — F2-13. Resultados por profesional y servicio: realizadas,
 * inasistencias, canceladas y pendientes del periodo (por la hora de la cita,
 * en la zona del negocio). Fuera las del Laboratorio (`is_test`) y los
 * bloqueos. Las citas sin profesional (agenda simple) no entran.
 */

export type Conteo = {
  realizadas: number;
  inasistencias: number;
  canceladas: number;
  pendientes: number;
};

export type FilaServicio = Conteo & { serviceId: string | null; serviceName: string };
export type FilaProfesional = Conteo & {
  professionalId: string;
  professionalName: string;
  /** realizadas / (realizadas + inasistencias); null si no hubo ninguna de las dos. */
  asistencia: number | null;
  servicios: FilaServicio[];
};

export type BloqueProfesionales = {
  period: ResolvedPeriod["dto"];
  totales: Conteo & { asistencia: number | null };
  profesionales: FilaProfesional[];
};

export type FilaCruda = {
  professionalId: string;
  professionalName: string;
  serviceId: string | null;
  serviceName: string | null;
  status: "agendada" | "realizada" | "no_show" | "cancelada";
  n: number;
};

const vacio = (): Conteo => ({ realizadas: 0, inasistencias: 0, canceladas: 0, pendientes: 0 });

function sumar(c: Conteo, status: FilaCruda["status"], n: number): void {
  if (status === "realizada") c.realizadas += n;
  else if (status === "no_show") c.inasistencias += n;
  else if (status === "cancelada") c.canceladas += n;
  else c.pendientes += n;
}

export function tasaAsistencia(c: Conteo): number | null {
  const base = c.realizadas + c.inasistencias;
  return base === 0 ? null : c.realizadas / base;
}

/** PURA: agrupa las filas (profesional, servicio, estado, n) en el bloque. */
export function agruparPorProfesional(filas: FilaCruda[]): Omit<BloqueProfesionales, "period"> {
  const pros = new Map<string, FilaProfesional>();
  const totales = vacio();
  for (const f of filas) {
    let p = pros.get(f.professionalId);
    if (!p) {
      p = { ...vacio(), professionalId: f.professionalId, professionalName: f.professionalName, asistencia: null, servicios: [] };
      pros.set(f.professionalId, p);
    }
    let s = p.servicios.find((x) => x.serviceId === f.serviceId);
    if (!s) {
      s = { ...vacio(), serviceId: f.serviceId, serviceName: f.serviceName ?? "Sin servicio" };
      p.servicios.push(s);
    }
    sumar(p, f.status, f.n);
    sumar(s, f.status, f.n);
    sumar(totales, f.status, f.n);
  }
  const total = (c: Conteo) => c.realizadas + c.inasistencias + c.canceladas + c.pendientes;
  const profesionales = [...pros.values()]
    .map((p) => ({ ...p, asistencia: tasaAsistencia(p), servicios: p.servicios.sort((a, b) => total(b) - total(a)) }))
    .sort((a, b) => total(b) - total(a) || a.professionalName.localeCompare(b.professionalName, "es"));
  return { totales: { ...totales, asistencia: tasaAsistencia(totales) }, profesionales };
}

export async function bloqueProfesionales(organizationId: string, period: ResolvedPeriod): Promise<BloqueProfesionales> {
  const b = schema.booking;
  const filas = await getDb()
    .select({
      professionalId: b.professionalId,
      professionalName: schema.professional.name,
      serviceId: b.serviceId,
      serviceName: schema.service.name,
      status: b.status,
      n: sql<number>`count(*)::int`,
    })
    .from(b)
    .innerJoin(
      schema.professional,
      and(eq(schema.professional.id, b.professionalId), eq(schema.professional.organizationId, b.organizationId))
    )
    .leftJoin(schema.service, and(eq(schema.service.id, b.serviceId), eq(schema.service.organizationId, b.organizationId)))
    .where(
      and(
        eq(b.organizationId, organizationId),
        eq(b.kind, "session"),
        eq(b.isTest, false),
        isNotNull(b.professionalId),
        gte(b.scheduledAt, period.start),
        lt(b.scheduledAt, period.end)
      )
    )
    .groupBy(b.professionalId, schema.professional.name, b.serviceId, schema.service.name, b.status);

  return {
    period: period.dto,
    ...agruparPorProfesional(filas.map((f) => ({ ...f, professionalId: f.professionalId! }))),
  };
}

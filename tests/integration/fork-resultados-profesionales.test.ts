import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { connect, createOrg, id, type Sql } from "./helpers";

/** fork: 102 — F2-13. `/api/analytics/profesionales` contra Postgres real. */

const sesion = vi.hoisted(() => ({ actual: null as { userId: string; organizationId: string; role: string } | null }));
vi.mock("@/lib/auth/session", () => {
  class UnauthorizedError extends Error {}
  return {
    UnauthorizedError,
    requireSession: async () => {
      if (!sesion.actual) throw new UnauthorizedError("sin sesión");
      return sesion.actual;
    },
  };
});

const { getSql } = await import("@/lib/db");
const ruta = await import("@/app/api/analytics/profesionales/route");

let sql: Sql;
const orgs: string[] = [];

beforeAll(() => {
  sql = connect(1);
});
beforeEach(() => {
  vi.stubEnv("AGENDA", "on");
  vi.stubEnv("AGENDA_PRO", "on");
});
afterAll(async () => {
  vi.unstubAllEnvs();
  for (const o of orgs) await sql`delete from organization where id = ${o}`;
  await sql.end();
  await getSql().end();
});

describe("GET /api/analytics/profesionales", () => {
  it("cuenta por profesional y servicio en la zona del negocio, sin Laboratorio ni bloqueos", async () => {
    const org = await createOrg(sql);
    orgs.push(org);
    sesion.actual = { userId: "u", organizationId: org, role: "member" };
    await sql`insert into calendar_settings (id, organization_id, weekly_hours, timezone) values (${id("cal")}, ${org}, '{}', 'America/Bogota')`;
    const a = `pro_a_${org}`;
    await sql`insert into professional (id, organization_id, name) values (${a}, ${org}, 'Dra. Ana')`;
    const svc = id("svc");
    await sql`insert into service (id, organization_id, name, duration_minutes) values (${svc}, ${org}, 'Limpieza', 30)`;
    // Instantes con «Z»: un literal sin zona lo interpreta la sesión de la prueba.
    const cita = (at: string, status: string, extra: { kind?: string; test?: boolean } = {}) =>
      sql`insert into booking (id, organization_id, scheduled_at, duration_minutes, professional_id, service_id, status, kind, is_test)
          values (${id("bk")}, ${org}, ${at}, 30, ${a}, ${svc}, ${status}, ${extra.kind ?? "session"}, ${extra.test ?? false})`;
    await cita("2027-01-04T14:00:00Z", "realizada");
    await cita("2027-01-04T15:00:00Z", "realizada");
    await cita("2027-01-04T16:00:00Z", "no_show");
    await cita("2027-01-05T14:00:00Z", "cancelada");
    await cita("2027-01-05T15:00:00Z", "realizada", { test: true }); // Laboratorio: fuera
    await cita("2027-01-05T16:00:00Z", "agendada", { kind: "block" }); // bloqueo: fuera
    // 1 de febrero 02:00 UTC = 31 de enero 21:00 en Bogotá → dentro de enero.
    await cita("2027-02-01T02:00:00Z", "agendada");
    // 1 de febrero 06:00 UTC = 1 de febrero en Bogotá → fuera de enero.
    await cita("2027-02-01T06:00:00Z", "realizada");

    const res = await ruta.GET(new Request("http://x/api/analytics/profesionales?from=2027-01-01&to=2027-01-31"));
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.totales).toMatchObject({ realizadas: 2, inasistencias: 1, canceladas: 1, pendientes: 1 });
    expect(body.profesionales[0]).toMatchObject({ professionalName: "Dra. Ana", realizadas: 2 });
    expect(body.profesionales[0].asistencia).toBeCloseTo(2 / 3);
    expect(body.profesionales[0].servicios[0].serviceName).toBe("Limpieza");
  });

  it("422 con periodo inválido; 404 sin AGENDA_PRO", async () => {
    const org = await createOrg(sql);
    orgs.push(org);
    sesion.actual = { userId: "u", organizationId: org, role: "member" };
    expect((await ruta.GET(new Request("http://x/api/analytics/profesionales?from=ayer&to=hoy"))).status).toBe(422);
    vi.stubEnv("AGENDA_PRO", "");
    expect((await ruta.GET(new Request("http://x/api/analytics/profesionales?from=2027-01-01&to=2027-01-31"))).status).toBe(404);
  });
});

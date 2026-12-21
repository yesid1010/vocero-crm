import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getSql } from "@/lib/db";
import {
  activarAgendaPro,
  NOMBRE_PROFESIONAL_POR_DEFECTO,
} from "@/server/agenda-pro/activacion";
import { connect, createOrg, id, type Sql } from "./helpers";

/** fork: 102 — F2-05. Activar AGENDA_PRO sobre una organización con citas. */

let sql: Sql;
const orgs: string[] = [];

async function org() {
  const o = await createOrg(sql);
  orgs.push(o);
  return o;
}

async function cita(
  orgId: string,
  at: string,
  minutes = 30,
  extra: { kind?: "session" | "block"; status?: string } = {}
) {
  const b = id("bk");
  await sql`insert into booking (id, organization_id, scheduled_at, duration_minutes, kind, status)
            values (${b}, ${orgId}, ${at}, ${minutes}, ${extra.kind ?? "session"}, ${extra.status ?? "agendada"})`;
  return b;
}

beforeAll(() => {
  sql = connect(1);
});

afterAll(async () => {
  for (const o of orgs) await sql`delete from organization where id = ${o}`;
  await sql.end();
  await getSql().end();
});

describe("activarAgendaPro", () => {
  it("crea el profesional por defecto y le asigna todas las citas", async () => {
    const o = await org();
    const c1 = await cita(o, "2027-01-04T14:00:00Z");
    const c2 = await cita(o, "2027-01-05T14:00:00Z", 30, { status: "cancelada" });
    const c3 = await cita(o, "2026-11-02T14:00:00Z", 30, { status: "realizada" });

    const r = await activarAgendaPro(o);
    expect(r.creado).toBe(true);
    expect(r.asignadas).toBe(3);
    expect(r.enConflicto).toEqual([]);

    const [pro] = await sql`select name, weekly_hours from professional where id = ${r.professionalId}`;
    expect(pro!.name).toBe(NOMBRE_PROFESIONAL_POR_DEFECTO);
    expect(pro!.weekly_hours).toBeNull();

    const sinPro = await sql`select id from booking where organization_id = ${o} and professional_id is null`;
    expect(sinPro).toHaveLength(0);
    const asignadas = await sql`select id from booking where professional_id = ${r.professionalId}`;
    expect(asignadas.map((x) => x.id).sort()).toEqual([c1, c2, c3].sort());
  });

  it("es idempotente: la segunda vez no crea nada ni cambia nada", async () => {
    const o = await org();
    await cita(o, "2027-01-04T14:00:00Z");
    const a = await activarAgendaPro(o);
    const b = await activarAgendaPro(o);
    expect(b).toEqual({ professionalId: a.professionalId, creado: false, asignadas: 0, enConflicto: [] });
    const [n] = await sql`select count(*)::int as n from professional where organization_id = ${o}`;
    expect(n!.n).toBe(1);
  });

  it("si ya hay profesionales, usa el más antiguo activo", async () => {
    const o = await org();
    await sql`insert into professional (id, organization_id, name, active, created_at)
              values ('pro_viejo_inactivo_' || ${o}, ${o}, 'Inactivo', false, '2020-01-01'),
                     ('pro_viejo_' || ${o}, ${o}, 'Dra. Antigua', true, '2021-01-01'),
                     ('pro_nuevo_' || ${o}, ${o}, 'Dr. Nuevo', true, '2026-01-01')`;
    await cita(o, "2027-01-04T14:00:00Z");
    const r = await activarAgendaPro(o);
    expect(r.creado).toBe(false);
    expect(r.professionalId).toBe(`pro_viejo_${o}`);
    expect(r.asignadas).toBe(1);
  });

  it("los bloqueos sin profesional siguen siendo de toda la clínica", async () => {
    const o = await org();
    const bloqueo = await cita(o, "2027-01-04T14:00:00Z", 480, { kind: "block" });
    await activarAgendaPro(o);
    const [row] = await sql`select professional_id from booking where id = ${bloqueo}`;
    expect(row!.professional_id).toBeNull();
  });

  it("citas viejas que se cruzan: asigna la primera y reporta la otra sin romper nada", async () => {
    const o = await org();
    const primera = await cita(o, "2027-01-04T14:00:00Z", 60);
    const cruzada = await cita(o, "2027-01-04T14:30:00Z", 30); // el índice simple la dejaba pasar
    const r = await activarAgendaPro(o);
    expect(r.asignadas).toBe(1);
    expect(r.enConflicto).toEqual([cruzada]);
    const [p] = await sql`select professional_id from booking where id = ${primera}`;
    expect(p!.professional_id).toBe(r.professionalId);
    const [c] = await sql`select professional_id, status from booking where id = ${cruzada}`;
    expect(c!.professional_id).toBeNull();
    expect(c!.status).toBe("agendada"); // no se cancela ni se borra
  });

  it("diez activaciones simultáneas crean un solo profesional", async () => {
    const o = await org();
    await cita(o, "2027-01-04T14:00:00Z");
    const rs = await Promise.all(Array.from({ length: 10 }, () => activarAgendaPro(o)));
    expect(new Set(rs.map((r) => r.professionalId)).size).toBe(1);
    expect(rs.filter((r) => r.creado)).toHaveLength(1);
    expect(rs.reduce((n, r) => n + r.asignadas, 0)).toBe(1);
    const [n] = await sql`select count(*)::int as n from professional where organization_id = ${o}`;
    expect(n!.n).toBe(1);
  });

  it("no toca citas de otra organización", async () => {
    const o1 = await org();
    const o2 = await org();
    const ajena = await cita(o2, "2027-01-04T14:00:00Z");
    await cita(o1, "2027-01-04T14:00:00Z");
    await activarAgendaPro(o1);
    const [row] = await sql`select professional_id from booking where id = ${ajena}`;
    expect(row!.professional_id).toBeNull();
  });

  it("rechaza una organización vacía", async () => {
    await expect(activarAgendaPro("")).rejects.toThrow(/organizationId vacío/);
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { connect, createOrg, id, type Sql } from "./helpers";

/** fork: 102 — F2-12. Las rutas de la vista por profesional, contra Postgres real. */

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
const lista = await import("@/app/api/agenda-pro/bookings/route");
const una = await import("@/app/api/agenda-pro/bookings/[id]/route");
const disp = await import("@/app/api/agenda-pro/availability/route");

const NOW = new Date("2027-01-01T12:00:00Z");
let sql: Sql;
const orgs: string[] = [];

async function clinica() {
  const org = await createOrg(sql);
  orgs.push(org);
  sesion.actual = { userId: "usr_x", organizationId: org, role: "member" };
  const h = { start: "08:00", end: "12:00" };
  await sql`insert into calendar_settings (id, organization_id, weekly_hours, timezone, min_notice_hours, max_days_ahead)
            values (${id("cal")}, ${org}, ${sql.json({ mon: [h], tue: [h], wed: [h], thu: [h], fri: [h] })}, 'America/Bogota', 0, 14)`;
  const svc = id("svc");
  await sql`insert into service (id, organization_id, name, duration_minutes, buffer_minutes, requires_room) values (${svc}, ${org}, 'Limpieza', 30, 10, true)`;
  const room = id("unid");
  await sql`insert into room (id, organization_id, name) values (${room}, ${org}, 'Unidad 1')`;
  const a = `pro_a_${org}`;
  const b = `pro_b_${org}`;
  await sql`insert into professional (id, organization_id, name) values (${a}, ${org}, 'Dra. Ana'), (${b}, ${org}, 'Dr. Beto')`;
  await sql`insert into professional_service (organization_id, professional_id, service_id) values (${org}, ${a}, ${svc}), (${org}, ${b}, ${svc})`;
  const contact = id("ct");
  await sql`insert into contact (id, organization_id, name, wa_identity) values (${contact}, ${org}, 'Paciente Uno', ${contact})`;
  return { org, svc, room, a, b, contact };
}

const json = (body: unknown, method = "POST") =>
  new Request("http://x", { method, body: JSON.stringify(body), headers: { "content-type": "application/json" } });
const p = (v: string) => ({ params: Promise.resolve({ id: v }) });

beforeAll(() => {
  sql = connect(1);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});
beforeEach(() => {
  vi.stubEnv("AGENDA", "on");
  vi.stubEnv("AGENDA_PRO", "on");
});
afterAll(async () => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  for (const o of orgs) await sql`delete from organization where id = ${o}`;
  await sql.end();
  await getSql().end();
});

describe("vista por profesional", () => {
  it("la recepción (member) crea, ve con nombres y mueve; un choque deja la cita donde estaba", async () => {
    const c = await clinica();
    const crear = await lista.POST(json({ serviceId: c.svc, professionalId: c.a, startUtc: "2027-01-04T14:00:00.000Z", contactId: c.contact }));
    expect(crear.status).toBe(201);
    const { bookingId } = await crear.json();

    const choque = await lista.POST(json({ serviceId: c.svc, professionalId: c.b, startUtc: "2027-01-04T14:15:00.000Z", contactId: c.contact }));
    expect(choque.status).toBe(409); // una sola unidad

    const res = await lista.GET(new Request("http://x/api/agenda-pro/bookings?desde=2027-01-04&hasta=2027-01-04"));
    const { bookings } = await res.json();
    expect(bookings).toHaveLength(1);
    expect(bookings[0]).toMatchObject({
      id: bookingId,
      professionalId: c.a,
      serviceName: "Limpieza",
      roomName: "Unidad 1",
      contactName: "Paciente Uno",
      startUtc: "2027-01-04T14:00:00.000Z",
      endUtc: "2027-01-04T14:30:00.000Z",
      occupiedUntilUtc: "2027-01-04T14:40:00.000Z",
    });

    const mover = await una.PATCH(json({ startUtc: "2027-01-04T15:00:00.000Z", professionalId: c.b }, "PATCH"), p(bookingId));
    expect(mover.status).toBe(200);
    await sql`insert into booking (id, organization_id, scheduled_at, duration_minutes, professional_id) values (${id("bk")}, ${c.org}, '2027-01-04 16:00', 60, ${c.b})`;
    const mal = await una.PATCH(json({ startUtc: "2027-01-04T16:00:00.000Z" }, "PATCH"), p(bookingId));
    expect(mal.status).toBe(409);
    const [row] = await sql`select professional_id, scheduled_at::text as at from booking where id = ${bookingId}`;
    expect(row).toEqual({ professional_id: c.b, at: "2027-01-04 15:00:00" });
  });

  it("el rango se valida (formato y máximo 14 días)", async () => {
    await clinica();
    expect((await lista.GET(new Request("http://x/api/agenda-pro/bookings?desde=hoy"))).status).toBe(422);
    expect((await lista.GET(new Request("http://x/api/agenda-pro/bookings?desde=2027-01-10&hasta=2027-01-04"))).status).toBe(422);
    expect((await lista.GET(new Request("http://x/api/agenda-pro/bookings?desde=2027-01-01&hasta=2027-01-20"))).status).toBe(422);
  });

  it("no muestra citas de otra organización", async () => {
    const otra = await clinica();
    await sql`insert into booking (id, organization_id, scheduled_at, duration_minutes) values (${id("bk")}, ${otra.org}, '2027-01-04 14:00', 30)`;
    await clinica(); // la sesión pasa a esta
    const { bookings } = await (await lista.GET(new Request("http://x/api/agenda-pro/bookings?desde=2027-01-04"))).json();
    expect(bookings).toEqual([]);
  });

  it("disponibilidad para la recepción no registra oferta y valida serviceId", async () => {
    const c = await clinica();
    const res = await disp.GET(new Request(`http://x/api/agenda-pro/availability?serviceId=${c.svc}&professionalId=${c.a}&date=2027-01-04`));
    expect(res.status).toBe(200);
    expect((await res.json()).slots.length).toBeGreaterThan(0);
    const [n] = await sql`select count(*)::int as n from offered_slot where organization_id = ${c.org}`;
    expect(n!.n).toBe(0);
    expect((await disp.GET(new Request("http://x/api/agenda-pro/availability"))).status).toBe(422);
  });

  it("sin AGENDA_PRO ⇒ 404", async () => {
    await clinica();
    vi.stubEnv("AGENDA_PRO", "");
    expect((await lista.GET(new Request("http://x/api/agenda-pro/bookings?desde=2027-01-04"))).status).toBe(404);
  });
});

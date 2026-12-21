import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { connect, createOrg, id, type Sql } from "./helpers";

/**
 * fork: 102 — F2-09. Lo que ve el cerebro (Nea u otro): `/api/bot/availability`
 * y `/api/bot/bookings`, por las rutas reales contra Postgres real.
 * El contrato viejo (sin AGENDA_PRO) tiene que seguir intacto.
 *
 * "Hoy" es el viernes 1 ene 2027; la clínica abre L–V 08:00–12:00 (Bogotá).
 */

const instancia = vi.hoisted(() => ({ org: "" }));
vi.mock("@/server/bot/auth", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/server/bot/auth")>();
  return { ...real, resolveInstanceOrg: async () => instancia.org };
});

const { getSql } = await import("@/lib/db");
const availability = await import("@/app/api/bot/availability/route");
const bookings = await import("@/app/api/bot/bookings/route");

const KEY = "clave-de-pruebas-del-cerebro-0123456789";
const NOW = new Date("2027-01-01T12:00:00Z");

let sql: Sql;
const orgs: string[] = [];

type Clinica = { org: string; svc: string; svcLargo: string; a: string; b: string; conv: string; contact: string };

async function clinica(): Promise<Clinica> {
  const org = await createOrg(sql);
  orgs.push(org);
  const h = { start: "08:00", end: "12:00" };
  await sql`insert into calendar_settings (id, organization_id, weekly_hours, timezone, min_notice_hours, max_days_ahead)
            values (${id("cal")}, ${org}, ${sql.json({ mon: [h], tue: [h], wed: [h], thu: [h], fri: [h] })}, 'America/Bogota', 0, 14)`;
  const svc = id("svc");
  const svcLargo = id("svc");
  await sql`insert into service (id, organization_id, name, duration_minutes, requires_room)
            values (${svc}, ${org}, 'Limpieza', 30, false), (${svcLargo}, ${org}, 'Endodoncia', 90, false)`;
  const a = `pro_a_${org}`;
  const b = `pro_b_${org}`;
  await sql`insert into professional (id, organization_id, name) values (${a}, ${org}, 'Dra. Ana'), (${b}, ${org}, 'Dr. Beto')`;
  await sql`insert into professional_service (organization_id, professional_id, service_id)
            values (${org}, ${a}, ${svc}), (${org}, ${b}, ${svc}), (${org}, ${a}, ${svcLargo})`;
  const contact = id("ct");
  await sql`insert into contact (id, organization_id, name, wa_identity) values (${contact}, ${org}, 'Paciente', ${contact})`;
  const conv = id("cv");
  await sql`insert into conversation (id, organization_id, contact_id) values (${conv}, ${org}, ${contact})`;
  instancia.org = org;
  return { org, svc, svcLargo, a, b, conv, contact };
}

const get = (q: Record<string, string>) =>
  availability.GET(new Request(`http://x/api/bot/availability?${new URLSearchParams(q)}`, { headers: { "x-api-key": KEY } }));
const send = (method: "POST" | "PATCH", body: unknown) =>
  (method === "POST" ? bookings.POST : bookings.PATCH)(
    new Request("http://x/api/bot/bookings", {
      method,
      body: JSON.stringify(body),
      headers: { "x-api-key": KEY, "content-type": "application/json" },
    })
  );

beforeAll(() => {
  sql = connect(1);
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

beforeEach(() => {
  vi.stubEnv("BOT_API_KEY", KEY);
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

describe("contrato viejo (AGENDA_PRO apagada)", () => {
  it("sin serviceId ofrece y reserva como siempre; serviceId se ignora", async () => {
    vi.stubEnv("AGENDA_PRO", "");
    const c = await clinica();
    const res = await get({ conversationId: c.conv, serviceId: c.svc });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.slots.length).toBeGreaterThan(0);
    expect(body.slots[0]).not.toHaveProperty("professionalId");
    const r = await send("POST", { conversationId: c.conv, startUtc: body.slots[0].startUtc });
    expect(r.status).toBe(201);
    const [row] = await sql`select professional_id, service_id from booking where id = ${(await r.json()).bookingId}`;
    expect(row).toEqual({ professional_id: null, service_id: null });
  });
});

describe("GET /api/bot/availability con AGENDA_PRO", () => {
  it("sin serviceId ⇒ 422 service_required con la lista de servicios", async () => {
    const c = await clinica();
    const res = await get({ conversationId: c.conv });
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.error.code).toBe("service_required");
    expect(body.services.map((s: { name: string }) => s.name)).toEqual(["Endodoncia", "Limpieza"]);
  });

  it("con serviceId: huecos con profesional asignado y la oferta queda registrada", async () => {
    const c = await clinica();
    const res = await get({ conversationId: c.conv, serviceId: c.svc });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.slots.length).toBeGreaterThan(0);
    expect(body.slots[0]).toMatchObject({ professionalId: expect.any(String), professionalName: expect.any(String) });
    const [n] = await sql`select count(*)::int as n from offered_slot where conversation_id = ${c.conv}`;
    expect(n!.n).toBe(body.slots.length);
  });

  it("servicio largo: solo lo ofrece quien lo presta y el último inicio cabe antes del cierre", async () => {
    const c = await clinica();
    const body = await (await get({ conversationId: c.conv, serviceId: c.svcLargo, date: "2027-01-04" })).json();
    expect(body.slots.every((s: { professionalId: string }) => s.professionalId === c.a)).toBe(true);
    // 90 min con cierre 12:00 ⇒ último inicio 10:30 Bogotá = 15:30Z
    expect(body.slots.every((s: { startUtc: string }) => s.startUtc <= "2027-01-04T15:30:00.000Z")).toBe(true);
  });

  it("date en sábado ⇒ query.status closed; día lleno ⇒ full", async () => {
    const c = await clinica();
    const sab = await (await get({ conversationId: c.conv, serviceId: c.svcLargo, date: "2027-01-02" })).json();
    expect(sab.query.status).toBe("closed");
    await sql`insert into booking (id, organization_id, scheduled_at, duration_minutes, professional_id)
              values (${id("bk")}, ${c.org}, '2027-01-04 13:00', 240, ${c.a})`;
    const lleno = await (await get({ conversationId: c.conv, serviceId: c.svcLargo, date: "2027-01-04" })).json();
    expect(lleno.slots).toEqual([]);
    expect(lleno.query.status).toBe("full");
  });

  it("profesional que no presta el servicio ⇒ 422; servicio inexistente ⇒ 404", async () => {
    const c = await clinica();
    expect((await get({ conversationId: c.conv, serviceId: c.svcLargo, professionalId: c.b })).status).toBe(422);
    expect((await get({ conversationId: c.conv, serviceId: "svc_no_existe" })).status).toBe(404);
  });

  it("sin llave ⇒ 401", async () => {
    const c = await clinica();
    const res = await availability.GET(new Request(`http://x/api/bot/availability?conversationId=${c.conv}&serviceId=${c.svc}`));
    expect(res.status).toBe(401);
  });
});

describe("POST/PATCH /api/bot/bookings con AGENDA_PRO", () => {
  it("reserva lo ofrecido, con el profesional que se le nombró al paciente", async () => {
    const c = await clinica();
    const body = await (await get({ conversationId: c.conv, serviceId: c.svc, professionalId: c.b })).json();
    const hueco = body.slots[1];
    const r = await send("POST", { conversationId: c.conv, startUtc: hueco.startUtc, serviceId: c.svc, professionalId: hueco.professionalId });
    expect(r.status).toBe(201);
    const [row] = await sql`select professional_id, service_id, source, contact_id from booking where id = ${(await r.json()).bookingId}`;
    expect(row).toEqual({ professional_id: c.b, service_id: c.svc, source: "ai", contact_id: c.contact });
  });

  it("sin serviceId: usa el de la oferta; sin oferta ni servicio por defecto ⇒ 422; no ofrecido ⇒ 409", async () => {
    const c = await clinica();
    const body = await (await get({ conversationId: c.conv, serviceId: c.svc })).json();
    // F2-10b: la oferta recuerda el servicio, así que no hace falta repetirlo.
    const deLaOferta = await send("POST", { conversationId: c.conv, startUtc: body.slots[0].startUtc });
    expect(deLaOferta.status).toBe(201);
    const sinServicio = await send("POST", { conversationId: c.conv, startUtc: "2027-01-08T16:45:00.000Z" });
    expect(sinServicio.status).toBe(422);
    expect((await sinServicio.json()).error.code).toBe("service_required");
    const noOfrecido = await send("POST", { conversationId: c.conv, startUtc: "2027-01-08T16:45:00.000Z", serviceId: c.svc });
    expect(noOfrecido.status).toBe(409);
    expect((await noOfrecido.json()).error.code).toBe("slot_not_offered");
  });

  it("si la hora se ocupó entre ofrecer y reservar ⇒ 409 slot_taken con alternativas", async () => {
    const c = await clinica();
    const body = await (await get({ conversationId: c.conv, serviceId: c.svcLargo })).json();
    const hueco = body.slots[0];
    await sql`insert into booking (id, organization_id, scheduled_at, duration_minutes, professional_id)
              values (${id("bk")}, ${c.org}, ${hueco.startUtc}, 30, ${c.a})`;
    const r = await send("POST", { conversationId: c.conv, startUtc: hueco.startUtc, serviceId: c.svcLargo });
    expect(r.status).toBe(409);
    const err = await r.json();
    expect(err.error.code).toBe("slot_taken");
    expect(err.slots.length).toBeGreaterThan(0);
  });

  it("mover a otra hora ofrecida; a una no ofrecida ⇒ 409", async () => {
    const c = await clinica();
    const primero = await (await get({ conversationId: c.conv, serviceId: c.svc })).json();
    const r = await send("POST", { conversationId: c.conv, startUtc: primero.slots[0].startUtc, serviceId: c.svc });
    const { bookingId } = await r.json();
    const noOfrecido = await send("PATCH", { conversationId: c.conv, startUtc: "2027-01-08T16:00:00.000Z" });
    expect(noOfrecido.status).toBe(409);
    const otra = await (await get({ conversationId: c.conv, serviceId: c.svc, date: "2027-01-06" })).json();
    const m = await send("PATCH", { conversationId: c.conv, startUtc: otra.slots[0].startUtc });
    expect(m.status).toBe(200);
    const [row] = await sql`select scheduled_at::text as at from booking where id = ${bookingId}`;
    expect(new Date(row!.at + "Z").toISOString()).toBe(otra.slots[0].startUtc);
  });
});

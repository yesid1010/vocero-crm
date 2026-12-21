import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { connect, createOrg, id, type Sql } from "./helpers";

/**
 * fork: 102 — F2-10. El agente conoce los servicios y agenda la duración
 * correcta. Se prueba con un "cerebro simulado" que hace lo mismo que haría
 * un cerebro real: lee el perfil, reconoce el servicio que pidió el paciente
 * por su nombre y pide horarios con ese servicio. Y con un cerebro de los de
 * antes (Nea sin cambios), que no manda servicio: agenda el servicio por
 * defecto de la clínica.
 */

const instancia = vi.hoisted(() => ({ org: "" }));
vi.mock("@/server/bot/auth", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/server/bot/auth")>();
  return { ...real, resolveInstanceOrg: async () => instancia.org };
});

const { getSql } = await import("@/lib/db");
const profileRoute = await import("@/app/api/bot/profile/route");
const availability = await import("@/app/api/bot/availability/route");
const bookings = await import("@/app/api/bot/bookings/route");
const contextRoute = await import("@/app/api/bot/context/route");

const KEY = "clave-de-pruebas-del-cerebro-0123456789";
const NOW = new Date("2027-01-01T12:00:00Z");
const H = { "x-api-key": KEY };

let sql: Sql;
const orgs: string[] = [];

async function clinica(opts: { conDefecto?: boolean; kb?: boolean } = {}) {
  const org = await createOrg(sql);
  orgs.push(org);
  instancia.org = org;
  const h = { start: "08:00", end: "12:00" };
  await sql`insert into calendar_settings (id, organization_id, weekly_hours, timezone, min_notice_hours, max_days_ahead)
            values (${id("cal")}, ${org}, ${sql.json({ mon: [h], tue: [h], wed: [h], thu: [h], fri: [h] })}, 'America/Bogota', 0, 14)`;
  await sql`insert into agent_profile (id, organization_id, name) values (${id("agp")}, ${org}, 'Sofía')`;
  if (opts.kb) {
    await sql`insert into kb_entry (id, organization_id, kind, question, answer)
              values (${id("kb")}, ${org}, 'qa', '¿Dónde quedan?', 'Calle 72 #45-10, Barranquilla')`;
  }
  const limpieza = id("svc");
  const endo = id("svc");
  const valoracion = id("svc");
  const huerfano = id("svc");
  await sql`insert into service (id, organization_id, name, duration_minutes, price_cents, requires_room, is_default) values
    (${limpieza}, ${org}, 'Limpieza', 30, 12000000, false, false),
    (${endo}, ${org}, 'Endodoncia', 90, 35000000, false, false),
    (${valoracion}, ${org}, 'Valoración', 20, null, false, ${opts.conDefecto ?? false}),
    (${huerfano}, ${org}, 'Blanqueamiento', 60, null, false, false)`;
  const a = `pro_a_${org}`;
  const b = `pro_b_${org}`;
  await sql`insert into professional (id, organization_id, name) values (${a}, ${org}, 'Dra. Ana'), (${b}, ${org}, 'Dr. Beto')`;
  await sql`insert into professional_service (organization_id, professional_id, service_id) values
    (${org}, ${a}, ${limpieza}), (${org}, ${b}, ${limpieza}), (${org}, ${a}, ${endo}),
    (${org}, ${a}, ${valoracion}), (${org}, ${b}, ${valoracion})`;
  const contact = id("ct");
  await sql`insert into contact (id, organization_id, name, wa_identity) values (${contact}, ${org}, 'Paciente', ${contact})`;
  const conv = id("cv");
  await sql`insert into conversation (id, organization_id, contact_id) values (${conv}, ${org}, ${contact})`;
  return { org, conv, limpieza, endo, valoracion, a, b };
}

const perfil = async () => (await profileRoute.GET(new Request("http://x/api/bot/profile", { headers: H }))).json();
const huecos = async (q: Record<string, string>) =>
  availability.GET(new Request(`http://x/api/bot/availability?${new URLSearchParams(q)}`, { headers: H }));
const reservar = (body: unknown) =>
  bookings.POST(
    new Request("http://x/api/bot/bookings", {
      method: "POST",
      body: JSON.stringify(body),
      headers: { ...H, "content-type": "application/json" },
    })
  );
const minutos = (s: { startUtc: string; endUtc: string }) => (Date.parse(s.endUtc) - Date.parse(s.startUtc)) / 60_000;

/** El cerebro simulado: encuentra en el perfil el servicio que nombró el paciente. */
function servicioDelMensaje(p: { agenda: { services: { id: string; name: string }[] } }, mensaje: string) {
  const norm = (t: string) => t.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();
  return p.agenda.services.find((s) => norm(mensaje).includes(norm(s.name))) ?? null;
}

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

describe("GET /api/bot/profile", () => {
  it("sin AGENDA_PRO: idéntico al de siempre (sin `agenda`, kb intacto)", async () => {
    vi.stubEnv("AGENDA_PRO", "");
    await clinica({ kb: true });
    const p = await perfil();
    expect(p).not.toHaveProperty("agenda");
    expect(p.kb).toBe("P: ¿Dónde quedan?\nR: Calle 72 #45-10, Barranquilla");
  });

  it("con AGENDA_PRO: el conocimiento termina con los servicios; `agenda` trae ids", async () => {
    const c = await clinica({ kb: true, conDefecto: true });
    const p = await perfil();
    expect(p.kb.startsWith("P: ¿Dónde quedan?")).toBe(true);
    expect(p.kb).toContain("- Limpieza: 30 min, $120.000. Lo atiende: Dr. Beto, Dra. Ana.");
    expect(p.kb).toContain("pregunta qué servicio necesita el paciente");
    // Un servicio que nadie presta no se anuncia.
    expect(p.kb).not.toContain("Blanqueamiento");
    expect(p.agenda.services.map((s: { name: string }) => s.name)).toEqual(["Endodoncia", "Limpieza", "Valoración"]);
    expect(p.agenda.services.find((s: { id: string }) => s.id === c.valoracion).isDefault).toBe(true);
  });

  it("con kb vacío, el bloque de servicios reemplaza el «(knowledge base vacío)»", async () => {
    await clinica();
    const p = await perfil();
    expect(p.kb.startsWith("## Servicios que se agendan")).toBe(true);
  });
});

describe("cerebro simulado: «quiero limpieza» ofrece huecos de la duración correcta", () => {
  it.each([
    ["Hola, quiero una limpieza", 30],
    ["necesito una ENDODONCIA urgente", 90],
  ])("%s ⇒ huecos de %i minutos y la cita queda con ese servicio", async (mensaje, duracion) => {
    const c = await clinica();
    const p = await perfil();
    const servicio = servicioDelMensaje(p, mensaje);
    expect(servicio).not.toBeNull();

    const res = await huecos({ conversationId: c.conv, serviceId: servicio!.id });
    expect(res.status).toBe(200);
    const { slots } = await res.json();
    expect(slots.length).toBeGreaterThan(0);
    expect(slots.every((s: { startUtc: string; endUtc: string }) => minutos(s) === duracion)).toBe(true);

    const r = await reservar({ conversationId: c.conv, startUtc: slots[0].startUtc, serviceId: servicio!.id, agendaId: slots[0].professionalId });
    expect(r.status).toBe(201);
    const [row] = await sql`select service_id, duration_minutes, professional_id from booking where id = ${(await r.json()).bookingId}`;
    expect(row).toEqual({ service_id: servicio!.id, duration_minutes: duracion, professional_id: slots[0].professionalId });
  });
});

describe("cerebro de antes (no manda servicio)", () => {
  it("con servicio por defecto: ofrece y agenda «Valoración» sin cambiar nada del cerebro", async () => {
    const c = await clinica({ conDefecto: true });
    const res = await huecos({ conversationId: c.conv, limit: "6" });
    expect(res.status).toBe(200);
    const { slots } = await res.json();
    expect(slots.every((s: { startUtc: string; endUtc: string }) => minutos(s) === 20)).toBe(true);
    const r = await reservar({ conversationId: c.conv, startUtc: slots[0].startUtc });
    expect(r.status).toBe(201);
    const [row] = await sql`select service_id, duration_minutes from booking where id = ${(await r.json()).bookingId}`;
    expect(row).toEqual({ service_id: c.valoracion, duration_minutes: 20 });
  });

  it("servicio por defecto desactivado ⇒ 422 service_required (no agenda a ciegas)", async () => {
    const c = await clinica({ conDefecto: true });
    await sql`update service set active = false where id = ${c.valoracion}`;
    const res = await huecos({ conversationId: c.conv });
    expect(res.status).toBe(422);
    expect((await res.json()).error.code).toBe("service_required");
  });

  it("`agendaId` (nombre de Nea) funciona como professionalId", async () => {
    const c = await clinica();
    const { slots } = await (await huecos({ conversationId: c.conv, serviceId: c.limpieza, agendaId: c.b })).json();
    expect(slots.every((s: { professionalId: string }) => s.professionalId === c.b)).toBe(true);
  });
});

describe("compatibilidad con Nea (F2-10b)", () => {
  const contexto = async (conv: string) =>
    (await contextRoute.GET(new Request(`http://x/api/bot/context?conversationId=${conv}`, { headers: H }))).json();

  it("el contexto trae booking.agendas (formato de Vocero Cloud) con qué atiende cada uno", async () => {
    const c = await clinica();
    const ctx = await contexto(c.conv);
    expect(ctx.booking.agendas).toEqual([
      { id: c.b, name: "Dr. Beto", description: "Atiende: Limpieza, Valoración" },
      { id: c.a, name: "Dra. Ana", description: "Atiende: Endodoncia, Limpieza, Valoración" },
    ]);
  });

  it("sin AGENDA_PRO el contexto no trae agendas", async () => {
    vi.stubEnv("AGENDA_PRO", "");
    const c = await clinica();
    const ctx = await contexto(c.conv);
    expect(ctx.booking?.agendas).toBeUndefined();
  });

  it("cada hueco trae agenda.name (Nea lo usa para decir «con quién»)", async () => {
    const c = await clinica();
    const { slots } = await (await huecos({ conversationId: c.conv, serviceId: c.endo })).json();
    expect(slots[0].agenda).toEqual({ id: c.a, name: "Dra. Ana" });
  });

  it("reservar SIN repetir servicio ni profesional usa lo que se ofreció (no el servicio por defecto)", async () => {
    const c = await clinica({ conDefecto: true });
    const { slots } = await (await huecos({ conversationId: c.conv, serviceId: c.limpieza, agendaId: c.b })).json();
    const r = await reservar({ conversationId: c.conv, startUtc: slots[2].startUtc });
    expect(r.status).toBe(201);
    const [row] = await sql`select service_id, professional_id, duration_minutes from booking where id = ${(await r.json()).bookingId}`;
    expect(row).toEqual({ service_id: c.limpieza, professional_id: c.b, duration_minutes: 30 });
  });

  it("las alternativas de un slot_taken también quedan con su servicio", async () => {
    const c = await clinica({ conDefecto: true });
    const { slots } = await (await huecos({ conversationId: c.conv, serviceId: c.endo })).json();
    await sql`insert into booking (id, organization_id, scheduled_at, duration_minutes, professional_id)
              values (${id("bk")}, ${c.org}, ${slots[0].startUtc}, 30, ${c.a})`;
    const r = await reservar({ conversationId: c.conv, startUtc: slots[0].startUtc });
    expect(r.status).toBe(409);
    const alt = (await r.json()).slots[0];
    const r2 = await reservar({ conversationId: c.conv, startUtc: alt.startUtc });
    expect(r2.status).toBe(201);
    const [row] = await sql`select service_id, duration_minutes from booking where id = ${(await r2.json()).bookingId}`;
    expect(row).toEqual({ service_id: c.endo, duration_minutes: 90 });
  });
});

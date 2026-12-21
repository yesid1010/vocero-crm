import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { connect, createOrg, id, type Sql } from "./helpers";

/** fork: 104 — F4-01. El kit odontológico contra Postgres real. */

const { getSql } = await import("@/lib/db");
const kit = await import("@/server/fork/kit-odontologia");

let sql: Sql;
const orgs: string[] = [];

async function clinica() {
  const org = await createOrg(sql);
  orgs.push(org);
  const h = { start: "08:00", end: "12:00" };
  await sql`insert into calendar_settings (id, organization_id, weekly_hours, timezone) values (${id("cal")}, ${org}, ${sql.json({ mon: [h] })}, 'America/Bogota')`;
  await sql`insert into agent_profile (id, organization_id, name, tone) values (${id("agp")}, ${org}, 'Sofía', 'Muy formal')`;
  return org;
}

beforeAll(() => {
  sql = connect(1);
});
beforeEach(() => {
  vi.stubEnv("AGENDA", "on");
  vi.stubEnv("AGENDA_PRO", "");
});
afterAll(async () => {
  vi.unstubAllEnvs();
  for (const o of orgs) await sql`delete from organization where id = ${o}`;
  await sql.end();
  await getSql().end();
});

describe("kit odontológico", () => {
  it("carga el rol, el conocimiento y las respuestas sin pisar lo de la clínica; dos veces no duplica", async () => {
    const org = await clinica();
    await sql`insert into kb_entry (id, organization_id, kind, question, answer) values (${id("kb")}, ${org}, 'qa', '¿Qué es la cita de VALORACIÓN?', 'La nuestra es gratis')`;
    await sql`insert into quick_reply (id, organization_id, atajo, texto) values (${id("qr")}, ${org}, 'bienvenida', 'Hola, soy de la clínica')`;

    const r1 = await kit.aplicarKitOdontologia(org, { telefonoUrgencias: "+57 300 123 4567" });
    expect(r1.kb).toEqual({ creadas: kit.KB_ODONTOLOGIA.length - 1, existentes: 1 });
    expect(r1.respuestas).toEqual({ creadas: kit.RESPUESTAS_ODONTOLOGIA.length - 1, existentes: 1 });
    expect(r1.servicios).toBeNull(); // sin AGENDA_PRO
    expect(r1.pendientes.some((p) => p.includes("teléfono de urgencias"))).toBe(false);

    const [p] = await sql`select role, tone, greeting, urgency_phone, tools from agent_profile where organization_id = ${org}`;
    expect(p).toMatchObject({ role: "odontologia", tone: "Muy formal", urgency_phone: "+57 300 123 4567" });
    expect(p!.greeting).toMatch(/asistente de la clínica/);
    expect(p!.tools).toContain("agendar");
    const [valoracion] = await sql`select answer from kb_entry where organization_id = ${org} and question ilike '%valoraci%'`;
    expect(valoracion!.answer).toBe("La nuestra es gratis");
    const [bienvenida] = await sql`select texto from quick_reply where organization_id = ${org} and atajo = 'bienvenida'`;
    expect(bienvenida!.texto).toBe("Hola, soy de la clínica");

    const r2 = await kit.aplicarKitOdontologia(org);
    expect(r2.kb.creadas).toBe(0);
    expect(r2.respuestas.creadas).toBe(0);
    const n = (await sql`select count(*)::int as n from kb_entry where organization_id = ${org}`)[0]!.n as number;
    expect(n).toBe(kit.KB_ODONTOLOGIA.length);
    // Sin teléfono en la segunda corrida, no se borra el que había.
    const [p2] = await sql`select urgency_phone from agent_profile where organization_id = ${org}`;
    expect(p2!.urgency_phone).toBe("+57 300 123 4567");
  });

  it("sin teléfono lo deja como pendiente", async () => {
    const org = await clinica();
    const r = await kit.aplicarKitOdontologia(org);
    expect(r.pendientes.some((p) => p.includes("teléfono de urgencias"))).toBe(true);
  });

  it("con AGENDA_PRO crea los servicios, una unidad y se los asigna al profesional; no duplica", async () => {
    vi.stubEnv("AGENDA_PRO", "on");
    const org = await clinica();
    const r1 = await kit.aplicarKitOdontologia(org);
    expect(r1.servicios).toEqual({ creados: kit.SERVICIOS_ODONTOLOGIA.length, existentes: 0 });
    const servicios = await sql`select name, duration_minutes, buffer_minutes, is_default, price_cents from service where organization_id = ${org} order by name`;
    expect(servicios).toHaveLength(kit.SERVICIOS_ODONTOLOGIA.length);
    expect(servicios.find((s) => s.name === "Endodoncia")).toMatchObject({ duration_minutes: 90, buffer_minutes: 15, price_cents: null });
    expect(servicios.filter((s) => s.is_default).map((s) => s.name)).toEqual(["Valoración"]);
    const unidades = (await sql`select count(*)::int as unidades from room where organization_id = ${org} and active`)[0]!.unidades as number;
    expect(unidades).toBe(1);
    const asignados = (await sql`select count(*)::int as asignados from professional_service where organization_id = ${org}`)[0]!.asignados as number;
    expect(asignados).toBe(kit.SERVICIOS_ODONTOLOGIA.length);
    expect(r1.pendientes.some((p) => p.startsWith("Agenda:"))).toBe(true);

    const r2 = await kit.aplicarKitOdontologia(org);
    expect(r2.servicios).toEqual({ creados: 0, existentes: kit.SERVICIOS_ODONTOLOGIA.length });
    const total = (await sql`select count(*)::int as total from service where organization_id = ${org}`)[0]!.total as number;
    expect(total).toBe(kit.SERVICIOS_ODONTOLOGIA.length);
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { connect, createOrg, id, type Sql } from "./helpers";

/** fork: 103 — F3-02 y F3-03. Confirmación manual y configuración de recordatorios. */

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
const settings = await import("@/app/api/recordatorios/settings/route");
const confirm = await import("@/app/api/recordatorios/bookings/[id]/confirm/route");

let sql: Sql;
const orgs: string[] = [];

async function org(role = "owner") {
  const o = await createOrg(sql);
  orgs.push(o);
  sesion.actual = { userId: "u", organizationId: o, role };
  return o;
}
async function plantilla(o: string, status = "approved") {
  const t = id("tpl");
  await sql`insert into template (id, organization_id, name, language, category, body, status)
            values (${t}, ${o}, ${"recordatorio_" + t}, 'es', 'UTILITY', 'Hola {{1}}, tu cita de {{2}} es el {{3}}', ${status})`;
  return t;
}
const put = (body: unknown) =>
  settings.PUT(new Request("http://x", { method: "PUT", body: JSON.stringify(body), headers: { "content-type": "application/json" } }));
const p = (v: string) => ({ params: Promise.resolve({ id: v }) });

beforeAll(() => {
  sql = connect(1);
});
beforeEach(() => {
  vi.stubEnv("AGENDA", "on");
  vi.stubEnv("RECORDATORIOS", "on");
});
afterAll(async () => {
  vi.unstubAllEnvs();
  for (const o of orgs) await sql`delete from organization where id = ${o}`;
  await sql.end();
  await getSql().end();
});

describe("configuración de recordatorios", () => {
  it("sin fila: apagados por defecto", async () => {
    await org();
    const r = await (await settings.GET()).json();
    expect(r.settings).toEqual({ enabled: false, templateId: null, send24h: true, send2h: true });
  });

  it("activa con plantilla aprobada; rechaza activar sin plantilla, con una no aprobada o de otra org", async () => {
    const otra = await org();
    const ajena = await plantilla(otra);
    const o = await org();
    const ok = await plantilla(o);
    const pendiente = await plantilla(o, "pending");
    expect((await put({ enabled: true, templateId: null, send24h: true, send2h: true })).status).toBe(422);
    expect((await put({ enabled: true, templateId: pendiente, send24h: true, send2h: true })).status).toBe(422);
    expect((await put({ enabled: true, templateId: ajena, send24h: true, send2h: true })).status).toBe(404);
    expect((await put({ enabled: true, templateId: ok, send24h: false, send2h: false })).status).toBe(422);
    const r = await put({ enabled: true, templateId: ok, send24h: true, send2h: false });
    expect(r.status).toBe(200);
    expect((await r.json()).settings).toEqual({ enabled: true, templateId: ok, send24h: true, send2h: false });
    // segunda vez: actualiza la misma fila
    await put({ enabled: false, templateId: ok, send24h: true, send2h: true });
    const [n] = await sql`select count(*)::int as n from reminder_settings where organization_id = ${o}`;
    expect(n!.n).toBe(1);
  });

  it("un member puede ver pero no cambiar (403); sin la bandera, 404", async () => {
    await org("member");
    expect((await settings.GET()).status).toBe(200);
    expect((await put({ enabled: false, templateId: null, send24h: true, send2h: true })).status).toBe(403);
    vi.stubEnv("RECORDATORIOS", "");
    expect((await settings.GET()).status).toBe(404);
  });
});

describe("confirmar una cita (recepción)", () => {
  it("marca confirmed_at una sola vez; no confirma canceladas ni de otra org", async () => {
    const o = await org("member");
    const b = id("bk");
    await sql`insert into booking (id, organization_id, scheduled_at, duration_minutes) values (${b}, ${o}, '2027-01-04T14:00:00Z', 30)`;
    const r1 = await confirm.POST(new Request("http://x", { method: "POST" }), p(b));
    expect(r1.status).toBe(200);
    const primera = (await r1.json()).confirmedAt;
    const r2 = await confirm.POST(new Request("http://x", { method: "POST" }), p(b));
    expect((await r2.json()).confirmedAt).toBe(primera);
    const [row] = await sql`select confirmed_via, status from booking where id = ${b}`;
    expect(row).toEqual({ confirmed_via: "recepcion", status: "agendada" });

    const cancelada = id("bk");
    await sql`insert into booking (id, organization_id, scheduled_at, duration_minutes, status) values (${cancelada}, ${o}, '2027-01-04T15:00:00Z', 30, 'cancelada')`;
    expect((await confirm.POST(new Request("http://x", { method: "POST" }), p(cancelada))).status).toBe(422);

    await org();
    expect((await confirm.POST(new Request("http://x", { method: "POST" }), p(b))).status).toBe(404);
  });
});

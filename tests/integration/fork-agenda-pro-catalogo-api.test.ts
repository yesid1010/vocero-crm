import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { connect, createOrg, id, type Sql } from "./helpers";

/**
 * fork: 102 — F2-08. API de administración del catálogo, por las rutas reales
 * (Next route handlers) contra Postgres real. Solo la sesión es simulada.
 */

const sesion = vi.hoisted(() => ({
  actual: null as { userId: string; organizationId: string; role: string } | null,
}));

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
const pros = await import("@/app/api/agenda-pro/professionals/route");
const pro = await import("@/app/api/agenda-pro/professionals/[id]/route");
const proSvcs = await import("@/app/api/agenda-pro/professionals/[id]/services/route");
const proHours = await import("@/app/api/agenda-pro/professionals/[id]/hours/route");
const rooms = await import("@/app/api/agenda-pro/rooms/route");
const room = await import("@/app/api/agenda-pro/rooms/[id]/route");
const svcs = await import("@/app/api/agenda-pro/services/route");
const svc = await import("@/app/api/agenda-pro/services/[id]/route");
const svcRooms = await import("@/app/api/agenda-pro/services/[id]/rooms/route");
const calSettings = await import("@/app/api/calendar/settings/route");

let sql: Sql;
const orgs: string[] = [];
const users: string[] = [];

async function org() {
  const o = await createOrg(sql);
  orgs.push(o);
  return o;
}

async function usuario(orgId: string, role = "member") {
  const u = id("usr");
  await sql`insert into "user" (id, name, email) values (${u}, 'U', ${u + "@prueba.test"})`;
  await sql`insert into member (id, organization_id, user_id, role) values (${id("mem")}, ${orgId}, ${u}, ${role})`;
  users.push(u);
  return u;
}

const como = (organizationId: string, role: string, userId = "usr_x") => {
  sesion.actual = { userId, organizationId, role };
};

const json = (body: unknown, method = "POST") =>
  new Request("http://x/api", { method, body: JSON.stringify(body), headers: { "content-type": "application/json" } });
const p = (idv: string) => ({ params: Promise.resolve({ id: idv }) });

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
  for (const u of users) await sql`delete from "user" where id = ${u}`;
  await sql.end();
  await getSql().end();
});

describe("bandera y permisos", () => {
  it("con AGENDA_PRO apagada toda la superficie responde 404", async () => {
    const o = await org();
    como(o, "owner");
    vi.stubEnv("AGENDA_PRO", "");
    expect((await pros.GET()).status).toBe(404);
    expect((await rooms.POST(json({ name: "U1" }))).status).toBe(404);
    expect((await svc.PATCH(json({ name: "x" }, "PATCH"), p("svc_x"))).status).toBe(404);
  });

  it("sin sesión ⇒ 401", async () => {
    sesion.actual = null;
    expect((await rooms.GET()).status).toBe(401);
  });

  it("un member puede ver el catálogo pero no cambiarlo (403)", async () => {
    const o = await org();
    como(o, "member");
    expect((await rooms.GET()).status).toBe(200);
    expect((await pros.GET()).status).toBe(200);
    expect((await svcs.GET()).status).toBe(200);
    expect((await rooms.POST(json({ name: "U1" }))).status).toBe(403);
    expect((await pros.POST(json({ name: "Dra" }))).status).toBe(403);
    expect((await svcs.POST(json({ name: "Limpieza", durationMinutes: 30 }))).status).toBe(403);
  });

  it("cambiar el horario general de la agenda ahora exige owner/admin", async () => {
    const o = await org();
    como(o, "member");
    const res = await calSettings.PUT(json({ timezone: "America/Bogota" }, "PUT"));
    expect(res.status).toBe(403);
  });
});

describe("unidades", () => {
  it("crear, nombre repetido sin distinguir mayúsculas (409), editar y borrar", async () => {
    const o = await org();
    como(o, "admin");
    const c = await rooms.POST(json({ name: "Unidad 1" }));
    expect(c.status).toBe(201);
    const { room: r } = await c.json();
    expect((await rooms.POST(json({ name: "  unidad 1 " }))).status).toBe(409);
    const e = await room.PATCH(json({ name: "Sillón A", active: false }, "PATCH"), p(r.id));
    expect((await e.json()).room).toMatchObject({ name: "Sillón A", active: false });
    expect((await room.DELETE(new Request("http://x"), p(r.id))).status).toBe(204);
  });

  it("borrar una unidad con citas ⇒ 409 (se desactiva)", async () => {
    const o = await org();
    como(o, "owner");
    const { room: r } = await (await rooms.POST(json({ name: "U1" }))).json();
    await sql`insert into booking (id, organization_id, scheduled_at, duration_minutes, room_id)
              values (${id("bk")}, ${o}, '2027-01-04 14:00', 30, ${r.id})`;
    const res = await room.DELETE(new Request("http://x"), p(r.id));
    expect(res.status).toBe(409);
  });

  it("una unidad de otra organización ⇒ 404", async () => {
    const a = await org();
    const b = await org();
    como(b, "owner");
    const { room: r } = await (await rooms.POST(json({ name: "U1" }))).json();
    como(a, "owner");
    expect((await room.PATCH(json({ name: "robada" }, "PATCH"), p(r.id))).status).toBe(404);
    expect((await room.DELETE(new Request("http://x"), p(r.id))).status).toBe(404);
  });

  it("body inválido ⇒ 422", async () => {
    const o = await org();
    como(o, "owner");
    expect((await rooms.POST(json({ name: "" }))).status).toBe(422);
    expect((await rooms.POST(json({ name: "x".repeat(81) }))).status).toBe(422);
  });
});

describe("servicios", () => {
  it("valida duración (múltiplo de 5, 5–480) y buffer ≤ 120", async () => {
    const o = await org();
    como(o, "owner");
    expect((await svcs.POST(json({ name: "A", durationMinutes: 7 }))).status).toBe(422);
    expect((await svcs.POST(json({ name: "A", durationMinutes: 500 }))).status).toBe(422);
    expect((await svcs.POST(json({ name: "A", durationMinutes: 30, bufferMinutes: 200 }))).status).toBe(422);
    const ok = await svcs.POST(json({ name: "Endodoncia", durationMinutes: 90, bufferMinutes: 15, priceCents: 35000000 }));
    expect(ok.status).toBe(201);
    expect((await ok.json()).service).toMatchObject({ durationMinutes: 90, bufferMinutes: 15, requiresRoom: true });
  });

  it("asignar unidades: solo de la organización; lista vacía = cualquiera", async () => {
    const a = await org();
    const b = await org();
    como(b, "owner");
    const { room: ajena } = await (await rooms.POST(json({ name: "U-B" }))).json();
    como(a, "owner");
    const { service: s } = await (await svcs.POST(json({ name: "Limpieza", durationMinutes: 30 }))).json();
    const { room: r1 } = await (await rooms.POST(json({ name: "U1" }))).json();
    expect((await svcRooms.PUT(json({ ids: [r1.id, ajena.id] }, "PUT"), p(s.id))).status).toBe(404);
    const ok = await svcRooms.PUT(json({ ids: [r1.id, r1.id] }, "PUT"), p(s.id));
    expect((await ok.json()).roomIds).toEqual([r1.id]);
    const lista = await (await svcs.GET()).json();
    expect(lista.services[0].roomIds).toEqual([r1.id]);
    const vacio = await svcRooms.PUT(json({ ids: [] }, "PUT"), p(s.id));
    expect((await vacio.json()).roomIds).toEqual([]);
  });

  it("cambiar la duración de un servicio no toca citas ya creadas (R1)", async () => {
    const o = await org();
    como(o, "owner");
    const { service: s } = await (await svcs.POST(json({ name: "Limpieza", durationMinutes: 30 }))).json();
    const b = id("bk");
    await sql`insert into booking (id, organization_id, scheduled_at, duration_minutes, service_id)
              values (${b}, ${o}, '2027-01-04 14:00', 30, ${s.id})`;
    await svc.PATCH(json({ durationMinutes: 60 }, "PATCH"), p(s.id));
    const [row] = await sql`select duration_minutes from booking where id = ${b}`;
    expect(row!.duration_minutes).toBe(30);
    expect((await svc.DELETE(new Request("http://x"), p(s.id))).status).toBe(409);
  });
});

describe("servicios — por defecto y PATCH parcial (F2-10)", () => {
  it("PATCH de solo el nombre conserva buffer, sillón y por defecto", async () => {
    const o = await org();
    como(o, "owner");
    const { service: s } = await (
      await svcs.POST(json({ name: "Limpieza", durationMinutes: 30, bufferMinutes: 15, requiresRoom: false, isDefault: true }))
    ).json();
    const r = await (await svc.PATCH(json({ name: "Profilaxis" }, "PATCH"), p(s.id))).json();
    expect(r.service).toMatchObject({ name: "Profilaxis", bufferMinutes: 15, requiresRoom: false, isDefault: true });
  });

  it("solo un servicio por defecto: marcar otro desmarca el anterior", async () => {
    const o = await org();
    como(o, "owner");
    const { service: a } = await (await svcs.POST(json({ name: "Valoración", durationMinutes: 20, isDefault: true }))).json();
    const { service: b } = await (await svcs.POST(json({ name: "Control", durationMinutes: 20, isDefault: true }))).json();
    const lista = (await (await svcs.GET()).json()).services as { id: string; isDefault: boolean }[];
    expect(lista.filter((x) => x.isDefault).map((x) => x.id)).toEqual([b.id]);
    await svc.PATCH(json({ isDefault: true }, "PATCH"), p(a.id));
    const otra = (await (await svcs.GET()).json()).services as { id: string; isDefault: boolean }[];
    expect(otra.filter((x) => x.isDefault).map((x) => x.id)).toEqual([a.id]);
  });
});

describe("profesionales", () => {
  it("crear con horario propio; franjas solapadas o mal escritas ⇒ 422", async () => {
    const o = await org();
    como(o, "owner");
    const bad = await pros.POST(json({ name: "Dra", weeklyHours: { mon: [{ start: "08:00", end: "12:00" }, { start: "11:00", end: "13:00" }] } }));
    expect(bad.status).toBe(422);
    expect((await pros.POST(json({ name: "Dra", weeklyHours: { mon: [{ start: "8:00", end: "12:00" }] } }))).status).toBe(422);
    expect((await pros.POST(json({ name: "Dra", color: "rojo" }))).status).toBe(422);
    const ok = await pros.POST(json({ name: "Dra. Pérez", specialty: "Endodoncia", color: "#0D5BFF", weeklyHours: { mon: [{ start: "08:00", end: "12:00" }] } }));
    expect(ok.status).toBe(201);
  });

  it("vincular un usuario que no es del equipo ⇒ 422; del equipo ⇒ ok y solo una vez (409)", async () => {
    const o = await org();
    const otra = await org();
    const extraño = await usuario(otra);
    const deAqui = await usuario(o);
    como(o, "owner");
    expect((await pros.POST(json({ name: "X", userId: extraño }))).status).toBe(422);
    expect((await pros.POST(json({ name: "Dra", userId: deAqui }))).status).toBe(201);
    expect((await pros.POST(json({ name: "Dra 2", userId: deAqui }))).status).toBe(409);
  });

  it("asignar servicios: de otra organización ⇒ 404; la lista refleja la asignación", async () => {
    const a = await org();
    const b = await org();
    como(b, "owner");
    const { service: ajeno } = await (await svcs.POST(json({ name: "S-B", durationMinutes: 30 }))).json();
    como(a, "owner");
    const { service: s } = await (await svcs.POST(json({ name: "Limpieza", durationMinutes: 30 }))).json();
    const { professional: d } = await (await pros.POST(json({ name: "Dra" }))).json();
    expect((await proSvcs.PUT(json({ ids: [ajeno.id] }, "PUT"), p(d.id))).status).toBe(404);
    expect((await proSvcs.PUT(json({ ids: [s.id] }, "PUT"), p(d.id))).status).toBe(200);
    const lista = await (await pros.GET()).json();
    expect(lista.professionals[0].serviceIds).toEqual([s.id]);
  });

  it("desactivar devuelve cuántas citas futuras tiene (R9); borrar con citas ⇒ 409", async () => {
    const o = await org();
    como(o, "owner");
    const { professional: d } = await (await pros.POST(json({ name: "Dra" }))).json();
    await sql`insert into booking (id, organization_id, scheduled_at, duration_minutes, professional_id)
              values (${id("bk")}, ${o}, now() + interval '3 days', 30, ${d.id}),
                     (${id("bk")}, ${o}, now() - interval '3 days', 30, ${d.id})`;
    const res = await pro.PATCH(json({ active: false }, "PATCH"), p(d.id));
    expect(await res.json()).toMatchObject({ professional: { active: false }, citasFuturas: 1 });
    expect((await pro.DELETE(new Request("http://x"), p(d.id))).status).toBe(409);
  });

  it("borrar un profesional sin citas ⇒ 204; de otra organización ⇒ 404", async () => {
    const a = await org();
    const b = await org();
    como(a, "owner");
    const { professional: d } = await (await pros.POST(json({ name: "Dra" }))).json();
    como(b, "owner");
    expect((await pro.DELETE(new Request("http://x"), p(d.id))).status).toBe(404);
    como(a, "owner");
    expect((await pro.DELETE(new Request("http://x"), p(d.id))).status).toBe(204);
  });
});

describe("horario propio del profesional", () => {
  it("el profesional vinculado (aunque sea member) cambia SU horario; otro member no", async () => {
    const o = await org();
    const doc = await usuario(o, "member");
    const otro = await usuario(o, "member");
    como(o, "owner");
    const { professional: d } = await (await pros.POST(json({ name: "Dra", userId: doc }))).json();

    como(o, "member", otro);
    const prohibido = await proHours.PUT(json({ weeklyHours: { mon: [{ start: "08:00", end: "10:00" }] } }, "PUT"), p(d.id));
    expect(prohibido.status).toBe(403);

    como(o, "member", doc);
    const ok = await proHours.PUT(json({ weeklyHours: { mon: [{ start: "08:00", end: "10:00" }] } }, "PUT"), p(d.id));
    expect(ok.status).toBe(200);
    expect((await ok.json()).professional.weeklyHours).toEqual({ mon: [{ start: "08:00", end: "10:00" }] });

    const hereda = await proHours.PUT(json({ weeklyHours: null }, "PUT"), p(d.id));
    expect((await hereda.json()).professional.weeklyHours).toBeNull();
  });

  it("el profesional de otra organización ⇒ 403/404 sin fuga", async () => {
    const a = await org();
    const b = await org();
    como(b, "owner");
    const { professional: d } = await (await pros.POST(json({ name: "Dra" }))).json();
    como(a, "owner");
    const res = await proHours.PUT(json({ weeklyHours: null }, "PUT"), p(d.id));
    expect(res.status).toBe(404);
    como(a, "member");
    expect((await proHours.PUT(json({ weeklyHours: null }, "PUT"), p(d.id))).status).toBe(403);
  });
});

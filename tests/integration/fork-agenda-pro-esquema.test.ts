import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  connect,
  createOrg,
  expectPgError,
  id,
  pgCode,
  type Sql,
} from "./helpers";

/**
 * fork: 102 — F2-02. La base es la última línea contra choques y fugas entre
 * organizaciones. Cada caso corresponde a una regla de
 * specs/102-agenda-multiprofesional/spec.md.
 *
 * SQLSTATE usados: 23P01 exclusion_violation · 23505 unique_violation ·
 * 23503 foreign_key_violation · 23514 check_violation · 428C9 generated_always.
 */

let sql: Sql;
const orgs: string[] = [];

async function org(): Promise<string> {
  const o = await createOrg(sql);
  orgs.push(o);
  return o;
}

async function professional(orgId: string, name = "Dra. Pérez") {
  const p = id("pro");
  await sql`insert into professional (id, organization_id, name) values (${p}, ${orgId}, ${name})`;
  return p;
}

async function room(orgId: string, name = "Unidad 1") {
  const r = id("room");
  await sql`insert into room (id, organization_id, name) values (${r}, ${orgId}, ${name})`;
  return r;
}

async function service(orgId: string, durationMinutes = 30, bufferMinutes = 0) {
  const s = id("svc");
  await sql`insert into service (id, organization_id, name, duration_minutes, buffer_minutes)
            values (${s}, ${orgId}, ${"Servicio " + s}, ${durationMinutes}, ${bufferMinutes})`;
  return s;
}

type BookingInput = {
  orgId: string;
  at: string; // ISO UTC
  minutes?: number;
  buffer?: number;
  professionalId?: string | null;
  roomId?: string | null;
  serviceId?: string | null;
  status?: "agendada" | "realizada" | "no_show" | "cancelada";
  isTest?: boolean;
  db?: Sql;
};

async function booking(b: BookingInput): Promise<string> {
  const bid = id("bk");
  const db = b.db ?? sql;
  await db`insert into booking
      (id, organization_id, scheduled_at, duration_minutes, buffer_minutes,
       professional_id, room_id, service_id, status, is_test)
    values
      (${bid}, ${b.orgId}, ${b.at}, ${b.minutes ?? 30}, ${b.buffer ?? 0},
       ${b.professionalId ?? null}, ${b.roomId ?? null}, ${b.serviceId ?? null},
       ${b.status ?? "agendada"}, ${b.isTest ?? false})`;
  return bid;
}

beforeAll(() => {
  sql = connect(1);
});

afterAll(async () => {
  // Borrar la organización también prueba que la cascada no choca con las FKs
  // NO ACTION de booking → professional/service/room.
  for (const o of orgs) await sql`delete from organization where id = ${o}`;
  await sql.end();
});

describe("102 · anti-choque por profesional (EXCLUDE)", () => {
  it("acepta citas contiguas del mismo profesional ('[)')", async () => {
    const o = await org();
    const p = await professional(o);
    await booking({ orgId: o, at: "2027-01-04T14:00:00Z", minutes: 60, professionalId: p });
    await booking({ orgId: o, at: "2027-01-04T15:00:00Z", minutes: 60, professionalId: p });
  });

  it("rechaza un solapamiento parcial (9:00–10:00 vs 9:30)", async () => {
    const o = await org();
    const p = await professional(o);
    await booking({ orgId: o, at: "2027-01-04T14:00:00Z", minutes: 60, professionalId: p });
    await expectPgError(
      booking({ orgId: o, at: "2027-01-04T14:30:00Z", minutes: 30, professionalId: p }),
      "23P01"
    );
  });

  it("rechaza una cita contenida dentro de otra", async () => {
    const o = await org();
    const p = await professional(o);
    await booking({ orgId: o, at: "2027-01-04T14:00:00Z", minutes: 90, professionalId: p });
    await expectPgError(
      booking({ orgId: o, at: "2027-01-04T14:15:00Z", minutes: 15, professionalId: p }),
      "23P01"
    );
  });

  it("el buffer de esterilización ocupa al profesional (R2)", async () => {
    const o = await org();
    const p = await professional(o);
    await booking({ orgId: o, at: "2027-01-04T14:00:00Z", minutes: 30, buffer: 15, professionalId: p });
    await expectPgError(
      booking({ orgId: o, at: "2027-01-04T14:40:00Z", professionalId: p }),
      "23P01"
    );
    await booking({ orgId: o, at: "2027-01-04T14:45:00Z", professionalId: p });
  });

  it("permite la misma hora con profesionales distintos (antes imposible)", async () => {
    const o = await org();
    const a = await professional(o, "Dra. A");
    const b = await professional(o, "Dr. B");
    await booking({ orgId: o, at: "2027-01-04T14:00:00Z", professionalId: a });
    await booking({ orgId: o, at: "2027-01-04T14:00:00Z", professionalId: b });
  });

  it("canceladas, no_show y de prueba no ocupan agenda (R8)", async () => {
    const o = await org();
    const p = await professional(o);
    await booking({ orgId: o, at: "2027-01-04T14:00:00Z", professionalId: p, status: "cancelada" });
    await booking({ orgId: o, at: "2027-01-04T14:00:00Z", professionalId: p, status: "no_show" });
    await booking({ orgId: o, at: "2027-01-04T14:00:00Z", professionalId: p, isTest: true });
    await booking({ orgId: o, at: "2027-01-04T14:00:00Z", professionalId: p });
  });

  it("reactivar una cancelada encima de otra activa se rechaza", async () => {
    const o = await org();
    const p = await professional(o);
    const cancelada = await booking({
      orgId: o,
      at: "2027-01-04T14:00:00Z",
      professionalId: p,
      status: "cancelada",
    });
    await booking({ orgId: o, at: "2027-01-04T14:00:00Z", professionalId: p });
    await expectPgError(
      sql`update booking set status = 'agendada' where id = ${cancelada}`,
      "23P01"
    );
  });

  it("reprogramar la propia cita no choca consigo misma", async () => {
    const o = await org();
    const p = await professional(o);
    const b = await booking({ orgId: o, at: "2027-01-04T14:00:00Z", minutes: 60, professionalId: p });
    await sql`update booking set scheduled_at = '2027-01-04T14:30:00Z' where id = ${b}`;
    const [row] = await sql`select occupied_until::text as fin from booking where id = ${b}`;
    expect(row!.fin).toBe("2027-01-04 15:30:00");
  });

  it("organizaciones distintas no se bloquean entre sí", async () => {
    const o1 = await org();
    const o2 = await org();
    const r1 = await room(o1);
    const r2 = await room(o2);
    await booking({ orgId: o1, at: "2027-01-04T14:00:00Z", roomId: r1 });
    await booking({ orgId: o2, at: "2027-01-04T14:00:00Z", roomId: r2 });
  });
});

describe("102 · anti-choque por unidad (EXCLUDE)", () => {
  it("dos profesionales no pueden usar la misma unidad a la vez", async () => {
    const o = await org();
    const a = await professional(o, "Dra. A");
    const b = await professional(o, "Dr. B");
    const r = await room(o);
    await booking({ orgId: o, at: "2027-01-04T14:00:00Z", minutes: 60, professionalId: a, roomId: r });
    await expectPgError(
      booking({ orgId: o, at: "2027-01-04T14:30:00Z", professionalId: b, roomId: r }),
      "23P01"
    );
  });

  it("dos unidades distintas sí pueden usarse a la vez", async () => {
    const o = await org();
    const a = await professional(o, "Dra. A");
    const b = await professional(o, "Dr. B");
    const r1 = await room(o, "Unidad 1");
    const r2 = await room(o, "Unidad 2");
    await booking({ orgId: o, at: "2027-01-04T14:00:00Z", professionalId: a, roomId: r1 });
    await booking({ orgId: o, at: "2027-01-04T14:00:00Z", professionalId: b, roomId: r2 });
  });
});

describe("102 · modo simple intacto (AGENDA_PRO apagada)", () => {
  it("sin profesional, dos citas en el mismo instante siguen dando 23505", async () => {
    const o = await org();
    await booking({ orgId: o, at: "2027-01-04T14:00:00Z" });
    await expectPgError(booking({ orgId: o, at: "2027-01-04T14:00:00Z" }), "23505");
  });

  it("una cita simple y una con profesional a la misma hora conviven", async () => {
    const o = await org();
    const p = await professional(o);
    await booking({ orgId: o, at: "2027-01-04T14:00:00Z" });
    await booking({ orgId: o, at: "2027-01-04T14:00:00Z", professionalId: p });
  });

  it("buffer_minutes vale 0 por defecto y occupied_until = inicio + duración", async () => {
    const o = await org();
    const b = id("bk");
    await sql`insert into booking (id, organization_id, scheduled_at, duration_minutes)
              values (${b}, ${o}, '2027-01-04T14:00:00Z', 45)`;
    // ::text: `timestamp` sin zona se compara tal cual, sin depender del TZ
    // del proceso que corre la prueba.
    const [row] = await sql`select buffer_minutes, occupied_until::text as fin from booking where id = ${b}`;
    expect(row!.buffer_minutes).toBe(0);
    expect(row!.fin).toBe("2027-01-04 14:45:00");
  });
});

describe("102 · aislamiento entre organizaciones (FKs compuestas)", () => {
  it("una cita no puede apuntar al profesional de otra organización", async () => {
    const o1 = await org();
    const o2 = await org();
    const ajeno = await professional(o2);
    await expectPgError(
      booking({ orgId: o1, at: "2027-01-04T14:00:00Z", professionalId: ajeno }),
      "23503"
    );
  });

  it("ni al servicio ni a la unidad de otra organización", async () => {
    const o1 = await org();
    const o2 = await org();
    const s = await service(o2);
    const r = await room(o2);
    await expectPgError(
      booking({ orgId: o1, at: "2027-01-04T14:00:00Z", serviceId: s }),
      "23503"
    );
    await expectPgError(
      booking({ orgId: o1, at: "2027-01-04T15:00:00Z", roomId: r }),
      "23503"
    );
  });

  it("no se puede mover una cita a otra organización conservando el profesional", async () => {
    const o1 = await org();
    const o2 = await org();
    const p = await professional(o1);
    const b = await booking({ orgId: o1, at: "2027-01-04T14:00:00Z", professionalId: p });
    await expectPgError(
      sql`update booking set organization_id = ${o2} where id = ${b}`,
      "23503"
    );
  });

  it("las tablas puente tampoco cruzan organizaciones", async () => {
    const o1 = await org();
    const o2 = await org();
    const p = await professional(o1);
    const s = await service(o2);
    const r = await room(o2);
    await expectPgError(
      sql`insert into professional_service (organization_id, professional_id, service_id)
          values (${o1}, ${p}, ${s})`,
      "23503"
    );
    await expectPgError(
      sql`insert into service_room (organization_id, service_id, room_id)
          values (${o1}, ${s}, ${r})`,
      "23503"
    );
  });
});

describe("102 · integridad y borrado", () => {
  it("borrar un profesional con citas falla (R9: se desactiva)", async () => {
    const o = await org();
    const p = await professional(o);
    await booking({ orgId: o, at: "2027-01-04T14:00:00Z", professionalId: p });
    await expectPgError(sql`delete from professional where id = ${p}`, "23503");
  });

  it("borrar un servicio con citas falla; sin citas, limpia sus puentes", async () => {
    const o = await org();
    const p = await professional(o);
    const usado = await service(o);
    const libre = await service(o);
    await sql`insert into professional_service (organization_id, professional_id, service_id)
              values (${o}, ${p}, ${libre})`;
    await booking({ orgId: o, at: "2027-01-04T14:00:00Z", serviceId: usado });
    await expectPgError(sql`delete from service where id = ${usado}`, "23503");
    await sql`delete from service where id = ${libre}`;
    const puentes = await sql`select 1 from professional_service where service_id = ${libre}`;
    expect(puentes).toHaveLength(0);
  });

  it("borrar la organización arrastra citas, profesionales y catálogo", async () => {
    const o = await createOrg(sql); // fuera de `orgs`: se borra aquí
    const p = await professional(o);
    const s = await service(o);
    const r = await room(o);
    await sql`insert into professional_service (organization_id, professional_id, service_id)
              values (${o}, ${p}, ${s})`;
    await booking({ orgId: o, at: "2027-01-04T14:00:00Z", professionalId: p, serviceId: s, roomId: r });
    await sql`delete from organization where id = ${o}`;
    const quedan = await sql`
      select (select count(*) from professional where organization_id = ${o})::int
           + (select count(*) from booking where organization_id = ${o})::int
           + (select count(*) from service where organization_id = ${o})::int as n`;
    expect(quedan[0]!.n).toBe(0);
  });

  it("occupied_until no se puede escribir a mano", async () => {
    const o = await org();
    const b = await booking({ orgId: o, at: "2027-01-04T14:00:00Z" });
    await expectPgError(
      sql`update booking set occupied_until = '2027-01-04T20:00:00Z' where id = ${b}`,
      "428C9"
    );
  });

  it("valida rangos: duración múltiplo de 5, buffer ≤ 120, color #RRGGBB", async () => {
    const o = await org();
    await expectPgError(service(o, 7), "23514");
    await expectPgError(service(o, 500), "23514");
    await expectPgError(service(o, 30, 121), "23514");
    await expectPgError(
      sql`insert into professional (id, organization_id, name, color)
          values (${id("pro")}, ${o}, 'X', 'rojo')`,
      "23514"
    );
    await expectPgError(
      sql`insert into professional (id, organization_id, name) values (${id("pro")}, ${o}, '')`,
      "23514"
    );
    await expectPgError(booking({ orgId: o, at: "2027-01-04T14:00:00Z", buffer: 200 }), "23514");
  });

  it("nombres de servicio y unidad son únicos por organización sin distinguir mayúsculas", async () => {
    const o = await org();
    await room(o, "Unidad 1");
    await expectPgError(room(o, "UNIDAD 1"), "23505");
    const o2 = await org();
    await room(o2, "Unidad 1"); // otra org: permitido
  });

  it("un solo servicio por defecto por organización (migración 0038)", async () => {
    const o = await org();
    await sql`insert into service (id, organization_id, name, duration_minutes, is_default) values (${id("svc")}, ${o}, 'A', 30, true)`;
    await expectPgError(
      sql`insert into service (id, organization_id, name, duration_minutes, is_default) values (${id("svc")}, ${o}, 'B', 30, true)`,
      "23505"
    );
    const o2 = await org();
    await sql`insert into service (id, organization_id, name, duration_minutes, is_default) values (${id("svc")}, ${o2}, 'A', 30, true)`;
  });

  it("un usuario solo puede ser un profesional por organización", async () => {
    const o = await org();
    const u = id("usr");
    await sql`insert into "user" (id, name, email) values (${u}, 'Doc', ${u + "@prueba.test"})`;
    try {
      await sql`insert into professional (id, organization_id, user_id, name)
                values (${id("pro")}, ${o}, ${u}, 'Doc')`;
      await expectPgError(
        sql`insert into professional (id, organization_id, user_id, name)
            values (${id("pro")}, ${o}, ${u}, 'Doc 2')`,
        "23505"
      );
    } finally {
      await sql`delete from "user" where id = ${u}`;
    }
  });
});

describe("102 · concurrencia", () => {
  it("50 reservas simultáneas solapadas del mismo profesional → 1 cita y 49 conflictos", async () => {
    const o = await org();
    const p = await professional(o);
    const pool = connect(20);
    try {
      const results = await Promise.allSettled(
        Array.from({ length: 50 }, (_, i) =>
          booking({
            db: pool,
            orgId: o,
            // Instantes distintos pero solapados: el índice único simple no
            // los atraparía; solo la EXCLUDE puede.
            at: new Date(Date.parse("2027-01-04T14:00:00Z") + (i % 30) * 60_000).toISOString(),
            minutes: 30,
            professionalId: p,
          })
        )
      );
      const ok = results.filter((r) => r.status === "fulfilled");
      const fails = results.filter((r) => r.status === "rejected");
      expect(ok).toHaveLength(1);
      // 23P01 = la EXCLUDE rechazó. 40P01 = Postgres abortó a una por
      // interbloqueo al verificarla: también es un rechazo (la app reintenta).
      for (const f of fails) {
        expect(["23P01", "40P01"]).toContain(pgCode((f as PromiseRejectedResult).reason));
      }
    } finally {
      await pool.end();
    }
  });
});

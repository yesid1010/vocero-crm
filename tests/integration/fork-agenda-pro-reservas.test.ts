import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getSql } from "@/lib/db";
import { replaceOffers, getOffers } from "@/server/agenda/offers";
import { BookingError, markBookingStatus } from "@/server/agenda/service";
import {
  cancelarPro,
  disponibilidadPro,
  moverPro,
  reservarPro,
} from "@/server/agenda-pro/reservas";
import { connect, createOrg, id, type Sql } from "./helpers";

/**
 * fork: 102 — F2-07. Reservar, mover y cancelar contra Postgres real.
 * Clínica en Bogotá (UTC-5), L–V 08:00–12:00. Lunes 4 ene 2027: 08:00 = 13:00Z.
 */

const NOW = new Date("2027-01-01T12:00:00Z");
const LUNES = "2027-01-04";
const H = (hhmm: string) => `${LUNES}T${String(Number(hhmm.slice(0, 2)) + 5).padStart(2, "0")}:${hhmm.slice(3)}:00.000Z`;

let sql: Sql;
const orgs: string[] = [];

type Clinica = {
  org: string;
  pros: string[];
  rooms: string[];
  svc: string;
  contact: string;
  conv: string;
};

async function clinica(opts: { pros?: number; rooms?: number; duration?: number; buffer?: number; requiresRoom?: boolean } = {}): Promise<Clinica> {
  const org = await createOrg(sql);
  orgs.push(org);
  const horas = { start: "08:00", end: "12:00" };
  await sql`insert into calendar_settings (id, organization_id, weekly_hours, timezone, min_notice_hours, max_days_ahead)
            values (${id("cal")}, ${org}, ${sql.json({ mon: [horas], tue: [horas], wed: [horas], thu: [horas], fri: [horas] })},
                    'America/Bogota', 0, 30)`;
  const svc = id("svc");
  await sql`insert into service (id, organization_id, name, duration_minutes, buffer_minutes, requires_room)
            values (${svc}, ${org}, 'Limpieza', ${opts.duration ?? 30}, ${opts.buffer ?? 0}, ${opts.requiresRoom ?? true})`;
  const pros: string[] = [];
  for (let i = 0; i < (opts.pros ?? 1); i++) {
    const p = `pro_${String.fromCharCode(97 + i)}_${org}`; // orden estable: a, b, c…
    await sql`insert into professional (id, organization_id, name) values (${p}, ${org}, ${"Dr " + i})`;
    await sql`insert into professional_service (organization_id, professional_id, service_id) values (${org}, ${p}, ${svc})`;
    pros.push(p);
  }
  const rooms: string[] = [];
  for (let i = 0; i < (opts.rooms ?? 1); i++) {
    const r = id("unid");
    await sql`insert into room (id, organization_id, name) values (${r}, ${org}, ${"Unidad " + (i + 1)})`;
    rooms.push(r);
  }
  const contact = id("ct");
  await sql`insert into contact (id, organization_id, name, wa_identity) values (${contact}, ${org}, 'Paciente', ${contact})`;
  const conv = id("cv");
  await sql`insert into conversation (id, organization_id, contact_id) values (${conv}, ${org}, ${contact})`;
  return { org, pros, rooms, svc, contact, conv };
}

async function ocupar(c: Clinica, pro: string | null, room: string | null, at: string, minutes = 60) {
  await sql`insert into booking (id, organization_id, scheduled_at, duration_minutes, professional_id, room_id, service_id)
            values (${id("bk")}, ${c.org}, ${at}, ${minutes}, ${pro}, ${room}, ${c.svc})`;
}

async function esperarError(p: Promise<unknown>, code: BookingError["code"]): Promise<BookingError> {
  try {
    await p;
  } catch (err) {
    expect(err).toBeInstanceOf(BookingError);
    expect((err as BookingError).code).toBe(code);
    return err as BookingError;
  }
  throw new Error(`se esperaba BookingError ${code}`);
}

const reservar = (c: Clinica, at: string, extra: Partial<Parameters<typeof reservarPro>[0]> = {}) =>
  reservarPro({
    organizationId: c.org,
    serviceId: c.svc,
    startUtc: at,
    source: "manual",
    contactId: c.contact,
    requireOffer: false,
    now: NOW,
    ...extra,
  });

beforeAll(() => {
  sql = connect(1);
});

afterAll(async () => {
  for (const o of orgs) await sql`delete from organization where id = ${o}`;
  await sql.end();
  await getSql().end();
});

describe("disponibilidadPro", () => {
  it("sin preferencia: un hueco por hora, asignado al profesional con menos citas (R6)", async () => {
    const c = await clinica({ pros: 2, rooms: 2 });
    await ocupar(c, c.pros[0]!, c.rooms[0]!, H("08:00"), 30); // A ya tiene una cita el lunes
    const hs = await disponibilidadPro({ organizationId: c.org, serviceId: c.svc, desde: LUNES, hasta: LUNES, now: NOW });
    expect(new Set(hs.map((h) => h.startUtc)).size).toBe(hs.length);
    expect(hs.find((h) => h.startUtc === H("09:00"))!.professionalId).toBe(c.pros[1]);
  });

  it("con profesional que no presta el servicio ⇒ invalid", async () => {
    const c = await clinica();
    const otro = `pro_x_${c.org}`;
    await sql`insert into professional (id, organization_id, name) values (${otro}, ${c.org}, 'Sin servicio')`;
    await esperarError(
      disponibilidadPro({ organizationId: c.org, serviceId: c.svc, professionalId: otro, now: NOW }),
      "invalid"
    );
  });

  it("servicio de otra organización ⇒ not_found (sin fuga)", async () => {
    const a = await clinica();
    const b = await clinica();
    await esperarError(disponibilidadPro({ organizationId: a.org, serviceId: b.svc, now: NOW }), "not_found");
  });
});

describe("reservarPro", () => {
  it("crea la cita con profesional, servicio, sillón y duración+buffer copiados", async () => {
    const c = await clinica({ duration: 45, buffer: 15 });
    const r = await reservar(c, H("09:00"));
    expect(r.booking.professionalId).toBe(c.pros[0]);
    expect(r.booking.serviceId).toBe(c.svc);
    expect(r.booking.roomId).toBe(c.rooms[0]);
    expect(r.booking.durationMinutes).toBe(45);
    expect(r.booking.bufferMinutes).toBe(15);
    expect(r.booking.connector).toBeNull();
    const [row] = await sql`select occupied_until::text as fin from booking where id = ${r.booking.id}`;
    expect(row!.fin).toBe("2027-01-04 15:00:00");
  });

  it("profesional pedido y ocupado ⇒ slot_taken con alternativas, sin crear nada", async () => {
    const c = await clinica({ pros: 2, rooms: 2 });
    await ocupar(c, c.pros[0]!, null, H("09:00"));
    const e = await esperarError(reservar(c, H("09:00"), { professionalId: c.pros[0] }), "slot_taken");
    expect(e.slots.length).toBeGreaterThan(0);
    const [n] = await sql`select count(*)::int as n from booking where organization_id = ${c.org}`;
    expect(n!.n).toBe(1);
  });

  it("sin preferencia y A ocupado ⇒ se asigna B", async () => {
    const c = await clinica({ pros: 2, rooms: 2 });
    await ocupar(c, c.pros[0]!, c.rooms[0]!, H("09:00"));
    const r = await reservar(c, H("09:00"));
    expect(r.booking.professionalId).toBe(c.pros[1]);
    expect(r.booking.roomId).toBe(c.rooms[1]);
  });

  it("un solo sillón ocupado por otro profesional ⇒ slot_taken aunque haya odontólogo libre", async () => {
    const c = await clinica({ pros: 2, rooms: 1 });
    await ocupar(c, c.pros[0]!, c.rooms[0]!, H("09:00"));
    await esperarError(reservar(c, H("09:00"), { professionalId: c.pros[1] }), "slot_taken");
  });

  it("servicio sin sillón: dos profesionales a la vez aunque la clínica tenga un solo sillón", async () => {
    const c = await clinica({ pros: 2, rooms: 1, requiresRoom: false });
    const a = await reservar(c, H("09:00"), { professionalId: c.pros[0] });
    const b = await reservar(c, H("09:00"), { professionalId: c.pros[1] });
    expect(a.booking.roomId).toBeNull();
    expect(b.booking.roomId).toBeNull();
  });

  it("contacto de otra organización ⇒ not_found", async () => {
    const a = await clinica();
    const b = await clinica();
    await esperarError(reservar(a, H("09:00"), { contactId: b.contact }), "not_found");
  });

  it("agente: instante no ofrecido ⇒ slot_not_offered; ofrecido ⇒ reserva y limpia la oferta", async () => {
    const c = await clinica();
    await replaceOffers(c.org, c.conv, [{ startUtc: H("10:00"), label: "lun 10:00" }]);
    await esperarError(
      reservar(c, H("09:00"), { source: "ai", conversationId: c.conv, contactId: null, requireOffer: true }),
      "slot_not_offered"
    );
    const r = await reservar(c, H("10:00"), { source: "ai", conversationId: c.conv, contactId: null, requireOffer: true });
    expect(r.booking.source).toBe("ai");
    expect(r.booking.contactId).toBe(c.contact);
    expect(await getOffers(c.org, c.conv)).toEqual([]);
  });

  it("slot_taken del agente deja registradas las alternativas como nueva oferta", async () => {
    const c = await clinica();
    await replaceOffers(c.org, c.conv, [{ startUtc: H("09:00"), label: "lun 09:00" }]);
    await ocupar(c, c.pros[0]!, null, H("09:00"));
    const e = await esperarError(
      reservar(c, H("09:00"), { source: "ai", conversationId: c.conv, contactId: null, requireOffer: true }),
      "slot_taken"
    );
    const ofertas = await getOffers(c.org, c.conv);
    expect(ofertas.map((o) => o.startUtc)).toEqual(e.slots.map((s) => new Date(s.startUtc).toISOString()));
  });

  it("carrera: 10 reservas simultáneas a la misma hora con 2 odontólogos y 2 sillones ⇒ exactamente 2 citas", async () => {
    const c = await clinica({ pros: 2, rooms: 2 });
    const rs = await Promise.allSettled(Array.from({ length: 10 }, () => reservar(c, H("09:00"))));
    const ok = rs.filter((r) => r.status === "fulfilled") as PromiseFulfilledResult<Awaited<ReturnType<typeof reservarPro>>>[];
    expect(ok).toHaveLength(2);
    expect(new Set(ok.map((r) => r.value.booking.professionalId)).size).toBe(2);
    expect(new Set(ok.map((r) => r.value.booking.roomId)).size).toBe(2);
    for (const r of rs) {
      if (r.status === "rejected") expect((r.reason as BookingError).code).toBe("slot_taken");
    }
  });
});

describe("reservarPro — reintento ante choque (determinista)", () => {
  // Un trigger hace que el PRIMER INSERT falle con 23P01, como si otra
  // recepcionista hubiera ganado el hueco entre el cálculo y el INSERT. La
  // secuencia no se deshace con el rollback de la sentencia, así que solo un
  // intento de cada dos falla. El servicio debe recalcular y reintentar en vez de
  // responder "ocupado" de inmediato.
  beforeAll(async () => {
    await sql.unsafe(`
      create sequence if not exists prueba_carrera_seq;
      create or replace function prueba_carrera() returns trigger language plpgsql as $$
      begin
        if nextval('prueba_carrera_seq') % 2 = 1 then
          if new.notes = 'forzar-deadlock' then
            raise exception 'interbloqueo simulado' using errcode = '40P01';
          end if;
          raise exception 'choque simulado' using errcode = '23P01';
        end if;
        return new;
      end $$;
      drop trigger if exists prueba_carrera on booking;
      create trigger prueba_carrera before insert on booking
        for each row when (new.notes in ('forzar-carrera', 'forzar-deadlock')) execute function prueba_carrera();
    `);
  });
  afterAll(async () => {
    await sql.unsafe(`
      drop trigger if exists prueba_carrera on booking;
      drop function if exists prueba_carrera();
      drop sequence if exists prueba_carrera_seq;`);
  });

  it("un choque transitorio no se responde como ocupado: recalcula y reserva", async () => {
    const c = await clinica();
    const r = await reservar(c, H("09:00"), { notes: "forzar-carrera" });
    expect(r.booking.scheduledAt.toISOString()).toBe(H("09:00"));
    const [n] = await sql`select count(*)::int as n from booking where organization_id = ${c.org}`;
    expect(n!.n).toBe(1);
  });

  it("un interbloqueo (40P01) tampoco llega al usuario como error: reintenta", async () => {
    const c = await clinica();
    const r = await reservar(c, H("10:00"), { notes: "forzar-deadlock" });
    expect(r.booking.scheduledAt.toISOString()).toBe(H("10:00"));
  });
});

describe("moverPro y cancelarPro", () => {
  it("mover a una hora libre conserva profesional y sillón", async () => {
    const c = await clinica({ rooms: 2 });
    const r = await reservar(c, H("09:00"));
    const m = await moverPro({ organizationId: c.org, bookingId: r.booking.id, startUtc: H("10:30"), now: NOW });
    expect(m.booking.scheduledAt.toISOString()).toBe(H("10:30"));
    expect(m.booking.professionalId).toBe(r.booking.professionalId);
    expect(m.booking.roomId).toBe(r.booking.roomId);
  });

  it("mover un poco (se solapa consigo misma) funciona", async () => {
    const c = await clinica({ duration: 60 });
    const r = await reservar(c, H("09:00"));
    const m = await moverPro({ organizationId: c.org, bookingId: r.booking.id, startUtc: H("09:30"), now: NOW });
    expect(m.booking.scheduledAt.toISOString()).toBe(H("09:30"));
  });

  it("mover a un hueco ocupado ⇒ slot_taken y la cita original queda intacta", async () => {
    const c = await clinica();
    const r = await reservar(c, H("09:00"));
    await ocupar(c, c.pros[0]!, null, H("11:00"));
    await esperarError(moverPro({ organizationId: c.org, bookingId: r.booking.id, startUtc: H("11:00"), now: NOW }), "slot_taken");
    const [row] = await sql`select scheduled_at::text as at, professional_id, room_id from booking where id = ${r.booking.id}`;
    expect(row).toEqual({ at: "2027-01-04 14:00:00", professional_id: r.booking.professionalId, room_id: r.booking.roomId });
  });

  it("mover cambiando de profesional", async () => {
    const c = await clinica({ pros: 2, rooms: 2 });
    const r = await reservar(c, H("09:00"), { professionalId: c.pros[0] });
    const m = await moverPro({ organizationId: c.org, bookingId: r.booking.id, startUtc: H("09:00"), professionalId: c.pros[1], now: NOW });
    expect(m.booking.professionalId).toBe(c.pros[1]);
  });

  it("conserva la duración con la que nació aunque el servicio cambie después (R1)", async () => {
    const c = await clinica({ duration: 30 });
    const r = await reservar(c, H("09:00"));
    await sql`update service set duration_minutes = 120 where id = ${c.svc}`;
    // Con 120 min el último inicio sería 10:00; con los 30 congelados, 11:30 cabe.
    const m = await moverPro({ organizationId: c.org, bookingId: r.booking.id, startUtc: H("11:30"), now: NOW });
    expect(m.booking.durationMinutes).toBe(30);
  });

  it("no mueve citas canceladas, ni de la agenda simple, ni de otra organización", async () => {
    const c = await clinica();
    const otra = await clinica();
    const r = await reservar(c, H("09:00"));
    await esperarError(moverPro({ organizationId: otra.org, bookingId: r.booking.id, startUtc: H("10:00"), now: NOW }), "not_found");
    const simple = id("bk");
    await sql`insert into booking (id, organization_id, scheduled_at, duration_minutes) values (${simple}, ${c.org}, ${H("11:00")}, 30)`;
    await esperarError(moverPro({ organizationId: c.org, bookingId: simple, startUtc: H("10:00"), now: NOW }), "invalid");
    await cancelarPro({ organizationId: c.org, bookingId: r.booking.id });
    await esperarError(moverPro({ organizationId: c.org, bookingId: r.booking.id, startUtc: H("10:00"), now: NOW }), "invalid");
  });

  it("cancelar libera el hueco; reactivarla encima de otra ⇒ slot_taken (no 500)", async () => {
    const c = await clinica();
    const r = await reservar(c, H("09:00"));
    await cancelarPro({ organizationId: c.org, bookingId: r.booking.id });
    const nueva = await reservar(c, H("09:00"));
    expect(nueva.booking.professionalId).toBe(r.booking.professionalId);
    await esperarError(
      markBookingStatus({ organizationId: c.org, bookingId: r.booking.id, status: "realizada" }),
      "slot_taken"
    );
  });
});

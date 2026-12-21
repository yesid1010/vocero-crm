import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { connect, createOrg, id, type Sql } from "./helpers";

/**
 * fork: 103 — F3-05 a F3-08 y F3-10 contra Postgres real. Meta se simula en
 * el borde (`sendTemplate` y `sendText`): lo que se prueba es qué se programa,
 * cuándo, que no se duplica y qué hace cada botón.
 *
 * Cita: martes 5 ene 2027 15:00 Bogotá (20:00Z). «Ahora»: lunes 14:00 (19:00Z).
 */

const envios = vi.hoisted(() => ({ plantillas: [] as Array<Record<string, unknown>>, textos: [] as string[], fallar: false }));
vi.mock("@/server/whatsapp/templates", async (orig) => {
  const real = await orig<typeof import("@/server/whatsapp/templates")>();
  return {
    ...real,
    sendTemplate: async (input: Record<string, unknown>) => {
      await new Promise((r) => setTimeout(r, 20)); // da tiempo a que otro proceso intente lo mismo
      if (envios.fallar) throw new Error("Meta rechazó la plantilla (132001)");
      envios.plantillas.push(input);
      return { messageId: "msg_x" };
    },
  };
});
vi.mock("@/server/inbox/send", async (orig) => {
  const real = await orig<typeof import("@/server/inbox/send")>();
  return { ...real, sendText: async (input: { text: string }) => (envios.textos.push(input.text), { messageId: "msg_t" }) };
});

const { getSql } = await import("@/lib/db");
const motor = await import("@/server/recordatorios/motor");
const respuestas = await import("@/server/recordatorios/respuestas");

const AHORA = new Date("2027-01-04T19:00:00Z");
const CITA = "2027-01-05T20:00:00.000Z";
let sql: Sql;
const orgs: string[] = [];

async function clinica(opts: { enabled?: boolean; send2h?: boolean } = {}) {
  const org = await createOrg(sql);
  orgs.push(org);
  const h = { start: "07:00", end: "19:00" };
  await sql`insert into calendar_settings (id, organization_id, weekly_hours, timezone) values (${id("cal")}, ${org}, ${sql.json({ mon: [h], tue: [h] })}, 'America/Bogota')`;
  const tpl = id("tpl");
  await sql`insert into template (id, organization_id, name, language, category, body, status) values (${tpl}, ${org}, ${"rec_" + tpl}, 'es', 'UTILITY', 'Hola {{1}}, {{2}} el {{3}}', 'approved')`;
  await sql`insert into reminder_settings (id, organization_id, enabled, template_id, send_24h, send_2h)
            values (${id("rset")}, ${org}, ${opts.enabled ?? true}, ${tpl}, true, ${opts.send2h ?? true})`;
  const contact = id("ct");
  await sql`insert into contact (id, organization_id, name, wa_identity, phone) values (${contact}, ${org}, 'Ana Pérez', ${contact}, '573001234567')`;
  const conv = id("cv");
  await sql`insert into conversation (id, organization_id, contact_id) values (${conv}, ${org}, ${contact})`;
  const booking = id("bk");
  await sql`insert into booking (id, organization_id, scheduled_at, duration_minutes, contact_id) values (${booking}, ${org}, ${CITA}, 30, ${contact})`;
  return { org, contact, conv, booking, tpl };
}

const estados = async (org: string, b: string) =>
  (await motor.recordatoriosDeCita(org, b)).map((r) => ({ kind: r.kind, status: r.status, dueAt: r.dueAt.toISOString() }));

beforeAll(() => {
  sql = connect(1);
});
beforeEach(async () => {
  // El barrido es global (reconcilia y envía en todas las clínicas): las de
  // pruebas anteriores se apagan para que no salgan en esta.
  await sql`update reminder_settings set enabled = false`;
  await sql`update booking_reminder set status = 'anulado' where status in ('pendiente', 'enviando')`;
  vi.stubEnv("AGENDA", "on");
  vi.stubEnv("RECORDATORIOS", "on");
  envios.plantillas = [];
  envios.textos = [];
  envios.fallar = false;
});
afterAll(async () => {
  vi.unstubAllEnvs();
  for (const o of orgs) await sql`delete from organization where id = ${o}`;
  await sql.end();
  await getSql().end();
});

describe("programar (reconciliar)", () => {
  it("programa 24 h y 2 h a la hora ideal dentro de la ventana", async () => {
    const c = await clinica();
    await motor.reconciliar(c.org, AHORA);
    expect(await estados(c.org, c.booking)).toEqual([
      { kind: "24h", status: "pendiente", dueAt: "2027-01-04T20:00:00.000Z" },
      { kind: "2h", status: "pendiente", dueAt: "2027-01-05T18:00:00.000Z" },
    ]);
  });

  it("mover la cita reprograma; cancelarla anula; ningún huérfano", async () => {
    const c = await clinica();
    await motor.reconciliar(c.org, AHORA);
    await sql`update booking set scheduled_at = '2027-01-05T21:00:00Z' where id = ${c.booking}`;
    await motor.reconciliar(c.org, AHORA);
    expect((await estados(c.org, c.booking)).map((e) => e.dueAt)).toEqual(["2027-01-04T21:00:00.000Z", "2027-01-05T19:00:00.000Z"]);
    await sql`update booking set status = 'cancelada' where id = ${c.booking}`;
    await motor.reconciliar(c.org, AHORA);
    expect((await estados(c.org, c.booking)).map((e) => e.status)).toEqual(["anulado", "anulado"]);
  });

  it("paciente dado de baja, cita de prueba o recordatorios apagados: nada pendiente", async () => {
    const a = await clinica();
    await motor.reconciliar(a.org, AHORA);
    await sql`update contact set reminder_opt_out_at = now() where id = ${a.contact}`;
    await motor.reconciliar(a.org, AHORA);
    expect((await estados(a.org, a.booking)).every((e) => e.status === "anulado")).toBe(true);

    const b = await clinica();
    await sql`update booking set is_test = true where id = ${b.booking}`;
    await motor.reconciliar(b.org, AHORA);
    expect(await estados(b.org, b.booking)).toEqual([]);

    const d = await clinica();
    await motor.reconciliar(d.org, AHORA);
    await sql`update reminder_settings set enabled = false where organization_id = ${d.org}`;
    await motor.reconciliar(d.org, AHORA);
    expect((await estados(d.org, d.booking)).every((e) => e.status === "anulado")).toBe(true);
  });

  it("solo los tipos activados", async () => {
    const c = await clinica({ send2h: false });
    await motor.reconciliar(c.org, AHORA);
    expect((await estados(c.org, c.booking)).map((e) => e.kind)).toEqual(["24h"]);
  });
});

describe("enviar", () => {
  it("envía al vencer, con variables y botones con payload; nunca dos veces", async () => {
    const c = await clinica();
    await motor.reconciliar(c.org, AHORA);
    const venc = new Date("2027-01-04T20:01:00Z");
    const [a, b] = await Promise.all([motor.barrido(venc), motor.barrido(venc)]);
    expect(a.enviados + b.enviados).toBe(1);
    expect(envios.plantillas).toHaveLength(1);
    const enviado = envios.plantillas[0]!;
    expect(enviado.templateId).toBe(c.tpl);
    expect((enviado.variables as string[])[0]).toBe("Ana");
    expect(enviado.variables as string[]).toContain("tu cita");
    expect(enviado.buttonPayloads).toEqual([
      expect.stringMatching(/^rc:rem_.+:confirmar$/),
      expect.stringMatching(/^rc:rem_.+:cancelar$/),
      expect.stringMatching(/^rc:rem_.+:cambiar$/),
    ]);
    await motor.barrido(new Date("2027-01-04T20:05:00Z"));
    expect(envios.plantillas).toHaveLength(1);
    expect((await estados(c.org, c.booking))[0]!.status).toBe("enviado");
  });

  it("si la cita se canceló entre el barrido y el envío, no sale", async () => {
    const c = await clinica();
    await motor.reconciliar(c.org, AHORA);
    await sql`update booking set status = 'cancelada' where id = ${c.booking}`;
    await sql`update reminder_settings set enabled = true where organization_id = ${c.org}`;
    // Solo enviar (sin reconciliar antes): la re-validación al enviar lo ataja.
    const [rem] = await sql`select id from booking_reminder where booking_id = ${c.booking} and kind = '24h'`;
    expect(await motor.enviarUno(rem!.id, c.org, new Date("2027-01-04T20:01:00Z"))).toBe("anulado");
    expect(envios.plantillas).toHaveLength(0);
  });

  it("barrido atrasado: lo vencido se envía si aún se puede; fuera de horario se omite", async () => {
    const a = await clinica();
    await motor.reconciliar(a.org, AHORA);
    // El servidor estuvo caído 2 h: sigue pendiente y sale a las 17:00.
    await motor.barrido(new Date("2027-01-04T22:00:00Z"));
    expect(envios.plantillas).toHaveLength(1);

    const b = await clinica();
    await motor.reconciliar(b.org, AHORA);
    await sql`update reminder_settings set enabled = false where organization_id = ${a.org}`;
    // Volvió a las 19:30 Bogotá: fuera de la ventana, no sale.
    await motor.barrido(new Date("2027-01-05T00:30:00Z"));
    expect(envios.plantillas).toHaveLength(1);
    const [r] = await sql`select status, last_error from booking_reminder where booking_id = ${b.booking} and kind = '24h'`;
    expect(r).toEqual({ status: "omitido", last_error: "fuera del horario permitido (Ley 2300)" });
  });

  it("falla de Meta: reintenta con espera y a la cuarta queda fallido con nota para el equipo", async () => {
    const c = await clinica();
    await motor.reconciliar(c.org, AHORA);
    envios.fallar = true;
    const [rem] = await sql`select id from booking_reminder where booking_id = ${c.booking} and kind = '24h'`;
    const t = new Date("2027-01-04T20:01:00Z");
    expect(await motor.enviarUno(rem!.id, c.org, t)).toBe("reintento");
    const [fila] = await sql`select status, attempts, due_at::text as due from booking_reminder where id = ${rem!.id}`;
    expect(fila).toEqual({ status: "pendiente", attempts: 1, due: "2027-01-04 20:02:00" });
    expect(await motor.enviarUno(rem!.id, c.org, t)).toBe("reintento");
    expect(await motor.enviarUno(rem!.id, c.org, t)).toBe("reintento");
    expect(await motor.enviarUno(rem!.id, c.org, t)).toBe("fallido");
    const notas = await sql`select texto from conversation_note where conversation_id = ${c.conv}`;
    expect(notas[0]!.texto).toMatch(/No se pudo enviar el recordatorio/);
  });

  it("máximo 2 recordatorios por paciente al día", async () => {
    const c = await clinica();
    for (const hora of ["2027-01-05T21:00:00Z", "2027-01-05T22:00:00Z"]) {
      await sql`insert into booking (id, organization_id, scheduled_at, duration_minutes, contact_id) values (${id("bk")}, ${c.org}, ${hora}, 30, ${c.contact})`;
    }
    await motor.reconciliar(c.org, AHORA);
    await motor.barrido(new Date("2027-01-04T22:30:00Z")); // vencen los tres de 24 h
    expect(envios.plantillas).toHaveLength(2);
  });
});

describe("respuestas del paciente", () => {
  async function enviado() {
    const c = await clinica();
    await motor.reconciliar(c.org, AHORA);
    await motor.barrido(new Date("2027-01-04T20:01:00Z"));
    const payloads = envios.plantillas[0]!.buttonPayloads as string[];
    return { ...c, payloads };
  }
  const boton = (payload: string) => ({ type: "button", button: { payload } });

  it("«Confirmo» confirma la cita, responde una vez y no despierta al agente", async () => {
    const c = await enviado();
    const prep = await respuestas.prepararRespuestaDeBoton(c.org, boton(c.payloads[0]!));
    expect(prep?.callarAlAgente).toBe(true);
    await respuestas.aplicarRespuestaDeBoton(c.org, prep!);
    await respuestas.aplicarRespuestaDeBoton(c.org, prep!); // webhook repetido
    const [b] = await sql`select confirmed_via, status from booking where id = ${c.booking}`;
    expect(b).toEqual({ confirmed_via: "paciente", status: "agendada" });
    expect(envios.textos.filter((t) => t.startsWith("¡Listo!"))).toHaveLength(1);
  });

  it("«Cancelar» cancela, libera el hueco, anula el de 2 h y avisa al equipo", async () => {
    const c = await enviado();
    const prep = await respuestas.prepararRespuestaDeBoton(c.org, boton(c.payloads[1]!));
    await respuestas.aplicarRespuestaDeBoton(c.org, prep!);
    const [b] = await sql`select status from booking where id = ${c.booking}`;
    expect(b!.status).toBe("cancelada");
    await motor.reconciliar(c.org, AHORA);
    expect((await estados(c.org, c.booking)).find((e) => e.kind === "2h")!.status).toBe("anulado");
    const notas = await sql`select texto from conversation_note where conversation_id = ${c.conv}`;
    expect(notas.some((n) => /canceló por el recordatorio/.test(n.texto as string))).toBe(true);
    // Volver a tocar el botón de una cita ya cancelada: sigue el camino normal.
    expect(await respuestas.prepararRespuestaDeBoton(c.org, boton(c.payloads[0]!))).toBeNull();
  });

  it("«Cambiar hora» sin agente activo pasa a la recepción con nota", async () => {
    const c = await enviado();
    const prep = await respuestas.prepararRespuestaDeBoton(c.org, boton(c.payloads[2]!));
    expect(prep?.callarAlAgente).toBe(false);
    await respuestas.aplicarRespuestaDeBoton(c.org, prep!);
    const [conv] = await sql`select handoff_reason, ai_enabled from conversation where id = ${c.conv}`;
    expect(conv).toEqual({ handoff_reason: "cliente", ai_enabled: false });
  });

  it("un payload de otra organización no hace nada", async () => {
    const c = await enviado();
    const otra = await clinica();
    expect(await respuestas.prepararRespuestaDeBoton(otra.org, boton(c.payloads[0]!))).toBeNull();
  });
});

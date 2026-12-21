import { describe, expect, it } from "vitest";
import { esFestivoColombia, festivosColombia, pascua } from "@/server/recordatorios/festivos";
import { dentroDeVentana, horaDeEnvio, planDeRecordatorios } from "@/server/recordatorios/ventana";

/**
 * fork: 103 — Festivos de Colombia y ventana de la Ley 2300.
 * Bogotá es UTC-5 todo el año: 07:00 de pared = 12:00Z.
 */
const BOG = "America/Bogota";
const z = (iso: string) => new Date(iso);

describe("festivos de Colombia", () => {
  it("Pascua de varios años", () => {
    expect(pascua(2025).toISOString().slice(0, 10)).toBe("2025-04-20");
    expect(pascua(2026).toISOString().slice(0, 10)).toBe("2026-04-05");
    expect(pascua(2027).toISOString().slice(0, 10)).toBe("2027-03-28");
  });

  it("2026 completo (18 festivos, calendario oficial)", () => {
    expect([...festivosColombia(2026)].sort()).toEqual([
      "2026-01-01", "2026-01-12", "2026-03-23", "2026-04-02", "2026-04-03", "2026-05-01",
      "2026-05-18", "2026-06-08", "2026-06-15", "2026-06-29", "2026-07-20", "2026-08-07",
      "2026-08-17", "2026-10-12", "2026-11-02", "2026-11-16", "2026-12-08", "2026-12-25",
    ]);
  });

  it("2025: San Pedro y Sagrado Corazón caen el mismo lunes (17 fechas)", () => {
    const f = festivosColombia(2025);
    expect(f.size).toBe(17);
    expect(f.has("2025-06-30")).toBe(true);
    expect(f.has("2025-01-06")).toBe(true); // Reyes ya era lunes
  });

  it("2027: algunos de muestra", () => {
    expect(esFestivoColombia("2027-03-25")).toBe(true); // Jueves Santo
    expect(esFestivoColombia("2027-01-11")).toBe(true); // Reyes → lunes
    expect(esFestivoColombia("2027-01-06")).toBe(false);
  });
});

describe("ventana legal", () => {
  it("lunes a viernes 7:00–19:00, sábado 8:00–15:00, domingo y festivo nunca", () => {
    expect(dentroDeVentana(z("2027-01-04T12:00:00Z"), BOG)).toBe(true); // lun 07:00
    expect(dentroDeVentana(z("2027-01-04T11:59:00Z"), BOG)).toBe(false); // lun 06:59
    expect(dentroDeVentana(z("2027-01-04T23:59:00Z"), BOG)).toBe(true); // lun 18:59
    expect(dentroDeVentana(z("2027-01-05T00:00:00Z"), BOG)).toBe(false); // lun 19:00
    expect(dentroDeVentana(z("2027-01-09T13:00:00Z"), BOG)).toBe(true); // sáb 08:00
    expect(dentroDeVentana(z("2027-01-09T20:00:00Z"), BOG)).toBe(false); // sáb 15:00
    expect(dentroDeVentana(z("2027-01-10T15:00:00Z"), BOG)).toBe(false); // domingo
    expect(dentroDeVentana(z("2027-01-11T15:00:00Z"), BOG)).toBe(false); // lunes festivo (Reyes)
  });

  const ahora = z("2027-01-01T12:00:00Z");

  it("dentro de la ventana: se envía a la hora ideal", () => {
    expect(horaDeEnvio({ ideal: z("2027-01-05T15:00:00Z"), inicioCita: z("2027-01-06T15:00:00Z"), now: ahora, tz: BOG })).toEqual(
      z("2027-01-05T15:00:00Z")
    );
  });

  it("de madrugada: se adelanta al cierre del día anterior (18:59)", () => {
    // ideal martes 05:00 → lunes 18:59
    expect(horaDeEnvio({ ideal: z("2027-01-05T10:00:00Z"), inicioCita: z("2027-01-06T10:00:00Z"), now: ahora, tz: BOG })).toEqual(
      z("2027-01-04T23:59:00Z")
    );
  });

  it("domingo: se adelanta al sábado 14:59", () => {
    expect(horaDeEnvio({ ideal: z("2027-01-10T15:00:00Z"), inicioCita: z("2027-01-12T15:00:00Z"), now: ahora, tz: BOG })).toEqual(
      z("2027-01-09T19:59:00Z")
    );
  });

  it("lunes festivo y domingo seguidos: retrocede hasta el sábado", () => {
    // ideal lunes 11 (Reyes) 10:00 → sábado 9 14:59
    expect(horaDeEnvio({ ideal: z("2027-01-11T15:00:00Z"), inicioCita: z("2027-01-12T15:00:00Z"), now: ahora, tz: BOG })).toEqual(
      z("2027-01-09T19:59:00Z")
    );
  });

  it("si el momento permitido ya pasó, no se envía", () => {
    expect(
      horaDeEnvio({ ideal: z("2027-01-10T15:00:00Z"), inicioCita: z("2027-01-12T15:00:00Z"), now: z("2027-01-10T01:00:00Z"), tz: BOG })
    ).toBeNull();
  });

  it("nunca a menos de 30 min de la cita", () => {
    // cita 07:20 lunes, ideal 05:20 → domingo/sábado… pero con now el lunes 07:00 no queda nada útil
    expect(
      horaDeEnvio({ ideal: z("2027-01-04T12:00:00Z"), inicioCita: z("2027-01-04T12:20:00Z"), now: z("2027-01-04T11:00:00Z"), tz: BOG })
    ).toBeNull();
  });
});

describe("plan de recordatorios de una cita", () => {
  it("martes 15:00: 24 h el lunes 15:00 y 2 h el martes 13:00", () => {
    const plan = planDeRecordatorios({ inicioCita: z("2027-01-05T20:00:00Z"), now: z("2027-01-01T12:00:00Z"), tz: BOG, tipos: ["24h", "2h"] });
    expect(plan).toEqual([
      { kind: "24h", dueAt: z("2027-01-04T20:00:00Z") },
      { kind: "2h", dueAt: z("2027-01-05T18:00:00Z") },
    ]);
  });

  it("lunes 8:00: el de 2 h quedaría junto al de 24 h el sábado → se omite", () => {
    const plan = planDeRecordatorios({ inicioCita: z("2027-01-18T13:00:00Z"), now: z("2027-01-01T12:00:00Z"), tz: BOG, tipos: ["24h", "2h"] });
    expect(plan[0]).toEqual({ kind: "24h", dueAt: z("2027-01-16T19:59:00Z") });
    expect(plan[1]).toEqual({ kind: "2h", dueAt: null });
  });

  it("cita agendada con menos de 24 h: solo el de 2 h", () => {
    const plan = planDeRecordatorios({ inicioCita: z("2027-01-05T20:00:00Z"), now: z("2027-01-05T13:00:00Z"), tz: BOG, tipos: ["24h", "2h"] });
    expect(plan).toEqual([
      { kind: "24h", dueAt: null },
      { kind: "2h", dueAt: z("2027-01-05T18:00:00Z") },
    ]);
  });

  it("con menos de 2 h: ninguno", () => {
    const plan = planDeRecordatorios({ inicioCita: z("2027-01-05T20:00:00Z"), now: z("2027-01-05T19:00:00Z"), tz: BOG, tipos: ["24h", "2h"] });
    expect(plan.every((p) => p.dueAt === null)).toBe(true);
  });

  it("respeta los tipos activados", () => {
    const plan = planDeRecordatorios({ inicioCita: z("2027-01-05T20:00:00Z"), now: z("2027-01-01T12:00:00Z"), tz: BOG, tipos: ["2h"] });
    expect(plan.map((p) => p.kind)).toEqual(["2h"]);
  });
});

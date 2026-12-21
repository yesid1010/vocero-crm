import { describe, expect, it } from "vitest";
import {
  calcularHuecos,
  elegirProfesional,
  horarioEfectivo,
  huecosSinPreferencia,
  intersectarIntervalos,
  type CargaProfesional,
  type EntradaDisponibilidad,
  type HuecoPro,
} from "@/server/agenda-pro/disponibilidad";
import { dayIsoInTz } from "@/lib/time/slots";

/**
 * fork: 102 — F2-06. Cada caso se puede verificar "a mano": Bogotá es UTC-5
 * sin horario de verano, así que 08:00 de pared = 13:00Z.
 * Lunes 4 de enero de 2027.
 */

const BOG = "America/Bogota";
const LUNES = "2027-01-04";
const ANTES = new Date("2027-01-01T00:00:00Z"); // "ahora": días antes, sin aviso mínimo que estorbe

function entrada(over: Partial<EntradaDisponibilidad> = {}): EntradaDisponibilidad {
  return {
    clinica: {
      weeklyHours: { mon: [{ start: "08:00", end: "12:00" }] },
      timezone: BOG,
      granularidadMinutos: 15,
      minNoticeHours: 0,
    },
    servicio: { durationMinutes: 30, bufferMinutes: 0, requiresRoom: false },
    profesionales: [{ id: "pro_a", name: "Dra. A", weeklyHours: null }],
    unidades: [],
    ocupadoPorProfesional: new Map(),
    ocupadoPorUnidad: new Map(),
    bloqueosClinica: [],
    desde: LUNES,
    hasta: LUNES,
    now: ANTES,
    ...over,
  };
}

const inicios = (hs: HuecoPro[]) => hs.map((h) => h.startUtc.slice(11, 16));

describe("intersectarIntervalos / horarioEfectivo (R4)", () => {
  it("intersecta franjas del profesional con las de la clínica", () => {
    expect(
      intersectarIntervalos(
        [{ start: "07:00", end: "10:00" }, { start: "14:00", end: "19:00" }],
        [{ start: "08:00", end: "12:00" }, { start: "13:00", end: "18:00" }]
      )
    ).toEqual([
      { start: "08:00", end: "10:00" },
      { start: "14:00", end: "18:00" },
    ]);
  });

  it("fusiona franjas repetidas o que se tocan (sin huecos duplicados)", () => {
    expect(
      intersectarIntervalos(
        [{ start: "08:00", end: "10:00" }, { start: "09:00", end: "11:00" }, { start: "11:00", end: "12:00" }],
        [{ start: "00:00", end: "24:00" }]
      )
    ).toEqual([{ start: "08:00", end: "12:00" }]);
  });

  it("descarta intervalos inválidos o vacíos", () => {
    expect(
      intersectarIntervalos(
        [{ start: "10:00", end: "09:00" }, { start: "8:00", end: "9:00" }, { start: "25:00", end: "26:00" }],
        [{ start: "00:00", end: "24:00" }]
      )
    ).toEqual([]);
  });

  it("sin horario propio hereda el de la clínica; con horario propio, nunca lo excede", () => {
    const clinica = { mon: [{ start: "08:00", end: "12:00" }] };
    expect(horarioEfectivo(clinica, null, "mon")).toEqual([{ start: "08:00", end: "12:00" }]);
    expect(horarioEfectivo(clinica, { mon: [{ start: "06:00", end: "20:00" }] }, "mon")).toEqual([
      { start: "08:00", end: "12:00" },
    ]);
  });

  it("día cerrado en la clínica o día libre del profesional ⇒ sin horario", () => {
    expect(horarioEfectivo({ mon: [] }, null, "mon")).toEqual([]);
    expect(horarioEfectivo({ mon: [{ start: "08:00", end: "12:00" }] }, { tue: [] }, "mon")).toEqual([]);
  });
});

describe("calcularHuecos — horario y duración", () => {
  it("cada 15 min, la cita termina antes del cierre (servicio de 30)", () => {
    const hs = calcularHuecos(entrada());
    // 08:00..11:30 de pared = 13:00Z..16:30Z → 15 inicios
    expect(hs).toHaveLength(15);
    expect(hs[0]!.startUtc).toBe("2027-01-04T13:00:00.000Z");
    expect(hs.at(-1)!.startUtc).toBe("2027-01-04T16:30:00.000Z");
    expect(hs[0]!.endUtc).toBe("2027-01-04T13:30:00.000Z");
  });

  it("servicio que no cabe: 90 min con cierre a las 12:00 ⇒ último inicio 10:30", () => {
    const hs = calcularHuecos(entrada({ servicio: { durationMinutes: 90, bufferMinutes: 0, requiresRoom: false } }));
    expect(inicios(hs).at(-1)).toBe("15:30");
  });

  it("servicio más largo que la jornada ⇒ ningún hueco", () => {
    const hs = calcularHuecos(entrada({ servicio: { durationMinutes: 300, bufferMinutes: 0, requiresRoom: false } }));
    expect(hs).toEqual([]);
  });

  it("el buffer no se le muestra al paciente pero puede caer después del cierre", () => {
    const hs = calcularHuecos(entrada({ servicio: { durationMinutes: 30, bufferMinutes: 15, requiresRoom: false } }));
    const ultimo = hs.at(-1)!;
    expect(ultimo.startUtc).toBe("2027-01-04T16:30:00.000Z");
    expect(ultimo.endUtc).toBe("2027-01-04T17:00:00.000Z");
    expect(ultimo.ocupadoHastaUtc).toBe("2027-01-04T17:15:00.000Z");
  });

  it("respeta la jornada partida del profesional", () => {
    const hs = calcularHuecos(
      entrada({
        clinica: {
          weeklyHours: { mon: [{ start: "08:00", end: "18:00" }] },
          timezone: BOG,
          granularidadMinutos: 60,
          minNoticeHours: 0,
        },
        servicio: { durationMinutes: 60, bufferMinutes: 0, requiresRoom: false },
        profesionales: [
          {
            id: "pro_a",
            name: "Dra. A",
            weeklyHours: { mon: [{ start: "08:00", end: "10:00" }, { start: "14:00", end: "16:00" }] },
          },
        ],
      })
    );
    expect(inicios(hs)).toEqual(["13:00", "14:00", "19:00", "20:00"]);
  });

  it("el aviso mínimo descarta lo que empieza demasiado pronto", () => {
    const hs = calcularHuecos(
      entrada({
        now: new Date("2027-01-04T13:10:00Z"), // 08:10 Bogotá
        clinica: {
          weeklyHours: { mon: [{ start: "08:00", end: "12:00" }] },
          timezone: BOG,
          granularidadMinutos: 15,
          minNoticeHours: 2,
        },
      })
    );
    expect(hs[0]!.startUtc).toBe("2027-01-04T15:15:00.000Z"); // ≥ 10:10 Bogotá
  });

  it("varios días: solo los que la clínica abre", () => {
    const hs = calcularHuecos(entrada({ desde: "2027-01-03", hasta: "2027-01-05" })); // dom–mar, solo abre lunes
    expect(new Set(hs.map((h) => dayIsoInTz(new Date(h.startUtc), BOG)))).toEqual(new Set([LUNES]));
  });

  it("zona horaria con horario de verano: 09:00 de pared se resuelve con el offset del día", () => {
    // 14 mar 2027: cambio de hora en Nueva York. Domingo 13 → EST (-5), lunes 15 → EDT (-4).
    const base = entrada({
      clinica: {
        weeklyHours: { sat: [{ start: "09:00", end: "10:00" }], mon: [{ start: "09:00", end: "10:00" }] },
        timezone: "America/New_York",
        granularidadMinutos: 60,
        minNoticeHours: 0,
      },
      servicio: { durationMinutes: 60, bufferMinutes: 0, requiresRoom: false },
      desde: "2027-03-13",
      hasta: "2027-03-15",
    });
    expect(calcularHuecos(base).map((h) => h.startUtc)).toEqual([
      "2027-03-13T14:00:00.000Z",
      "2027-03-15T13:00:00.000Z",
    ]);
  });

  it("granularidad o duración no positivas ⇒ vacío (no bucle infinito)", () => {
    expect(
      calcularHuecos(
        entrada({ clinica: { weeklyHours: { mon: [{ start: "08:00", end: "12:00" }] }, timezone: BOG, granularidadMinutos: 0, minNoticeHours: 0 } })
      )
    ).toEqual([]);
    expect(calcularHuecos(entrada({ servicio: { durationMinutes: 0, bufferMinutes: 0, requiresRoom: false } }))).toEqual([]);
  });
});

describe("calcularHuecos — ocupado, bloqueos y vacaciones", () => {
  it("una cita de 9:00–10:30 quita los inicios que la pisan (incluido el buffer)", () => {
    const hs = calcularHuecos(
      entrada({
        servicio: { durationMinutes: 30, bufferMinutes: 15, requiresRoom: false },
        ocupadoPorProfesional: new Map([
          ["pro_a", [{ startUtc: "2027-01-04T14:00:00.000Z", endUtc: "2027-01-04T15:30:00.000Z" }]],
        ]),
      })
    );
    const s = inicios(hs);
    // 08:15 + 30 + 15 = 09:00 → contiguo, sí. 08:30 + 45 pisa las 09:00, no.
    expect(s).toContain("13:15");
    expect(s).not.toContain("13:30");
    expect(s).not.toContain("14:00");
    expect(s).not.toContain("15:15");
    expect(s).toContain("15:30");
  });

  it("vacaciones del profesional (bloqueo de días enteros) ⇒ sin huecos para él", () => {
    const hs = calcularHuecos(
      entrada({
        profesionales: [
          { id: "pro_a", name: "Dra. A", weeklyHours: null },
          { id: "pro_b", name: "Dr. B", weeklyHours: null },
        ],
        ocupadoPorProfesional: new Map([
          ["pro_a", [{ startUtc: "2027-01-04T05:00:00.000Z", endUtc: "2027-01-09T05:00:00.000Z" }]],
        ]),
      })
    );
    expect(new Set(hs.map((h) => h.professionalId))).toEqual(new Set(["pro_b"]));
  });

  it("un bloqueo de clínica (festivo) afecta a todos los profesionales", () => {
    const hs = calcularHuecos(
      entrada({
        profesionales: [
          { id: "pro_a", name: "Dra. A", weeklyHours: null },
          { id: "pro_b", name: "Dr. B", weeklyHours: null },
        ],
        bloqueosClinica: [{ startUtc: "2027-01-04T13:00:00.000Z", endUtc: "2027-01-04T17:00:00.000Z" }],
      })
    );
    expect(hs).toEqual([]);
  });

  it("el bloqueo de un profesional no afecta a otro (R7)", () => {
    const hs = calcularHuecos(
      entrada({
        profesionales: [
          { id: "pro_a", name: "Dra. A", weeklyHours: null },
          { id: "pro_b", name: "Dr. B", weeklyHours: null },
        ],
        ocupadoPorProfesional: new Map([
          ["pro_a", [{ startUtc: "2027-01-04T13:00:00.000Z", endUtc: "2027-01-04T17:00:00.000Z" }]],
        ]),
      })
    );
    expect(hs.every((h) => h.professionalId === "pro_b")).toBe(true);
    expect(hs).toHaveLength(15);
  });
});

describe("calcularHuecos — unidades (R5)", () => {
  const conUnidad = { durationMinutes: 60, bufferMinutes: 0, requiresRoom: true };

  it("sin unidades configuradas y servicio que las requiere ⇒ sin huecos", () => {
    expect(calcularHuecos(entrada({ servicio: conUnidad, unidades: [] }))).toEqual([]);
  });

  it("asigna la primera unidad libre y salta a la siguiente si la primera está ocupada", () => {
    const hs = calcularHuecos(
      entrada({
        servicio: conUnidad,
        unidades: ["u1", "u2"],
        ocupadoPorUnidad: new Map([
          ["u1", [{ startUtc: "2027-01-04T13:00:00.000Z", endUtc: "2027-01-04T14:00:00.000Z" }]],
        ]),
      })
    );
    expect(hs[0]!.roomId).toBe("u2"); // 08:00 → u1 ocupada
    expect(hs.find((h) => h.startUtc === "2027-01-04T14:00:00.000Z")!.roomId).toBe("u1");
  });

  it("todas las unidades ocupadas ⇒ ese inicio no se ofrece aunque el profesional esté libre", () => {
    const hs = calcularHuecos(
      entrada({
        servicio: conUnidad,
        unidades: ["u1"],
        ocupadoPorUnidad: new Map([
          ["u1", [{ startUtc: "2027-01-04T13:00:00.000Z", endUtc: "2027-01-04T15:00:00.000Z" }]],
        ]),
      })
    );
    expect(hs[0]!.startUtc).toBe("2027-01-04T15:00:00.000Z");
  });

  it("servicio que no requiere unidad ⇒ roomId null y las unidades no importan", () => {
    const hs = calcularHuecos(entrada({ unidades: ["u1"], ocupadoPorUnidad: new Map([["u1", [{ startUtc: "2027-01-04T13:00:00.000Z", endUtc: "2027-01-04T17:00:00.000Z" }]]]) }));
    expect(hs).toHaveLength(15);
    expect(hs.every((h) => h.roomId === null)).toBe(true);
  });
});

describe("reparto sin preferencia (R6)", () => {
  const hueco = (pro: string): HuecoPro => ({
    startUtc: "2027-01-04T13:00:00.000Z",
    endUtc: "2027-01-04T13:30:00.000Z",
    ocupadoHastaUtc: "2027-01-04T13:30:00.000Z",
    professionalId: pro,
    professionalName: pro,
    roomId: null,
    label: "",
  });
  const carga = (citas: number, ultima: string | null): CargaProfesional => ({
    citasPorDia: new Map([[LUNES, citas]]),
    ultimaCitaUtc: ultima,
  });

  it("gana quien tiene menos citas ese día", () => {
    const c = new Map([
      ["pro_a", carga(3, null)],
      ["pro_b", carga(1, null)],
    ]);
    expect(elegirProfesional([hueco("pro_a"), hueco("pro_b")], c, LUNES)!.professionalId).toBe("pro_b");
  });

  it("empate ⇒ quien lleva más tiempo sin cita (nunca tuvo = primero)", () => {
    const c = new Map([
      ["pro_a", carga(1, "2027-01-03T20:00:00Z")],
      ["pro_b", carga(1, "2026-12-01T20:00:00Z")],
      ["pro_c", carga(1, null)],
    ]);
    expect(elegirProfesional([hueco("pro_a"), hueco("pro_b"), hueco("pro_c")], c, LUNES)!.professionalId).toBe("pro_c");
    expect(elegirProfesional([hueco("pro_a"), hueco("pro_b")], c, LUNES)!.professionalId).toBe("pro_b");
  });

  it("empate total ⇒ determinista por id; sin candidatos ⇒ null", () => {
    expect(elegirProfesional([hueco("pro_b"), hueco("pro_a")], new Map(), LUNES)!.professionalId).toBe("pro_a");
    expect(elegirProfesional([], new Map(), LUNES)).toBeNull();
  });

  it("huecosSinPreferencia deja un solo hueco por hora, con el profesional de R6", () => {
    const hs = calcularHuecos(
      entrada({
        profesionales: [
          { id: "pro_a", name: "Dra. A", weeklyHours: null },
          { id: "pro_b", name: "Dr. B", weeklyHours: null },
        ],
      })
    );
    expect(hs).toHaveLength(30);
    const c = new Map([["pro_a", carga(5, null)]]);
    const uno = huecosSinPreferencia(hs, c, (iso) => dayIsoInTz(new Date(iso), BOG));
    expect(uno).toHaveLength(15);
    expect(uno.every((h) => h.professionalId === "pro_b")).toBe(true);
  });
});

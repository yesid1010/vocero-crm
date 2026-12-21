import { describe, expect, it } from "vitest";
import { esTextoDeBaja, normalizar } from "@/server/recordatorios/baja";
import { resumirCitas } from "@/server/analytics/fork-recordatorios";

describe("baja por texto (R8)", () => {
  it("normaliza tildes, mayúsculas, signos y espacios", () => {
    expect(normalizar("  ¡No  quiero MÁS recordatorios!  ")).toBe("no quiero mas recordatorios");
  });
  it("acepta las frases exactas", () => {
    for (const t of ["No quiero recordatorios", "no quiero más recordatorios.", "NO MÁS RECORDATORIOS", "No me envíen recordatorios 🙏"]) {
      expect(esTextoDeBaja(t)).toBe(true);
    }
  });
  it("una frase con más contenido es conversación, no baja", () => {
    for (const t of [
      "no quiero recordatorios de la cita del martes, mejor llámenme",
      "quiero recordatorios",
      "recordatorios",
      "",
      null,
      undefined,
    ]) {
      expect(esTextoDeBaja(t)).toBe(false);
    }
  });
});

describe("métricas de recordatorios (F3-11)", () => {
  it("separa con/sin recordatorio y calcula tasas con su base", () => {
    const r = resumirCitas([
      { recordada: true, status: "realizada", confirmedVia: "paciente", n: 6 },
      { recordada: true, status: "realizada", confirmedVia: null, n: 1 },
      { recordada: true, status: "no_show", confirmedVia: null, n: 1 },
      { recordada: true, status: "cancelada", confirmedVia: null, n: 2 },
      { recordada: false, status: "realizada", confirmedVia: "recepcion", n: 1 },
      { recordada: false, status: "no_show", confirmedVia: null, n: 1 },
      { recordada: false, status: "agendada", confirmedVia: null, n: 2 },
    ]);
    expect(r.conRecordatorio).toMatchObject({ citas: 10, confirmadas: 6, confirmadasPorPaciente: 6, realizadas: 7, inasistencias: 1, canceladas: 2 });
    expect(r.conRecordatorio.tasaConfirmacion).toBeCloseTo(0.6);
    expect(r.conRecordatorio.tasaInasistencia).toBeCloseTo(1 / 8);
    expect(r.sinRecordatorio).toMatchObject({ citas: 4, confirmadas: 1, confirmadasPorPaciente: 0, pendientes: 2 });
    expect(r.sinRecordatorio.tasaInasistencia).toBeCloseTo(0.5);
  });
  it("sin citas, las tasas son null (no 0 %)", () => {
    const r = resumirCitas([]);
    expect(r.conRecordatorio.tasaConfirmacion).toBeNull();
    expect(r.sinRecordatorio.tasaInasistencia).toBeNull();
  });
});

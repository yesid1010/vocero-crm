import { describe, expect, it } from "vitest";
import { agruparPorProfesional, tasaAsistencia, type FilaCruda } from "@/server/analytics/fork-profesionales";

/** fork: 102 — F2-13. Agrupación pura de los resultados por profesional. */

const f = (p: string, s: string | null, status: FilaCruda["status"], n: number): FilaCruda => ({
  professionalId: p,
  professionalName: p === "a" ? "Dra. Ana" : "Dr. Beto",
  serviceId: s,
  serviceName: s === null ? null : s === "l" ? "Limpieza" : "Endodoncia",
  status,
  n,
});

describe("agruparPorProfesional", () => {
  const r = agruparPorProfesional([
    f("a", "l", "realizada", 6),
    f("a", "l", "no_show", 2),
    f("a", "e", "realizada", 2),
    f("a", "e", "cancelada", 1),
    f("b", "l", "agendada", 3),
    f("b", null, "realizada", 1),
  ]);

  it("suma por profesional y en total", () => {
    const ana = r.profesionales.find((p) => p.professionalId === "a")!;
    expect(ana).toMatchObject({ realizadas: 8, inasistencias: 2, canceladas: 1, pendientes: 0 });
    expect(r.totales).toMatchObject({ realizadas: 9, inasistencias: 2, canceladas: 1, pendientes: 3 });
  });

  it("asistencia = realizadas / (realizadas + inasistencias); sin base, null", () => {
    expect(r.profesionales.find((p) => p.professionalId === "a")!.asistencia).toBeCloseTo(0.8);
    expect(r.totales.asistencia).toBeCloseTo(9 / 11);
    expect(tasaAsistencia({ realizadas: 0, inasistencias: 0, canceladas: 4, pendientes: 2 })).toBeNull();
  });

  it("desglosa por servicio (el que más citas tiene primero) y nombra las citas sin servicio", () => {
    const ana = r.profesionales.find((p) => p.professionalId === "a")!;
    expect(ana.servicios.map((s) => [s.serviceName, s.realizadas, s.inasistencias, s.canceladas])).toEqual([
      ["Limpieza", 6, 2, 0],
      ["Endodoncia", 2, 0, 1],
    ]);
    const beto = r.profesionales.find((p) => p.professionalId === "b")!;
    expect(beto.servicios.map((s) => s.serviceName)).toContain("Sin servicio");
  });

  it("ordena profesionales por volumen", () => {
    expect(r.profesionales.map((p) => p.professionalId)).toEqual(["a", "b"]);
  });

  it("sin filas: todo en cero y sin profesionales", () => {
    expect(agruparPorProfesional([])).toEqual({
      totales: { realizadas: 0, inasistencias: 0, canceladas: 0, pendientes: 0, asistencia: null },
      profesionales: [],
    });
  });
});

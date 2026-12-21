import { describe, expect, it } from "vitest";
import {
  dentroDeHorario,
  diaDeSemana,
  franjas,
  horarioDelProfesional,
  posicion,
  PX_POR_FILA,
  ventanaDelDia,
} from "@/components/agenda-pro/horario";

/** fork: 102 — F2-12. Cuentas de la vista por profesional. */

describe("horario de la vista por profesional", () => {
  it("día de la semana de una fecha de pared", () => {
    expect(diaDeSemana("2027-01-04")).toBe("mon");
    expect(diaDeSemana("2027-01-10")).toBe("sun");
  });

  it("franjas ordenadas y fusionadas; descarta las vacías", () => {
    expect(
      franjas([
        { start: "14:00", end: "18:00" },
        { start: "08:00", end: "12:00" },
        { start: "11:00", end: "13:00" },
        { start: "10:00", end: "09:00" },
      ])
    ).toEqual([
      { ini: 480, fin: 780 },
      { ini: 840, fin: 1080 },
    ]);
  });

  it("horario del profesional = el suyo ∩ el de la clínica; sin propio, el de la clínica", () => {
    const clinica = { mon: [{ start: "08:00", end: "18:00" }] };
    expect(horarioDelProfesional(clinica, null, "mon")).toEqual([{ ini: 480, fin: 1080 }]);
    expect(horarioDelProfesional(clinica, { mon: [{ start: "07:00", end: "10:00" }, { start: "17:00", end: "20:00" }] }, "mon")).toEqual([
      { ini: 480, fin: 600 },
      { ini: 1020, fin: 1080 },
    ]);
    expect(horarioDelProfesional(clinica, { tue: [{ start: "08:00", end: "12:00" }] }, "mon")).toEqual([]);
  });

  it("ventana del día: de la primera apertura al último cierre, en horas enteras", () => {
    expect(ventanaDelDia([{ ini: 495, fin: 750 }], [])).toEqual({ ini: 480, fin: 780 });
    // una cita fuera de horario amplía la ventana para que se vea
    expect(ventanaDelDia([{ ini: 480, fin: 720 }], [{ ini: 1140, fin: 1170 }])).toEqual({ ini: 480, fin: 1200 });
    expect(ventanaDelDia([], [])).toEqual({ ini: 480, fin: 1080 });
  });

  it("posición en px y altura mínima de una fila", () => {
    expect(posicion(540, 600, 480)).toEqual({ top: 4 * PX_POR_FILA, height: 4 * PX_POR_FILA });
    expect(posicion(540, 541, 480).height).toBe(PX_POR_FILA);
  });

  it("dentro de horario: inicio incluido, fin excluido", () => {
    const b = [{ ini: 480, fin: 600 }];
    expect(dentroDeHorario(480, b)).toBe(true);
    expect(dentroDeHorario(585, b)).toBe(true);
    expect(dentroDeHorario(600, b)).toBe(false);
  });
});

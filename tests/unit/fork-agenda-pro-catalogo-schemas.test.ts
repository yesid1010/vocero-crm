import { describe, expect, it } from "vitest";
import {
  crearServicioSchema,
  editarProfesionalSchema,
  editarServicioSchema,
  editarUnidadSchema,
  horarioSchema,
} from "@/server/agenda-pro/catalogo";

/**
 * fork: 102 — Los esquemas de edición NO pueden inventar campos: en Zod 4 un
 * `.default()` aplica aun dentro de `.partial()`, y un PATCH de solo el nombre
 * reescribía `bufferMinutes`, `requiresRoom` e `isDefault` (bug real de F2-08).
 */
describe("esquemas de edición del catálogo", () => {
  it("PATCH de servicio solo trae lo que se mandó", () => {
    expect(editarServicioSchema.parse({ name: "Limpieza" })).toEqual({ name: "Limpieza" });
    expect(editarServicioSchema.parse({ durationMinutes: 60 })).toEqual({ durationMinutes: 60 });
  });

  it("PATCH de profesional y de unidad tampoco inventan campos", () => {
    expect(editarProfesionalSchema.parse({ name: "Dra" })).toEqual({ name: "Dra" });
    expect(editarUnidadSchema.parse({ active: false })).toEqual({ active: false });
  });

  it("crear servicio sí aplica los valores por defecto", () => {
    expect(crearServicioSchema.parse({ name: "Valoración", durationMinutes: 30 })).toEqual({
      name: "Valoración",
      durationMinutes: 30,
      bufferMinutes: 0,
      requiresRoom: true,
      isDefault: false,
    });
  });

  it("horario: días sueltos válidos; día desconocido o franjas cruzadas no", () => {
    expect(horarioSchema.safeParse({ mon: [{ start: "08:00", end: "12:00" }] }).success).toBe(true);
    expect(horarioSchema.safeParse({ lunes: [{ start: "08:00", end: "12:00" }] }).success).toBe(false);
    expect(
      horarioSchema.safeParse({ tue: [{ start: "08:00", end: "12:00" }, { start: "11:59", end: "13:00" }] }).success
    ).toBe(false);
  });
});

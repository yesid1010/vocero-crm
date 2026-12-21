import { describe, expect, it } from "vitest";
import { leerPayload } from "@/server/recordatorios/respuestas";

describe("payload de los botones del recordatorio", () => {
  it("lee rc:<id>:<acción>", () => {
    expect(leerPayload("rc:rem_abc123:confirmar")).toEqual({ reminderId: "rem_abc123", accion: "confirmar" });
    expect(leerPayload(" rc:rem_x:cancelar ")).toEqual({ reminderId: "rem_x", accion: "cancelar" });
    expect(leerPayload("rc:rem_x:cambiar")?.accion).toBe("cambiar");
  });
  it("ignora lo que no es nuestro o viene mal formado", () => {
    for (const p of [null, undefined, 42, "", "Confirmo", "rc:rem_x:borrar", "rc::confirmar", "rc:rem x:confirmar", "xx:rem_x:confirmar"]) {
      expect(leerPayload(p)).toBeNull();
    }
  });
});

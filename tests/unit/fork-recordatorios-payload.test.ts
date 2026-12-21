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

import { payloadsParaBotones } from "@/server/recordatorios/motor";
import { contarRespuestasRapidas, importableTemplate } from "@/server/whatsapp/templates";

describe("botones de la plantilla", () => {
  it("un payload por botón, en orden; ninguno sin botones", () => {
    expect(payloadsParaBotones("rem_1", 3)).toEqual(["rc:rem_1:confirmar", "rc:rem_1:cancelar", "rc:rem_1:cambiar"]);
    expect(payloadsParaBotones("rem_1", 2)).toEqual(["rc:rem_1:confirmar", "rc:rem_1:cancelar"]);
    expect(payloadsParaBotones("rem_1", 7)).toHaveLength(3);
    expect(payloadsParaBotones("rem_1", 0)).toBeUndefined();
  });
  it("cuenta solo las respuestas rápidas al sincronizar", () => {
    const remota = {
      name: "recordatorio",
      language: "es",
      status: "APPROVED",
      category: "UTILITY",
      components: [
        { type: "BODY", text: "Hola {{1}}, {{2}} el {{3}}" },
        {
          type: "BUTTONS",
          buttons: [
            { type: "QUICK_REPLY", text: "Confirmo" },
            { type: "QUICK_REPLY", text: "Cancelar" },
            { type: "QUICK_REPLY", text: "Cambiar hora" },
            { type: "PHONE_NUMBER", text: "Llamar" },
          ],
        },
      ],
    };
    expect(contarRespuestasRapidas(remota)).toBe(3);
    expect(importableTemplate(remota)?.quickReplies).toBe(3);
    expect(contarRespuestasRapidas({ components: [{ type: "BODY", text: "x" }] })).toBe(0);
  });
});

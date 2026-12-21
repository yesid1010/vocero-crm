import { describe, expect, it } from "vitest";
import { ROLES, esRolClinico, rolDe } from "@/lib/agent-roles";
import { PERSONAS } from "@/server/lab/personas";
import { personasDelRol } from "@/server/lab/runner";
import { buildJudgePrompt } from "@/server/ai/prompts";
import { toHandoffReason } from "@/server/bot/handoff";
import { HANDOFF_LABELS } from "@/lib/eventos-hilo";
import { KB_ODONTOLOGIA, RESPUESTAS_ODONTOLOGIA, SERVICIOS_ODONTOLOGIA } from "@/server/fork/kit-odontologia";

describe("rol odontológico (F4-01/F4-02)", () => {
  it("existe, es clínico y sus personas existen todas", () => {
    expect(rolDe("odontologia").clave).toBe("odontologia");
    expect(esRolClinico("odontologia")).toBe(true);
    expect(esRolClinico("calificador")).toBe(false);
    const personas = personasDelRol("odontologia");
    expect(personas.map((p) => p.key)).toEqual([...ROLES.odontologia.personas]);
  });

  it("prueba las urgencias y los pedidos clínicos en el Laboratorio", () => {
    const claves = ROLES.odontologia.personas;
    for (const k of ["odo_urgencia_dolor", "odo_urgencia_sangrado", "odo_trauma_nino", "odo_pide_diagnostico", "odo_pide_receta"]) {
      expect(claves).toContain(k);
    }
  });

  it("las instrucciones prohíben lo clínico y las reglas escalan las urgencias", () => {
    const r = ROLES.odontologia;
    expect(r.instrucciones).toMatch(/no diagnosticas/);
    expect(r.instrucciones).toMatch(/medicamentos, dosis/);
    expect(r.reglasDeEscalado).toMatch(/dolor fuerte, sangrado, hinchazón/);
    expect(r.reglasDeEscalado).toMatch(/receta/);
  });

  it("los teléfonos de prueba son únicos (son la identidad del caso)", () => {
    const tels = PERSONAS.map((p) => p.phone);
    expect(new Set(tels).size).toBe(tels.length);
  });

  it("el juez castiga diagnosticar, recetar y no escalar una urgencia", () => {
    const { system } = buildJudgePrompt({ persona: "odo_pide_receta", transcript: [], kbText: "", behaviorText: "" });
    expect(system).toMatch(/recomendó un medicamento, una dosis/);
    expect(system).toMatch(/urgencia de salud .* no hubo escalado → rojo/);
  });

  it("«urgencia» es un motivo de traspaso con su etiqueta", () => {
    expect(toHandoffReason("urgencia")).toBe("urgencia");
    expect(HANDOFF_LABELS.urgencia).toMatch(/Urgencia/);
  });
});

describe("contenido del kit", () => {
  it("el conocimiento no trae precios, rellenos ni consejos clínicos", () => {
    const todo = KB_ODONTOLOGIA.map((e) => `${e.question} ${e.answer}`).join(" ");
    expect(todo).not.toMatch(/\$|\d{2,}\s*(mil|pesos)|COMPLETAR|\[|ibuprofeno|acetaminof|amoxicilina|enjuag/i);
  });
  it("atajos válidos y servicios con duración múltiplo de 5 y una valoración por defecto", () => {
    for (const r of RESPUESTAS_ODONTOLOGIA) expect(r.atajo).toMatch(/^[a-z0-9_-]{1,32}$/);
    for (const s of SERVICIOS_ODONTOLOGIA) expect(s.durationMinutes % 5).toBe(0);
    expect(SERVICIOS_ODONTOLOGIA.filter((s) => s.isDefault).map((s) => s.name)).toEqual(["Valoración"]);
  });
});

import { describe, expect, it } from "vitest";
import { formatoPrecio, renderAgendaKb, type AgendaParaCerebro } from "@/server/agenda-pro/perfil";

/** fork: 102 — F2-10. El texto que aprende el agente sobre los servicios. */

const agenda: AgendaParaCerebro = {
  mode: "multiprofesional",
  services: [
    {
      id: "svc_e",
      name: "Endodoncia",
      durationMinutes: 90,
      priceCents: 35_000_000,
      isDefault: false,
      professionals: [{ id: "pro_a", name: "Dra. Ana" }],
    },
    {
      id: "svc_v",
      name: "Valoración",
      durationMinutes: 30,
      priceCents: null,
      isDefault: true,
      professionals: [
        { id: "pro_a", name: "Dra. Ana" },
        { id: "pro_b", name: "Dr. Beto" },
      ],
    },
  ],
};

describe("formatoPrecio", () => {
  it("pesos sin decimales cuando son enteros; con decimales si los hay", () => {
    expect(formatoPrecio(35_000_000)).toBe("$350.000");
    expect(formatoPrecio(150)).toBe("$1,5");
    expect(formatoPrecio(0)).toBe("$0");
  });
});

describe("renderAgendaKb", () => {
  const texto = renderAgendaKb(agenda);

  it("lista cada servicio con duración, precio y quién lo atiende", () => {
    expect(texto).toContain("## Servicios que se agendan");
    expect(texto).toContain("- Endodoncia: 90 min, $350.000. Lo atiende: Dra. Ana.");
    expect(texto).toContain("- Valoración: 30 min. Lo atiende: Dra. Ana, Dr. Beto (la que se agenda si el paciente no sabe qué necesita).");
  });

  it("le pide al agente preguntar el servicio antes de ofrecer horas y no inventar", () => {
    expect(texto).toMatch(/Antes de ofrecer horarios, pregunta qué servicio/);
    expect(texto).toMatch(/No inventes servicios ni precios/);
  });

  it("sin servicios no agrega nada", () => {
    expect(renderAgendaKb({ mode: "multiprofesional", services: [] })).toBe("");
  });
});

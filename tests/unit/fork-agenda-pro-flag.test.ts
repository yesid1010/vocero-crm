import { afterEach, describe, expect, it, vi } from "vitest";
import {
  agendaProDisabledResponse,
  agendaProEnabled,
  agendaProMisconfigured,
} from "@/server/agenda-pro/flag";
import { checkAgendaPro } from "@/server/doctor/fork-checks";
import { parseAgendaFlag } from "@/server/agenda/flag";
import { agendaProRequested } from "@/server/agenda-pro/flag";

/** fork: 102 — F2-02. La bandera depende de AGENDA y se apaga por defecto. */

afterEach(() => vi.unstubAllEnvs());

describe("agendaProEnabled", () => {
  it("apagada por defecto", () => {
    vi.stubEnv("AGENDA", "");
    vi.stubEnv("AGENDA_PRO", "");
    expect(agendaProEnabled()).toBe(false);
  });

  it("encendida solo con AGENDA y AGENDA_PRO", () => {
    vi.stubEnv("AGENDA", "on");
    vi.stubEnv("AGENDA_PRO", "sí");
    expect(agendaProEnabled()).toBe(true);
  });

  it("AGENDA_PRO sin AGENDA queda apagada y se reporta como incoherente", () => {
    vi.stubEnv("AGENDA", "");
    vi.stubEnv("AGENDA_PRO", "on");
    expect(agendaProEnabled()).toBe(false);
    expect(agendaProMisconfigured()).toBe(true);
  });

  it("AGENDA sola no enciende la multiprofesional", () => {
    vi.stubEnv("AGENDA", "on");
    vi.stubEnv("AGENDA_PRO", "off");
    expect(agendaProEnabled()).toBe(false);
    expect(agendaProMisconfigured()).toBe(false);
  });

  it("la superficie apagada responde 404 sin cuerpo", async () => {
    const res = agendaProDisabledResponse();
    expect(res.status).toBe(404);
    expect(await res.text()).toBe("");
  });
});

describe("valores que cuentan como encendida", () => {
  it.each(["on", "ON", " 1 ", "true", "si", "sí", "yes", "off", "0", "no", "", "encendida"])(
    "AGENDA_PRO=%j se lee igual que AGENDA",
    (v) => {
      vi.stubEnv("AGENDA_PRO", v);
      expect(agendaProRequested()).toBe(parseAgendaFlag(v));
    }
  );
});

describe("checkAgendaPro (doctor)", () => {
  it("skip si está apagada", () => {
    expect(checkAgendaPro({})[0]!.status).toBe("skip");
  });
  it("warn si falta AGENDA", () => {
    expect(checkAgendaPro({ AGENDA_PRO: "on" })[0]!.status).toBe("warn");
  });
  it("ok con las dos", () => {
    expect(checkAgendaPro({ AGENDA_PRO: "on", AGENDA: "1" })[0]!.status).toBe("ok");
  });
});

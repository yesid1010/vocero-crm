import { agendaEnabled } from "@/server/agenda/flag";

/**
 * fork: 103 — Si esta instancia tiene recordatorios de cita. Mismo patrón que
 * AGENDA y AGENDA_PRO: la variable decide si la superficie existe (404 si no).
 * Requiere AGENDA: sin agenda no hay citas que recordar.
 */
const ON = new Set(["on", "1", "true", "si", "sí", "yes"]);

export function recordatoriosEnabled(): boolean {
  return agendaEnabled() && ON.has((process.env.RECORDATORIOS ?? "").trim().toLowerCase());
}

export function recordatoriosDisabledResponse(): Response {
  return new Response(null, { status: 404 });
}

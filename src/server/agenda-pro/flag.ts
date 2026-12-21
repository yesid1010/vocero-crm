import { agendaEnabled, parseAgendaFlag } from "@/server/agenda/flag";

/**
 * fork: 102 — F2-02. Si esta instancia tiene agenda MULTIPROFESIONAL.
 *
 * Mismo patrón que `AGENDA` (ADR-001 del autor): el código viaja siempre, la
 * variable decide si existe. La migración 0037 se aplica siempre; con la
 * bandera apagada las tablas nuevas quedan vacías y las columnas nuevas de
 * `booking` en NULL, así que la agenda simple funciona exactamente igual.
 *
 * Depende de `AGENDA`: sin el motor de agenda no hay nada que volver
 * multiprofesional. `AGENDA_PRO=on` con `AGENDA` apagada ⇒ apagada (y el
 * doctor lo avisa como configuración incoherente).
 *
 * Se lee de `process.env` directo por la misma razón que `agendaEnabled()`:
 * preguntar si una feature existe no puede depender de que todo el entorno
 * valide.
 */
export function agendaProRequested(): boolean {
  return parseAgendaFlag(process.env.AGENDA_PRO);
}

export function agendaProEnabled(): boolean {
  return agendaEnabled() && agendaProRequested();
}

/** `AGENDA_PRO` encendida sin `AGENDA`: la bandera no hace nada. */
export function agendaProMisconfigured(): boolean {
  return agendaProRequested() && !agendaEnabled();
}

/** 404 por la misma razón que la agenda simple: la superficie no existe. */
export function agendaProDisabledResponse(): Response {
  return new Response(null, { status: 404 });
}

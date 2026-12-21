/**
 * fork: 102 — Códigos de Postgres que la agenda multiprofesional traduce.
 * Drizzle envuelve el error del driver: el código real puede venir en `cause`.
 */
export function pgErrorCode(err: unknown): string | null {
  if (typeof err !== "object" || err === null) return null;
  const code = (err as { code?: unknown }).code;
  if (typeof code === "string") return code;
  return pgErrorCode((err as { cause?: unknown }).cause);
}

/** 23P01: la EXCLUDE anti-choque (profesional o unidad) rechazó la cita. */
export const isExclusionViolation = (err: unknown) => pgErrorCode(err) === "23P01";

/** 23503: FK compuesta — un id de otra organización o algo con dependencias. */
export const isForeignKeyViolation = (err: unknown) => pgErrorCode(err) === "23503";

// fork: F1-06 — código de instalación para el PRIMER registro.
//
// El registro público queda abierto hasta que existe la primera organización
// (FR-060). Entre el despliegue y el momento en que el dueño se registra,
// cualquiera que encuentre la URL podía quedarse como propietario. Con
// SETUP_TOKEN definido, ese primer registro exige el código (cabecera
// `x-setup-token`). Sin la variable, todo sigue como antes.
import { timingSafeEqual } from "node:crypto";
import { count } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { SETUP_TOKEN_HEADER } from "@/lib/setup-token-header";

export { SETUP_TOKEN_HEADER };

/** El código configurado, o null si la instalación no lo usa. */
export function configuredSetupToken(
  raw: string | undefined = process.env.SETUP_TOKEN
): string | null {
  const v = raw?.trim();
  return v ? v : null;
}

/** Comparación en tiempo constante (no revela cuántos caracteres coinciden). */
export function setupTokenMatches(provided: string | null | undefined, expected: string): boolean {
  if (!provided) return false;
  const a = Buffer.from(provided.trim());
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

async function hasAnyOrganization(): Promise<boolean> {
  const rows = await getDb().select({ n: count() }).from(schema.organization);
  return (rows[0]?.n ?? 0) > 0;
}

export type SetupTokenCheck =
  | { ok: true }
  | { ok: false; reason: "missing" | "invalid" };

/**
 * Decide si un registro público puede seguir. Solo exige el código cuando hay
 * SETUP_TOKEN y todavía no existe ninguna organización (el primer dueño).
 * `orgExists` se inyecta en las pruebas.
 */
export async function checkFirstSignupToken(
  headers: Headers | null | undefined,
  deps: {
    expected?: string | null;
    orgExists?: () => Promise<boolean>;
  } = {}
): Promise<SetupTokenCheck> {
  const expected = deps.expected === undefined ? configuredSetupToken() : deps.expected;
  if (!expected) return { ok: true };
  const orgExists = deps.orgExists ?? hasAnyOrganization;
  if (await orgExists()) return { ok: true };
  const provided = headers?.get(SETUP_TOKEN_HEADER);
  if (!provided) return { ok: false, reason: "missing" };
  return setupTokenMatches(provided, expected) ? { ok: true } : { ok: false, reason: "invalid" };
}

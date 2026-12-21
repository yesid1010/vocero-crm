import { randomUUID } from "node:crypto";
import postgres from "postgres";

/**
 * fork: utilidades de las pruebas de integración. Conexión cruda (sin Drizzle)
 * a propósito: lo que se prueba aquí es la BASE, no el ORM.
 */

export function testDatabaseUrl(): string {
  const url = process.env.TEST_DATABASE_URL;
  if (!url) {
    throw new Error(
      "TEST_DATABASE_URL no está definida. Apunta a una base de PRUEBA ya migrada."
    );
  }
  if (/prod/i.test(url)) {
    throw new Error("TEST_DATABASE_URL parece de producción; me niego a correr.");
  }
  return url;
}

export function connect(max = 1) {
  return postgres(testDatabaseUrl(), {
    max,
    onnotice: () => {},
    connection: { TimeZone: "UTC" },
  });
}

export type Sql = ReturnType<typeof connect>;

export const id = (prefix: string) => `${prefix}_${randomUUID()}`;

/** Código SQLSTATE de un error de postgres-js, o null. */
export function pgCode(err: unknown): string | null {
  return typeof err === "object" && err !== null && "code" in err
    ? String((err as { code: unknown }).code)
    : null;
}

export async function expectPgError(
  promise: Promise<unknown>,
  code: string
): Promise<void> {
  try {
    await promise;
  } catch (err) {
    if (pgCode(err) === code) return;
    throw new Error(`Se esperaba SQLSTATE ${code} y llegó ${pgCode(err)}: ${String(err)}`);
  }
  throw new Error(`Se esperaba SQLSTATE ${code} y la sentencia pasó`);
}

export async function createOrg(sql: Sql): Promise<string> {
  const org = id("org");
  await sql`insert into organization (id, name) values (${org}, ${"Prueba " + org})`;
  return org;
}

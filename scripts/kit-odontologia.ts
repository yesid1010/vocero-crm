/**
 * fork: 104 — F4-01. `pnpm kit:odontologia [-- --telefono "+57 300 123 4567"]`
 *
 * Carga el kit odontológico en la organización de la instancia (una
 * instancia = un consultorio). Idempotente. Imprime lo que falta completar.
 */
import { asc } from "drizzle-orm";
import { getDb, getSql, schema } from "@/lib/db";
import { aplicarKitOdontologia } from "@/server/fork/kit-odontologia";

function arg(nombre: string): string | null {
  const i = process.argv.indexOf(`--${nombre}`);
  return i >= 0 ? (process.argv[i + 1] ?? null) : null;
}

async function main(): Promise<number> {
  const orgs = await getDb()
    .select({ id: schema.organization.id, name: schema.organization.name })
    .from(schema.organization)
    .orderBy(asc(schema.organization.createdAt));
  if (orgs.length === 0) {
    console.log("• Todavía no hay organización: crea la cuenta del consultorio y vuelve a correrlo.");
    return 1;
  }
  const telefono = arg("telefono");
  if (telefono && !/^\+?[\d\s()-]{7,30}$/.test(telefono)) {
    console.error("✗ Teléfono no válido. Ejemplo: --telefono \"+57 300 123 4567\"");
    return 1;
  }
  for (const o of orgs) {
    const r = await aplicarKitOdontologia(o.id, { telefonoUrgencias: telefono });
    console.log(`✓ ${o.name}: rol «Recepción odontológica» cargado`);
    console.log(`  conocimiento ${r.kb.creadas} nuevas · respuestas rápidas ${r.respuestas.creadas} nuevas` + (r.servicios ? ` · servicios ${r.servicios.creados} nuevos` : ""));
    if (r.pendientes.length) {
      console.log("  Falta completar:");
      for (const p of r.pendientes) console.log(`   - ${p}`);
    }
  }
  return 0;
}

main()
  .then(async (code) => {
    await getSql().end();
    process.exit(code);
  })
  .catch(async (err) => {
    console.error(err);
    await getSql().end().catch(() => undefined);
    process.exit(1);
  });

/**
 * fork: 102 — F2-05. `pnpm agenda-pro:activar`
 *
 * Pasa cada organización de la instancia a agenda multiprofesional: crea el
 * profesional por defecto (si no hay) y le asigna las citas existentes.
 * Idempotente: se puede correr las veces que sea. Se corre UNA vez al encender
 * AGENDA_PRO; después, los profesionales se gestionan desde Ajustes.
 *
 * Sale con 1 si alguna organización quedó con citas en conflicto (datos viejos
 * que se cruzan), listando cuáles, para reasignarlas a mano.
 */
import { asc } from "drizzle-orm";
import { getDb, getSql, schema } from "@/lib/db";
import { activarAgendaPro } from "@/server/agenda-pro/activacion";
import { agendaProEnabled, agendaProMisconfigured } from "@/server/agenda-pro/flag";

async function main(): Promise<number> {
  if (agendaProMisconfigured()) {
    console.error("✗ AGENDA_PRO está encendida pero AGENDA no. Agrega AGENDA=on.");
    return 1;
  }
  if (!agendaProEnabled()) {
    console.log("• AGENDA_PRO apagada: activa la bandera antes (AGENDA=on y AGENDA_PRO=on).");
    return 0;
  }

  const orgs = await getDb()
    .select({ id: schema.organization.id, name: schema.organization.name })
    .from(schema.organization)
    .orderBy(asc(schema.organization.createdAt));

  if (orgs.length === 0) {
    console.log("• No hay organizaciones todavía: nada que activar.");
    return 0;
  }

  let conConflictos = false;
  for (const o of orgs) {
    const r = await activarAgendaPro(o.id);
    console.log(
      `✓ ${o.name}: profesional ${r.creado ? "creado" : "existente"} (${r.professionalId}), ` +
        `${r.asignadas} cita(s) asignada(s)`
    );
    if (r.enConflicto.length > 0) {
      conConflictos = true;
      console.warn(
        `  ⚠ ${r.enConflicto.length} cita(s) se cruzan con otra y quedaron sin profesional: ` +
          r.enConflicto.join(", ")
      );
    }
  }
  return conConflictos ? 1 : 0;
}

main()
  .then(async (code) => {
    await getSql().end();
    process.exit(code);
  })
  .catch(async (err) => {
    console.error("✗ Falló la activación:", err instanceof Error ? err.message : err);
    await getSql().end({ timeout: 1 });
    process.exit(1);
  });

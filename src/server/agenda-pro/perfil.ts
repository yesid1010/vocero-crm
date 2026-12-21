import { asc, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { agendaProEnabled } from "@/server/agenda-pro/flag";

/**
 * fork: 102 — F2-10. Lo que el agente necesita saber de la agenda
 * multiprofesional, por el camino que TODO cerebro ya lee: el conocimiento
 * (`kb` de `GET /api/bot/profile`). Sin cambiar a Nea, el agente sabe qué
 * servicios hay, cuánto duran y cuánto cuestan, y que debe preguntar el
 * servicio antes de ofrecer horas.
 *
 * El bloque estructurado `agenda` va además en el perfil para los cerebros
 * que quieran usar ids (servicio y profesional) al consultar y reservar.
 */

export type ServicioParaCerebro = {
  id: string;
  name: string;
  durationMinutes: number;
  priceCents: number | null;
  isDefault: boolean;
  professionals: { id: string; name: string }[];
};

export type AgendaParaCerebro = {
  mode: "multiprofesional";
  services: ServicioParaCerebro[];
};

export async function agendaParaCerebro(organizationId: string): Promise<AgendaParaCerebro | null> {
  if (!agendaProEnabled()) return null;
  const db = getDb();
  const servicios = await db
    .select()
    .from(schema.service)
    .where(scoped(schema.service.organizationId, organizationId, eq(schema.service.active, true)))
    .orderBy(asc(schema.service.name));
  const quien = await db
    .select({
      serviceId: schema.professionalService.serviceId,
      id: schema.professional.id,
      name: schema.professional.name,
    })
    .from(schema.professionalService)
    .innerJoin(schema.professional, eq(schema.professional.id, schema.professionalService.professionalId))
    .where(
      scoped(schema.professionalService.organizationId, organizationId, eq(schema.professional.active, true))
    )
    .orderBy(asc(schema.professional.name));
  return {
    mode: "multiprofesional",
    services: servicios
      .map((s) => ({
        id: s.id,
        name: s.name,
        durationMinutes: s.durationMinutes,
        priceCents: s.priceCents,
        isDefault: s.isDefault,
        professionals: quien.filter((q) => q.serviceId === s.id).map(({ id, name }) => ({ id, name })),
      }))
      // Un servicio que nadie presta no se puede agendar: no se anuncia.
      .filter((s) => s.professionals.length > 0),
  };
}

/** $350.000 — precio informativo; sin decimales si son cero. */
export function formatoPrecio(priceCents: number): string {
  const valor = priceCents / 100;
  return `$${new Intl.NumberFormat("es-CO", { maximumFractionDigits: Number.isInteger(valor) ? 0 : 2 }).format(valor)}`;
}

/** PURA: el bloque de texto que se agrega al conocimiento del agente. */
export function renderAgendaKb(agenda: AgendaParaCerebro): string {
  if (agenda.services.length === 0) return "";
  const lineas = agenda.services.map((s) => {
    const precio = s.priceCents !== null ? `, ${formatoPrecio(s.priceCents)}` : "";
    const quienes = s.professionals.map((p) => p.name).join(", ");
    const defecto = s.isDefault ? " (la que se agenda si el paciente no sabe qué necesita)" : "";
    return `- ${s.name}: ${s.durationMinutes} min${precio}. Lo atiende: ${quienes}${defecto}.`;
  });
  return [
    "## Servicios que se agendan",
    ...lineas,
    "",
    "Antes de ofrecer horarios, pregunta qué servicio necesita el paciente. Cada servicio dura distinto y no todos los profesionales los atienden. No inventes servicios ni precios que no estén en esta lista.",
  ].join("\n");
}

export type AgendaDelContexto = { id: string; name: string; description: string };

/**
 * F2-10b — `booking.agendas` del contexto: el mismo formato que ya manda
 * Vocero Cloud y que Nea sabe leer (prompt «con quién», herramienta
 * `propose_slots(profesional)`). Un profesional por agenda; la descripción
 * dice qué atiende para que el agente no elija por el paciente a alguien que
 * no hace lo que pidió. Solo profesionales activos con al menos un servicio.
 */
export async function agendasParaContexto(organizationId: string): Promise<AgendaDelContexto[] | null> {
  const agenda = await agendaParaCerebro(organizationId);
  if (!agenda) return null;
  const pros = new Map<string, { name: string; servicios: string[] }>();
  for (const s of agenda.services) {
    for (const p of s.professionals) {
      const e = pros.get(p.id) ?? { name: p.name, servicios: [] };
      e.servicios.push(s.name);
      pros.set(p.id, e);
    }
  }
  return [...pros.entries()]
    .map(([id, p]) => ({ id, name: p.name, description: `Atiende: ${p.servicios.join(", ")}` }))
    .sort((a, b) => a.name.localeCompare(b.name, "es"));
}

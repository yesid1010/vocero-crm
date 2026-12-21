import { asc, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { apiError } from "@/lib/api";
import { requireBotKey, resolveInstanceOrg } from "@/server/bot/auth";
import { serializeBotProfile, type BotLlm } from "@/server/bot/profile";
import { resolveAiProvider } from "@/lib/ai/provider";
import { agendaParaCerebro, renderAgendaKb } from "@/server/agenda-pro/perfil";

export const dynamic = "force-dynamic";

/**
 * Perfil del agente + knowledge base para un cerebro externo.
 * GET /api/bot/profile → {profile, kb, resources}. Sin caché: cada consulta
 * refleja lo que el dueño dejó en la UI al momento (el TTL vive del lado del
 * bot, que es quien sabe cada cuánto le conviene releer).
 */
export async function GET(req: Request) {
  const denied = requireBotKey(req);
  if (denied) return denied;

  const organizationId = await resolveInstanceOrg();
  if (!organizationId) {
    return apiError(409, "no_org", "La instancia aún no tiene organización");
  }

  const db = getDb();
  const profiles = await db
    .select()
    .from(schema.agentProfile)
    .where(eq(schema.agentProfile.organizationId, organizationId))
    .limit(1);
  const profile = profiles[0];
  if (!profile) {
    // Condición esperada (instancia sin perfil): el bot cae a su brief local.
    return apiError(404, "no_profile", "La instancia no tiene perfil de agente");
  }

  const kb = await db
    .select()
    .from(schema.kbEntry)
    .where(eq(schema.kbEntry.organizationId, organizationId))
    .orderBy(asc(schema.kbEntry.createdAt));

  // 036 — Con qué piensa el cerebro que no trae llave: el proxy del CRM.
  const ia = await resolveAiProvider(organizationId);
  const llm: BotLlm = ia.ok && ia.provider.model ? { path: "/api/bot/llm", model: ia.provider.model } : null;

  const payload = serializeBotProfile(profile, kb, llm);

  // fork: 102 — F2-10. Con AGENDA_PRO, el agente conoce los servicios: por el
  // conocimiento (lo lee cualquier cerebro) y en `agenda` (estructurado).
  // Aditivo: sin la bandera la respuesta es idéntica a la de siempre.
  const agenda = await agendaParaCerebro(organizationId);
  if (agenda) {
    const bloque = renderAgendaKb(agenda);
    const kbConAgenda = !bloque
      ? payload.kb
      : kb.length === 0
        ? bloque
        : `${payload.kb}\n\n${bloque}`;
    return Response.json({ ...payload, kb: kbConAgenda, agenda });
  }
  return Response.json(payload);
}

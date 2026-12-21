import { parseBody, withAuth } from "@/lib/api";
import { withConfigAuth } from "@/lib/api-config";
import { enRecordatorios } from "@/server/recordatorios/http";
import { botonesDeLaElegida, configSchema, guardarConfig, leerConfig } from "@/server/recordatorios/settings";

// fork: 103 — F3-03. Ver: todo el equipo. Cambiar: owner/admin.
export const dynamic = "force-dynamic";

export const GET = withAuth(async (session) =>
  enRecordatorios(async () => {
    const settings = await leerConfig(session.organizationId);
    return Response.json({ settings, botones: await botonesDeLaElegida(session.organizationId, settings.templateId) });
  })
);

export const PUT = withConfigAuth(async (session, req: Request) =>
  enRecordatorios(async () => {
    const body = await parseBody(req, configSchema);
    if (!body.ok) return body.response;
    const settings = await guardarConfig(session.organizationId, body.data);
    return Response.json({ settings, botones: await botonesDeLaElegida(session.organizationId, settings.templateId) });
  })
);

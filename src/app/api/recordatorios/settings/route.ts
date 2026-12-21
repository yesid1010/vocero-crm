import { parseBody, withAuth } from "@/lib/api";
import { withConfigAuth } from "@/lib/api-config";
import { enRecordatorios } from "@/server/recordatorios/http";
import { configSchema, guardarConfig, leerConfig } from "@/server/recordatorios/settings";

// fork: 103 — F3-03. Ver: todo el equipo. Cambiar: owner/admin.
export const dynamic = "force-dynamic";

export const GET = withAuth(async (session) =>
  enRecordatorios(async () => Response.json({ settings: await leerConfig(session.organizationId) }))
);

export const PUT = withConfigAuth(async (session, req: Request) =>
  enRecordatorios(async () => {
    const body = await parseBody(req, configSchema);
    if (!body.ok) return body.response;
    return Response.json({ settings: await guardarConfig(session.organizationId, body.data) });
  })
);

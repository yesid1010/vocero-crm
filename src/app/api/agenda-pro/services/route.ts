import { parseBody, withAuth } from "@/lib/api";
import { withConfigAuth } from "@/lib/api-config";
import { crearServicio, crearServicioSchema, listarServicios } from "@/server/agenda-pro/catalogo";
import { enAgendaPro } from "@/server/agenda-pro/http";

// fork: 102 — F2-08. Todos ven la lista; solo owner/admin crean.
export const dynamic = "force-dynamic";

export const GET = withAuth(async (session) =>
  enAgendaPro(async () => Response.json({ services: await listarServicios(session.organizationId) }))
);

export const POST = withConfigAuth(async (session, req: Request) =>
  enAgendaPro(async () => {
    const body = await parseBody(req, crearServicioSchema);
    if (!body.ok) return body.response;
    const service = await crearServicio(session.organizationId, body.data);
    return Response.json({ service }, { status: 201 });
  })
);

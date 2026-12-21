import { parseBody, withAuth } from "@/lib/api";
import { withConfigAuth } from "@/lib/api-config";
import { crearUnidad, crearUnidadSchema, listarUnidades } from "@/server/agenda-pro/catalogo";
import { enAgendaPro } from "@/server/agenda-pro/http";

// fork: 102 — F2-08. Todos ven la lista; solo owner/admin crean.
export const dynamic = "force-dynamic";

export const GET = withAuth(async (session) =>
  enAgendaPro(async () => Response.json({ rooms: await listarUnidades(session.organizationId) }))
);

export const POST = withConfigAuth(async (session, req: Request) =>
  enAgendaPro(async () => {
    const body = await parseBody(req, crearUnidadSchema);
    if (!body.ok) return body.response;
    const room = await crearUnidad(session.organizationId, body.data);
    return Response.json({ room }, { status: 201 });
  })
);

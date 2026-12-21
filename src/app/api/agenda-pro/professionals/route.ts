import { parseBody, withAuth } from "@/lib/api";
import { withConfigAuth } from "@/lib/api-config";
import { crearProfesional, crearProfesionalSchema, listarProfesionales } from "@/server/agenda-pro/catalogo";
import { enAgendaPro } from "@/server/agenda-pro/http";

// fork: 102 — F2-08. Profesionales: todos ven la lista (agendan), solo owner/admin crean.
export const dynamic = "force-dynamic";

export const GET = withAuth(async (session) =>
  enAgendaPro(async () => Response.json({ professionals: await listarProfesionales(session.organizationId) }))
);

export const POST = withConfigAuth(async (session, req: Request) =>
  enAgendaPro(async () => {
    const body = await parseBody(req, crearProfesionalSchema);
    if (!body.ok) return body.response;
    const professional = await crearProfesional(session.organizationId, body.data);
    return Response.json({ professional }, { status: 201 });
  })
);

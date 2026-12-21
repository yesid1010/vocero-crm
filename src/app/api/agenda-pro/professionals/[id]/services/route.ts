import { parseBody } from "@/lib/api";
import { withConfigAuth } from "@/lib/api-config";
import { asignarServicios, idsSchema } from "@/server/agenda-pro/catalogo";
import { enAgendaPro, type ParamsId } from "@/server/agenda-pro/http";

// fork: 102 — F2-08. Reemplaza los servicios que presta el profesional.
export const dynamic = "force-dynamic";

export const PUT = withConfigAuth(async (session, req: Request, ctx: ParamsId) =>
  enAgendaPro(async () => {
    const { id } = await ctx.params;
    const body = await parseBody(req, idsSchema);
    if (!body.ok) return body.response;
    return Response.json({ serviceIds: await asignarServicios(session.organizationId, id, body.data.ids) });
  })
);

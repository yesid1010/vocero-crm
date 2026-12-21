import { parseBody } from "@/lib/api";
import { withConfigAuth } from "@/lib/api-config";
import { borrarServicio, editarServicio, editarServicioSchema } from "@/server/agenda-pro/catalogo";
import { enAgendaPro, type ParamsId } from "@/server/agenda-pro/http";

// fork: 102 — F2-08. Editar/desactivar y borrar (409 si tiene citas: se desactiva).
export const dynamic = "force-dynamic";

export const PATCH = withConfigAuth(async (session, req: Request, ctx: ParamsId) =>
  enAgendaPro(async () => {
    const { id } = await ctx.params;
    const body = await parseBody(req, editarServicioSchema);
    if (!body.ok) return body.response;
    return Response.json({ service: await editarServicio(session.organizationId, id, body.data) });
  })
);

export const DELETE = withConfigAuth(async (session, _req: Request, ctx: ParamsId) =>
  enAgendaPro(async () => {
    const { id } = await ctx.params;
    await borrarServicio(session.organizationId, id);
    return new Response(null, { status: 204 });
  })
);

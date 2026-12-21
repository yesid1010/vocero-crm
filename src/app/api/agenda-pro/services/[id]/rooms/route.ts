import { parseBody } from "@/lib/api";
import { withConfigAuth } from "@/lib/api-config";
import { asignarUnidades, idsSchema } from "@/server/agenda-pro/catalogo";
import { enAgendaPro, type ParamsId } from "@/server/agenda-pro/http";

// fork: 102 — F2-08. Unidades permitidas para el servicio; lista vacía = cualquiera (R5).
export const dynamic = "force-dynamic";

export const PUT = withConfigAuth(async (session, req: Request, ctx: ParamsId) =>
  enAgendaPro(async () => {
    const { id } = await ctx.params;
    const body = await parseBody(req, idsSchema);
    if (!body.ok) return body.response;
    return Response.json({ roomIds: await asignarUnidades(session.organizationId, id, body.data.ids) });
  })
);

import { z } from "zod";
import { apiError, withAuth } from "@/lib/api";
import { leerBaja, marcarBaja } from "@/server/recordatorios/baja";
import { enRecordatorios } from "@/server/recordatorios/http";

// fork: 103 — F3-09 (R8). La recepción ve, marca o revierte la baja de
// recordatorios de un paciente (p. ej. lo pidió por teléfono).
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };
const Cuerpo = z.object({ optOut: z.boolean() }).strict();

export const GET = withAuth(async (session, _req: Request, ctx: Params) =>
  enRecordatorios(async () => {
    const { id } = await ctx.params;
    return Response.json(await leerBaja(session.organizationId, id));
  })
);

export const PUT = withAuth(async (session, req: Request, ctx: Params) =>
  enRecordatorios(async () => {
    const { id } = await ctx.params;
    const parsed = Cuerpo.safeParse(await req.json().catch(() => null));
    if (!parsed.success) return apiError(422, "invalid", "Se espera { optOut: boolean }");
    const { estado } = await marcarBaja(session.organizationId, id, parsed.data.optOut);
    return Response.json(estado);
  })
);

import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { FORBIDDEN_CONFIG_MESSAGE } from "@/lib/api-config";
import { canConfigure } from "@/lib/auth/roles";
import type { WeeklyHours } from "@/server/agenda/settings";
import { editarHorarioProfesional, esElProfesional, horarioSchema } from "@/server/agenda-pro/catalogo";
import { enAgendaPro, type ParamsId } from "@/server/agenda-pro/http";

// fork: 102 — F2-08. El horario lo cambia owner/admin O el propio profesional
// vinculado (spec 102, Permisos). Chequeo de rol interno: ver
// tests/unit/fork-settings-permisos.test.ts (CON_CHEQUEO_INTERNO).
export const dynamic = "force-dynamic";

const bodySchema = z.object({ weeklyHours: horarioSchema.nullable() });

export const PUT = withAuth(async (session, req: Request, ctx: ParamsId) =>
  enAgendaPro(async () => {
    const { id } = await ctx.params;
    const puede =
      canConfigure(session.role) || (await esElProfesional(session.organizationId, id, session.userId));
    if (!puede) return apiError(403, "forbidden", FORBIDDEN_CONFIG_MESSAGE);
    const body = await parseBody(req, bodySchema);
    if (!body.ok) return body.response;
    const professional = await editarHorarioProfesional(
      session.organizationId,
      id,
      body.data.weeklyHours as WeeklyHours | null
    );
    return Response.json({ professional });
  })
);

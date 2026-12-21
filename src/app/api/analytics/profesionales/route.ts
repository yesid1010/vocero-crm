import { apiError, withAuth } from "@/lib/api";
import { PeriodError, periodFromRequest } from "@/server/analytics/period";
import { bloqueProfesionales } from "@/server/analytics/fork-profesionales";
import { enAgendaPro } from "@/server/agenda-pro/http";

// fork: 102 — F2-13. Resultados por profesional y servicio. 404 sin AGENDA_PRO.
export const dynamic = "force-dynamic";

export const GET = withAuth(async (session, req: Request) =>
  enAgendaPro(async () => {
    try {
      const period = await periodFromRequest(session.organizationId, new URL(req.url));
      return Response.json(await bloqueProfesionales(session.organizationId, period));
    } catch (err) {
      if (err instanceof PeriodError) return apiError(422, "invalid_period", err.message);
      throw err;
    }
  })
);

import { apiError, withAuth } from "@/lib/api";
import { PeriodError, periodFromRequest } from "@/server/analytics/period";
import { bloqueRecordatorios } from "@/server/analytics/fork-recordatorios";
import { enRecordatorios } from "@/server/recordatorios/http";

// fork: 103 — F3-11. Confirmación e inasistencia con y sin recordatorio. 404 sin RECORDATORIOS.
export const dynamic = "force-dynamic";

export const GET = withAuth(async (session, req: Request) =>
  enRecordatorios(async () => {
    try {
      const period = await periodFromRequest(session.organizationId, new URL(req.url));
      return Response.json(await bloqueRecordatorios(session.organizationId, period));
    } catch (err) {
      if (err instanceof PeriodError) return apiError(422, "invalid_period", err.message);
      throw err;
    }
  })
);

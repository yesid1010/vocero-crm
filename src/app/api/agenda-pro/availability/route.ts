import { apiError, withAuth } from "@/lib/api";
import { bookingErrorResponse } from "@/server/agenda/http";
import { enAgendaPro } from "@/server/agenda-pro/http";
import { disponibilidadPro } from "@/server/agenda-pro/reservas";

// fork: 102 — F2-12. Huecos para la recepción (NO registra oferta: eso es del agente).
export const dynamic = "force-dynamic";

const ISO_DIA = /^\d{4}-\d{2}-\d{2}$/;

export const GET = withAuth(async (session, req: Request) =>
  enAgendaPro(async () => {
    const url = new URL(req.url);
    const serviceId = url.searchParams.get("serviceId")?.trim();
    const date = url.searchParams.get("date")?.trim();
    if (!serviceId) return apiError(422, "invalid_body", "Falta serviceId");
    if (date && !ISO_DIA.test(date)) return apiError(422, "invalid_body", "date debe ser AAAA-MM-DD");
    try {
      const slots = await disponibilidadPro({
        organizationId: session.organizationId,
        serviceId,
        professionalId: url.searchParams.get("professionalId")?.trim() || null,
        ...(date ? { desde: date, hasta: date } : {}),
      });
      return Response.json({ slots });
    } catch (err) {
      return bookingErrorResponse(err);
    }
  })
);

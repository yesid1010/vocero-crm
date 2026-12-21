import { z } from "zod";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { addDaysISO } from "@/lib/time/slots";
import { bookingErrorResponse, bookingPayload } from "@/server/agenda/http";
import { citasDelRango, RANGO_MAX_DIAS } from "@/server/agenda-pro/calendario";
import { enAgendaPro } from "@/server/agenda-pro/http";
import { reservarPro } from "@/server/agenda-pro/reservas";

// fork: 102 — F2-12. Citas del rango (vista por profesional) y crear desde la recepción.
export const dynamic = "force-dynamic";

const ISO_DIA = /^\d{4}-\d{2}-\d{2}$/;

export const GET = withAuth(async (session, req: Request) =>
  enAgendaPro(async () => {
    const url = new URL(req.url);
    const desde = url.searchParams.get("desde") ?? "";
    const hasta = url.searchParams.get("hasta") ?? desde;
    if (!ISO_DIA.test(desde) || !ISO_DIA.test(hasta) || hasta < desde) {
      return apiError(422, "invalid_body", "desde/hasta deben ser AAAA-MM-DD y desde ≤ hasta");
    }
    if (hasta > addDaysISO(desde, RANGO_MAX_DIAS - 1)) {
      return apiError(422, "invalid_body", `El rango no puede pasar de ${RANGO_MAX_DIAS} días`);
    }
    return Response.json({ bookings: await citasDelRango(session.organizationId, desde, hasta) });
  })
);

const crearSchema = z.object({
  serviceId: z.string().min(1),
  professionalId: z.string().min(1).nullish(),
  startUtc: z.string().min(1),
  contactId: z.string().min(1),
  notes: z.string().max(2000).nullish(),
});

export const POST = withAuth(async (session, req: Request) =>
  enAgendaPro(async () => {
    const body = await parseBody(req, crearSchema);
    if (!body.ok) return body.response;
    try {
      const r = await reservarPro({
        organizationId: session.organizationId,
        serviceId: body.data.serviceId,
        professionalId: body.data.professionalId ?? null,
        startUtc: body.data.startUtc,
        contactId: body.data.contactId,
        notes: body.data.notes ?? null,
        source: "manual",
        // La recepción elige de lo que está viendo: no hay oferta previa.
        requireOffer: false,
      });
      return Response.json(bookingPayload(r), { status: 201 });
    } catch (err) {
      return bookingErrorResponse(err);
    }
  })
);

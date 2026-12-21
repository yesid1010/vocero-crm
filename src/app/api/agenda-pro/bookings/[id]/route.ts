import { z } from "zod";
import { parseBody, withAuth } from "@/lib/api";
import { bookingErrorResponse, bookingPayload } from "@/server/agenda/http";
import { enAgendaPro, type ParamsId } from "@/server/agenda-pro/http";
import { moverPro } from "@/server/agenda-pro/reservas";

// fork: 102 — F2-12. Mover (arrastrar) una cita, opcionalmente a otro profesional.
// Cancelar y marcar resultado siguen en PATCH /api/bookings/:id.
export const dynamic = "force-dynamic";

const moverSchema = z.object({
  startUtc: z.string().min(1),
  professionalId: z.string().min(1).nullish(),
});

export const PATCH = withAuth(async (session, req: Request, ctx: ParamsId) =>
  enAgendaPro(async () => {
    const { id } = await ctx.params;
    const body = await parseBody(req, moverSchema);
    if (!body.ok) return body.response;
    try {
      const r = await moverPro({
        organizationId: session.organizationId,
        bookingId: id,
        startUtc: body.data.startUtc,
        professionalId: body.data.professionalId ?? null,
      });
      return Response.json(bookingPayload(r));
    } catch (err) {
      return bookingErrorResponse(err);
    }
  })
);

import { withAuth } from "@/lib/api";
import { publish } from "@/server/events/bus";
import { enRecordatorios } from "@/server/recordatorios/http";
import { confirmarCita } from "@/server/recordatorios/settings";

// fork: 103 — F3-02. La recepción confirma una cita (p. ej. tras llamar al paciente).
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

export const POST = withAuth(async (session, _req: Request, ctx: Params) =>
  enRecordatorios(async () => {
    const { id } = await ctx.params;
    const r = await confirmarCita(session.organizationId, id, "recepcion");
    publish(session.organizationId, { type: "booking.updated", data: { bookingId: id } });
    return Response.json({ confirmedAt: r.confirmedAt.toISOString() });
  })
);

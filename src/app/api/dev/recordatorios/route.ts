import { eq } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/lib/db";
import { scoped } from "@/lib/db/tenant";
import { apiError, parseBody, withAuth } from "@/lib/api";
import { mockGuard } from "@/lib/dev-guard";
import { enRecordatorios } from "@/server/recordatorios/http";
import { esFestivoColombia } from "@/server/recordatorios/festivos";
import { barrido, recordatoriosDeCita } from "@/server/recordatorios/motor";

/**
 * fork: 103 — F3-12. Solo para el self-test E2E (con los mocks encendidos y
 * fuera de producción; si no, 404 como cualquier ruta inexistente). Deja
 * correr el barrido con un reloj elegido: el horario de la Ley 2300 depende
 * de la hora, y el arnés tiene que dar el mismo resultado a las 3 a. m.
 *
 *  GET  ?bookingId=…   → la cita (estado, confirmación) y sus recordatorios.
 *  GET  ?festivo=AAAA-MM-DD → si es festivo en Colombia (el arnés elige un
 *       día cuyo recordatorio de 24 h caiga en horario permitido).
 *  POST { now: ISO }   → un barrido (reconciliar + enviar) a esa hora.
 */
export const dynamic = "force-dynamic";

export const GET = withAuth(async (session, req: Request) => {
  const guard = mockGuard();
  if (guard) return guard;
  return enRecordatorios(async () => {
    const festivo = new URL(req.url).searchParams.get("festivo");
    if (festivo) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(festivo)) return apiError(422, "invalid", "festivo=AAAA-MM-DD");
      return Response.json({ festivo: esFestivoColombia(festivo) });
    }
    const bookingId = new URL(req.url).searchParams.get("bookingId");
    if (!bookingId) return apiError(422, "invalid", "Falta bookingId");
    const filas = await recordatoriosDeCita(session.organizationId, bookingId);
    const [cita] = await getDb()
      .select({ status: schema.booking.status, confirmedAt: schema.booking.confirmedAt, confirmedVia: schema.booking.confirmedVia })
      .from(schema.booking)
      .where(scoped(schema.booking.organizationId, session.organizationId, eq(schema.booking.id, bookingId)))
      .limit(1);
    if (!cita) return apiError(404, "not_found", "No existe esa cita");
    return Response.json({
      booking: { status: cita.status, confirmedAt: cita.confirmedAt?.toISOString() ?? null, confirmedVia: cita.confirmedVia },
      reminders: filas.map((r) => ({
        id: r.id,
        kind: r.kind,
        status: r.status,
        dueAt: r.dueAt.toISOString(),
        attempts: r.attempts,
        lastError: r.lastError,
      })),
    });
  });
});

const cuerpo = z.object({ now: z.string().datetime() });

export const POST = withAuth(async (_session, req: Request) => {
  const guard = mockGuard();
  if (guard) return guard;
  return enRecordatorios(async () => {
    const body = await parseBody(req, cuerpo);
    if (!body.ok) return body.response;
    return Response.json(await barrido(new Date(body.data.now)));
  });
});

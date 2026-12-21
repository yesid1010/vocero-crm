import { apiError } from "@/lib/api";
import { agendaProDisabledResponse, agendaProEnabled } from "@/server/agenda-pro/flag";
import { CatalogoError, catalogoErrorStatus } from "@/server/agenda-pro/catalogo";

/**
 * fork: 102 — F2-08. Borde HTTP común de la agenda multiprofesional:
 * sin la bandera la superficie no existe (404, como la agenda simple), y los
 * errores del catálogo se traducen al sobre estándar `{ error: { code, message } }`.
 */
export async function enAgendaPro(run: () => Promise<Response>): Promise<Response> {
  if (!agendaProEnabled()) return agendaProDisabledResponse();
  try {
    return await run();
  } catch (err) {
    if (err instanceof CatalogoError) {
      return apiError(catalogoErrorStatus(err.code), err.code, err.message);
    }
    throw err;
  }
}

export type ParamsId = { params: Promise<{ id: string }> };

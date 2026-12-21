import { apiError } from "@/lib/api";
import { recordatoriosDisabledResponse, recordatoriosEnabled } from "@/server/recordatorios/flag";
import { RecordatoriosError } from "@/server/recordatorios/settings";

/** fork: 103 — 404 sin la bandera; errores de dominio al sobre estándar. */
export async function enRecordatorios(run: () => Promise<Response>): Promise<Response> {
  if (!recordatoriosEnabled()) return recordatoriosDisabledResponse();
  try {
    return await run();
  } catch (err) {
    if (err instanceof RecordatoriosError) {
      return apiError(err.code === "not_found" ? 404 : 422, err.code, err.message);
    }
    throw err;
  }
}

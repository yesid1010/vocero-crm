import { recordatoriosEnabled } from "@/server/recordatorios/flag";
import { barrido } from "@/server/recordatorios/motor";

/**
 * fork: 103 — El barrido de recordatorios, dentro del proceso (como el resto
 * del trabajo de fondo de Vocero, sin colas externas). Lo que lo hace fiable
 * es la tabla: el lease de cada fila y la clave única (cita, tipo). Si el
 * proceso muere a mitad, el siguiente barrido retoma lo vencido.
 */
const INTERVALO_MS = 60_000;

type Estado = { timer: NodeJS.Timeout | null; corriendo: boolean };
const g = globalThis as unknown as { __voceroRecordatorios?: Estado };
const estado = () => (g.__voceroRecordatorios ??= { timer: null, corriendo: false });

export async function tanda(): Promise<void> {
  const e = estado();
  if (e.corriendo) return; // un barrido a la vez por proceso
  e.corriendo = true;
  try {
    const r = await barrido();
    if (r.enviados > 0) console.log(`[recordatorios] ${r.enviados} enviado(s)`);
  } catch (err) {
    console.error("[recordatorios] barrido falló:", err);
  } finally {
    e.corriendo = false;
  }
}

export function iniciarRecordatorios(): void {
  if (!recordatoriosEnabled()) return;
  const e = estado();
  if (e.timer) return;
  e.timer = setInterval(() => void tanda(), INTERVALO_MS);
  e.timer.unref?.();
  void tanda();
  console.log("[boot] recordatorios de cita activos (barrido cada minuto)");
}

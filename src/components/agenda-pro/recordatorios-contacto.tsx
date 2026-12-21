"use client";

import { useEffect, useState } from "react";
import { Switch } from "@/components/ui/switch";

/**
 * fork: 103 — F3-09 (R8). En el panel del contacto: ¿recibe recordatorios de
 * cita? La recepción lo apaga si el paciente lo pide por otro medio, o lo
 * vuelve a encender. Sin la bandera RECORDATORIOS el endpoint da 404 y esto
 * no pinta nada.
 */
export function RecordatoriosContacto({ contactId, refreshKey = 0 }: { contactId: string; refreshKey?: number }) {
  const [estado, setEstado] = useState<{ optOut: boolean; optOutAt: string | null } | null>(null);
  const [guardando, setGuardando] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const url = `/api/recordatorios/contacts/${encodeURIComponent(contactId)}/opt-out`;

  useEffect(() => {
    const ctl = new AbortController();
    fetch(url, { signal: ctl.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => setEstado(d))
      .catch(() => undefined);
    return () => ctl.abort();
  }, [url, refreshKey]);

  if (!estado) return null;

  async function cambiar(recibe: boolean) {
    setGuardando(true);
    setError(null);
    try {
      const r = await fetch(url, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ optOut: !recibe }),
      });
      if (!r.ok) throw new Error();
      setEstado(await r.json());
    } catch {
      setError("No se pudo guardar. Intenta de nuevo.");
    } finally {
      setGuardando(false);
    }
  }

  const desde = estado.optOutAt
    ? new Date(estado.optOutAt).toLocaleDateString("es-CO", { day: "numeric", month: "short", year: "numeric" })
    : null;

  return (
    <section className="border-b p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="kicker">Recordatorios de cita</p>
          <p className="mt-1 text-xs text-text-3">
            {estado.optOut ? `No los recibe (pidió la baja el ${desde}).` : "Recibe los recordatorios por WhatsApp."}
          </p>
        </div>
        <Switch
          checked={!estado.optOut}
          onCheckedChange={(v) => void cambiar(v)}
          disabled={guardando}
          label="Recibe recordatorios de cita"
        />
      </div>
      {error && <p className="mt-2 text-xs text-destructive" role="alert">{error}</p>}
    </section>
  );
}

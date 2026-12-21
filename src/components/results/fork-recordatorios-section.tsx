"use client";

import type { BloqueRecordatorios, Grupo } from "@/server/analytics/fork-recordatorios";
import { Section } from "./section";

/**
 * fork: 103 — F3-11. Confirmación e inasistencia con y sin recordatorio. Cada
 * tasa va con su base, como el resto de Resultados.
 */

const pct = (v: number | null) => (v === null ? "—" : `${Math.round(v * 100)} %`);

function Fila({ nombre, g }: { nombre: string; g: Grupo }) {
  return (
    <tr className="border-b">
      <td className="py-2 pr-3 font-semibold">{nombre}</td>
      <td className="py-2 pr-3 text-right tabular-nums">{g.citas}</td>
      <td className="py-2 pr-3 text-right tabular-nums">
        {pct(g.tasaConfirmacion)}
        <span className="ml-1 text-xs text-text-3">({g.confirmadas})</span>
      </td>
      <td className="py-2 pr-3 text-right tabular-nums">{g.canceladas}</td>
      <td className="py-2 text-right tabular-nums">
        {pct(g.tasaInasistencia)}
        <span className="ml-1 text-xs text-text-3">de {g.realizadas + g.inasistencias}</span>
      </td>
    </tr>
  );
}

export function RecordatoriosSection({
  data,
  loading,
  error,
}: {
  data: BloqueRecordatorios | null;
  loading: boolean;
  error: string | null;
}) {
  const total = data ? data.conRecordatorio.citas + data.sinRecordatorio.citas : 0;
  return (
    <Section
      id="recordatorios"
      title="Recordatorios de cita"
      hint="Citas del periodo que recibieron al menos un recordatorio frente a las que no. Orientativo: las que no lo recibieron suelen ser de última hora."
      loading={loading}
      error={error}
      hasData={!!data}
      empty={total === 0}
      emptyText="No hubo citas en este periodo."
    >
      {data && (
        <div className="space-y-3">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[520px] text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-text-3">
                  <th className="py-2 pr-3 font-medium">Citas</th>
                  <th className="py-2 pr-3 text-right font-medium">Total</th>
                  <th className="py-2 pr-3 text-right font-medium">Confirmadas</th>
                  <th className="py-2 pr-3 text-right font-medium">Canceladas</th>
                  <th className="py-2 text-right font-medium">No asistió</th>
                </tr>
              </thead>
              <tbody>
                <Fila nombre="Con recordatorio" g={data.conRecordatorio} />
                <Fila nombre="Sin recordatorio" g={data.sinRecordatorio} />
              </tbody>
            </table>
          </div>
          <p className="text-xs text-text-3">
            {data.conRecordatorio.confirmadasPorPaciente} confirmadas por el paciente desde el botón · Envíos:{" "}
            {data.envios.enviados} enviados, {data.envios.fallidos} fallidos, {data.envios.omitidos} omitidos por horario o cercanía.
          </p>
        </div>
      )}
    </Section>
  );
}

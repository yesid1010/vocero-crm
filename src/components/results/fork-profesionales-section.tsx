"use client";

import { Fragment, useState } from "react";
import type { BloqueProfesionales } from "@/server/analytics/fork-profesionales";
import { cn } from "@/lib/utils";
import { Section } from "./section";

/**
 * fork: 102 — F2-13. Resultados por profesional y servicio (solo con
 * AGENDA_PRO). La asistencia se muestra SIEMPRE con su base (realizadas +
 * inasistencias), igual que las tasas del autor: un 100 % de 1 no dice nada.
 */

const pct = (v: number | null) => (v === null ? "—" : `${Math.round(v * 100)} %`);

export function ProfesionalesSection({
  data,
  loading,
  error,
}: {
  data: BloqueProfesionales | null;
  loading: boolean;
  error: string | null;
}) {
  const [abiertos, setAbiertos] = useState<string[]>([]);
  return (
    <Section
      id="profesionales"
      title="Citas por profesional"
      hint="Realizadas, inasistencias y cancelaciones por profesional y servicio, según la fecha de la cita."
      loading={loading}
      error={error}
      hasData={!!data}
      empty={data?.profesionales.length === 0}
      emptyText="No hubo citas con profesional en este periodo."
    >
      {data && (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[560px] text-sm">
            <thead>
              <tr className="border-b text-left text-xs text-text-3">
                <th className="py-2 pr-3 font-medium">Profesional</th>
                <th className="py-2 pr-3 text-right font-medium">Realizadas</th>
                <th className="py-2 pr-3 text-right font-medium">No asistió</th>
                <th className="py-2 pr-3 text-right font-medium">Canceladas</th>
                <th className="py-2 pr-3 text-right font-medium">Pendientes</th>
                <th className="py-2 text-right font-medium">Asistencia</th>
              </tr>
            </thead>
            <tbody>
              {data.profesionales.map((p) => {
                const abierto = abiertos.includes(p.professionalId);
                return (
                  <Fragment key={p.professionalId}>
                    <tr className="border-b">
                      <td className="py-2 pr-3">
                        <button
                          type="button"
                          aria-expanded={abierto}
                          onClick={() => setAbiertos(abierto ? abiertos.filter((x) => x !== p.professionalId) : [...abiertos, p.professionalId])}
                          className="flex items-center gap-1.5 font-semibold hover:underline"
                        >
                          <span className={cn("inline-block text-[10px] transition-transform", abierto && "rotate-90")} aria-hidden>
                            ▶
                          </span>
                          {p.professionalName}
                        </button>
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">{p.realizadas}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{p.inasistencias}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{p.canceladas}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{p.pendientes}</td>
                      <td className="py-2 text-right tabular-nums">
                        {pct(p.asistencia)}
                        <span className="ml-1 text-xs text-text-3">de {p.realizadas + p.inasistencias}</span>
                      </td>
                    </tr>
                    {abierto &&
                      p.servicios.map((s) => (
                        <tr key={`${p.professionalId}-${s.serviceId ?? "sin"}`} className="border-b text-text-2">
                          <td className="py-1.5 pl-6 pr-3">{s.serviceName}</td>
                          <td className="py-1.5 pr-3 text-right tabular-nums">{s.realizadas}</td>
                          <td className="py-1.5 pr-3 text-right tabular-nums">{s.inasistencias}</td>
                          <td className="py-1.5 pr-3 text-right tabular-nums">{s.canceladas}</td>
                          <td className="py-1.5 pr-3 text-right tabular-nums">{s.pendientes}</td>
                          <td className="py-1.5" />
                        </tr>
                      ))}
                  </Fragment>
                );
              })}
            </tbody>
            <tfoot>
              <tr className="text-xs font-semibold">
                <td className="py-2 pr-3">Total</td>
                <td className="py-2 pr-3 text-right tabular-nums">{data.totales.realizadas}</td>
                <td className="py-2 pr-3 text-right tabular-nums">{data.totales.inasistencias}</td>
                <td className="py-2 pr-3 text-right tabular-nums">{data.totales.canceladas}</td>
                <td className="py-2 pr-3 text-right tabular-nums">{data.totales.pendientes}</td>
                <td className="py-2 text-right tabular-nums">{pct(data.totales.asistencia)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </Section>
  );
}

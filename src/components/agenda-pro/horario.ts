import type { DayKey, Interval, WeeklyHours } from "./api";

/**
 * fork: 102 — F2-12. Cuentas PURAS de la vista por profesional (sin DOM ni
 * reloj): se prueban solas en tests/unit/fork-agenda-pro-horario.test.ts.
 */

export const MIN_POR_FILA = 15;
export const PX_POR_FILA = 14;

export function aMin(hhmm: string): number {
  const [h, m] = hhmm.split(":").map(Number) as [number, number];
  return h * 60 + m;
}

/** Día de la semana (mon…sun) de una fecha de pared AAAA-MM-DD. */
export function diaDeSemana(iso: string): DayKey {
  const d = new Date(`${iso}T12:00:00Z`).getUTCDay();
  return (["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const)[d]!;
}

/** Franjas en minutos del día, ordenadas y fusionadas. */
export function franjas(lista: Interval[] | undefined): { ini: number; fin: number }[] {
  const out: { ini: number; fin: number }[] = [];
  for (const f of [...(lista ?? [])].map((x) => ({ ini: aMin(x.start), fin: aMin(x.end) })).sort((a, b) => a.ini - b.ini)) {
    if (f.fin <= f.ini) continue;
    const u = out[out.length - 1];
    if (u && f.ini <= u.fin) u.fin = Math.max(u.fin, f.fin);
    else out.push({ ...f });
  }
  return out;
}

/** Horario efectivo del profesional ese día: el suyo ∩ el de la clínica (R4). */
export function horarioDelProfesional(
  clinica: WeeklyHours,
  propio: WeeklyHours | null,
  dia: DayKey
): { ini: number; fin: number }[] {
  const c = franjas(clinica[dia]);
  if (!propio) return c;
  const p = franjas(propio[dia]);
  const out: { ini: number; fin: number }[] = [];
  for (const a of p) for (const b of c) {
    const ini = Math.max(a.ini, b.ini);
    const fin = Math.min(a.fin, b.fin);
    if (fin > ini) out.push({ ini, fin });
  }
  return out.sort((x, y) => x.ini - y.ini);
}

/**
 * Ventana visible del día: de la primera apertura a la última hora de cierre
 * entre la clínica y los profesionales, redondeada a la hora. Sin horario ese
 * día: 08:00–18:00 para poder ver citas sueltas o bloqueos.
 */
export function ventanaDelDia(bandas: { ini: number; fin: number }[], citas: { ini: number; fin: number }[]): { ini: number; fin: number } {
  const todas = [...bandas, ...citas];
  if (todas.length === 0) return { ini: 8 * 60, fin: 18 * 60 };
  const ini = Math.floor(Math.min(...todas.map((b) => b.ini)) / 60) * 60;
  const fin = Math.ceil(Math.max(...todas.map((b) => b.fin)) / 60) * 60;
  return { ini: Math.max(0, ini), fin: Math.min(24 * 60, Math.max(fin, ini + 60)) };
}

/** Posición vertical (px) de un tramo dentro de la ventana. */
export function posicion(ini: number, fin: number, ventanaIni: number): { top: number; height: number } {
  return {
    top: ((ini - ventanaIni) / MIN_POR_FILA) * PX_POR_FILA,
    height: Math.max(PX_POR_FILA, ((fin - ini) / MIN_POR_FILA) * PX_POR_FILA),
  };
}

export function dentroDeHorario(min: number, bandas: { ini: number; fin: number }[]): boolean {
  return bandas.some((b) => min >= b.ini && min < b.fin);
}

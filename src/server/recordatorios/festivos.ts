/**
 * fork: 103 — Festivos de Colombia (Ley 51 de 1983, «Ley Emiliani», y la
 * Pascua). PURO: sin reloj ni red, se prueba contra el calendario oficial de
 * varios años en tests/unit/fork-recordatorios-festivos.test.ts.
 *
 *  - Fijos: 1 ene, 1 may, 20 jul, 7 ago, 8 dic, 25 dic.
 *  - Emiliani (se corren al lunes siguiente si no caen lunes): 6 ene, 19 mar,
 *    29 jun, 15 ago, 12 oct, 1 nov, 11 nov.
 *  - Pascua: Jueves y Viernes Santo (no se corren); Ascensión (+43),
 *    Corpus Christi (+64) y Sagrado Corazón (+71), ya en lunes.
 */

const iso = (d: Date) => d.toISOString().slice(0, 10);
const utc = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d));
const masDias = (d: Date, n: number) => new Date(d.getTime() + n * 86_400_000);

/** Domingo de Pascua (algoritmo anónimo gregoriano, Meeus/Jones/Butcher). */
export function pascua(year: number): Date {
  const a = year % 19;
  const b = Math.floor(year / 100);
  const c = year % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const mes = Math.floor((h + l - 7 * m + 114) / 31);
  const dia = ((h + l - 7 * m + 114) % 31) + 1;
  return utc(year, mes, dia);
}

/** Lunes siguiente (o el mismo día si ya es lunes). */
function alLunes(d: Date): Date {
  const dow = d.getUTCDay(); // 0 domingo … 1 lunes
  return dow === 1 ? d : masDias(d, (8 - dow) % 7);
}

const cache = new Map<number, Set<string>>();

/** Fechas AAAA-MM-DD festivas en Colombia ese año. */
export function festivosColombia(year: number): Set<string> {
  const hit = cache.get(year);
  if (hit) return hit;
  const p = pascua(year);
  const fechas = [
    utc(year, 1, 1),
    utc(year, 5, 1),
    utc(year, 7, 20),
    utc(year, 8, 7),
    utc(year, 12, 8),
    utc(year, 12, 25),
    ...[
      [1, 6],
      [3, 19],
      [6, 29],
      [8, 15],
      [10, 12],
      [11, 1],
      [11, 11],
    ].map(([m, d]) => alLunes(utc(year, m!, d!))),
    masDias(p, -3),
    masDias(p, -2),
    masDias(p, 43),
    masDias(p, 64),
    masDias(p, 71),
  ];
  const set = new Set(fechas.map(iso));
  cache.set(year, set);
  return set;
}

export function esFestivoColombia(dia: string): boolean {
  return festivosColombia(Number(dia.slice(0, 4))).has(dia);
}

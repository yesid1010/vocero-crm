import {
  eachDateInRange,
  labelInTz,
  overlaps,
  weekdayKeyOf,
  zonedWallClockToUtc,
  type Interval,
  type SlotUtc,
} from "@/lib/time/slots";
import type { WeeklyHours } from "@/server/agenda/settings";

/**
 * fork: 102 — F2-06. Motor de disponibilidad multiprofesional. PURO: sin BD,
 * sin reloj (el `now` entra como dato), así cada regla de la spec se prueba
 * sola en tests/unit/fork-agenda-pro-disponibilidad.test.ts.
 *
 *   huecos = (horario del profesional ∩ horario de la clínica)      (R4)
 *            − citas y bloqueos del profesional
 *            − bloqueos de toda la clínica                           (R7)
 *            y, si el servicio lo pide, con una unidad libre         (R5)
 *
 * Un hueco ocupa `duración + buffer` (R2), pero al paciente se le muestra solo
 * la duración. La CITA tiene que terminar antes del cierre; la esterilización
 * puede caer después (es trabajo del equipo, no tiempo del paciente).
 *
 * Este motor NO es quien impide los choques: eso lo garantizan las EXCLUDE de
 * la migración 0037. Aquí se calcula qué OFRECER; la base decide qué ENTRA.
 */

export type Ocupado = SlotUtc;

export type ProfesionalDisp = {
  id: string;
  name: string;
  /** null ⇒ hereda el horario de la clínica (R4). */
  weeklyHours: WeeklyHours | null;
};

export type ServicioDisp = {
  durationMinutes: number;
  bufferMinutes: number;
  requiresRoom: boolean;
};

export type EntradaDisponibilidad = {
  clinica: {
    weeklyHours: WeeklyHours;
    timezone: string;
    /** Cada cuánto puede empezar una cita (D3: 15). */
    granularidadMinutos: number;
    minNoticeHours: number;
  };
  servicio: ServicioDisp;
  /** Ya filtrados: activos y que prestan el servicio. */
  profesionales: ProfesionalDisp[];
  /** Unidades activas permitidas para el servicio. Ignoradas si no requiere unidad. */
  unidades: string[];
  ocupadoPorProfesional: ReadonlyMap<string, Ocupado[]>;
  ocupadoPorUnidad: ReadonlyMap<string, Ocupado[]>;
  /** Bloqueos sin profesional ni unidad: festivos, cierre de la clínica. */
  bloqueosClinica: Ocupado[];
  /** Días de pared `YYYY-MM-DD`, ambos incluidos. */
  desde: string;
  hasta: string;
  now: Date;
};

export type HuecoPro = {
  /** Inicio y fin de la CITA (lo que ve el paciente). */
  startUtc: string;
  endUtc: string;
  /** Fin de la ocupación real (cita + buffer). */
  ocupadoHastaUtc: string;
  professionalId: string;
  professionalName: string;
  /** Unidad sugerida; null si el servicio no requiere unidad. */
  roomId: string | null;
  label: string;
};

const MIN = 60_000;
/** Tope de candidatos por intervalo: protege de un horario mal formado. */
const TOPE_POR_INTERVALO = 2_000;

/** "HH:mm" → minutos desde medianoche; null si no es válido. */
function aMinutos(hhmm: string): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 24 || min > 59 || (h === 24 && min !== 0)) return null;
  return h * 60 + min;
}

function aHHmm(minutos: number): string {
  const h = Math.floor(minutos / 60);
  const m = minutos % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/**
 * PURA: intersección de dos listas de intervalos de pared del mismo día.
 * Ignora intervalos inválidos o vacíos. Devuelve ordenado y fusionado.
 */
export function intersectarIntervalos(a: Interval[], b: Interval[]): Interval[] {
  const norm = (xs: Interval[]) =>
    xs
      .map((x) => ({ s: aMinutos(x.start), e: aMinutos(x.end) }))
      .filter((x): x is { s: number; e: number } => x.s !== null && x.e !== null && x.e > x.s)
      .sort((x, y) => x.s - y.s);
  const cortes: { s: number; e: number }[] = [];
  for (const x of norm(a)) {
    for (const y of norm(b)) {
      const s = Math.max(x.s, y.s);
      const e = Math.min(x.e, y.e);
      if (e > s) cortes.push({ s, e });
    }
  }
  // Fusiona lo que se toque o solape: un horario con franjas repetidas no
  // debe producir huecos duplicados.
  cortes.sort((x, y) => x.s - y.s);
  const fusion: { s: number; e: number }[] = [];
  for (const c of cortes) {
    const ult = fusion[fusion.length - 1];
    if (ult && c.s <= ult.e) ult.e = Math.max(ult.e, c.e);
    else fusion.push({ ...c });
  }
  return fusion.map((c) => ({ start: aHHmm(c.s), end: aHHmm(c.e) }));
}

/** PURA: horario efectivo de un profesional un día de la semana (R4). */
export function horarioEfectivo(
  clinica: WeeklyHours,
  profesional: WeeklyHours | null,
  dia: keyof WeeklyHours
): Interval[] {
  const deClinica = clinica[dia] ?? [];
  if (profesional === null) return intersectarIntervalos(deClinica, deClinica);
  return intersectarIntervalos(profesional[dia] ?? [], deClinica);
}

function libre(inicio: number, fin: number, ocupados: readonly Ocupado[]): boolean {
  const s = new Date(inicio).toISOString();
  const e = new Date(fin).toISOString();
  return !ocupados.some((o) => overlaps(s, e, o.startUtc, o.endUtc));
}

/** PURA: el motor. Ordenado por inicio y, a igual inicio, por profesional. */
export function calcularHuecos(entrada: EntradaDisponibilidad): HuecoPro[] {
  const { clinica, servicio } = entrada;
  const paso = clinica.granularidadMinutos;
  const dur = servicio.durationMinutes;
  const ocupa = dur + Math.max(0, servicio.bufferMinutes);
  if (paso <= 0 || dur <= 0) return [];
  if (servicio.requiresRoom && entrada.unidades.length === 0) return [];

  const minInicio = entrada.now.getTime() + clinica.minNoticeHours * 3_600_000;
  const tz = clinica.timezone;
  const out: HuecoPro[] = [];

  for (const fecha of eachDateInRange(entrada.desde, entrada.hasta)) {
    const dia = weekdayKeyOf(fecha, tz);
    if (!dia) continue;

    for (const pro of entrada.profesionales) {
      const intervalos = horarioEfectivo(clinica.weeklyHours, pro.weeklyHours, dia);
      const ocupadosPro = entrada.ocupadoPorProfesional.get(pro.id) ?? [];

      for (const iv of intervalos) {
        const abre = zonedWallClockToUtc(fecha, iv.start, tz);
        const cierra = zonedWallClockToUtc(fecha, iv.end, tz);
        if (!abre || !cierra || cierra <= abre) continue;

        for (
          let t = abre.getTime(), n = 0;
          t + dur * MIN <= cierra.getTime() && n < TOPE_POR_INTERVALO;
          t += paso * MIN, n++
        ) {
          if (t < minInicio) continue;
          const finOcupa = t + ocupa * MIN;
          if (!libre(t, finOcupa, ocupadosPro)) continue;
          if (!libre(t, finOcupa, entrada.bloqueosClinica)) continue;

          let roomId: string | null = null;
          if (servicio.requiresRoom) {
            roomId =
              entrada.unidades.find((u) =>
                libre(t, finOcupa, entrada.ocupadoPorUnidad.get(u) ?? [])
              ) ?? null;
            if (roomId === null) continue;
          }

          const startUtc = new Date(t).toISOString();
          out.push({
            startUtc,
            endUtc: new Date(t + dur * MIN).toISOString(),
            ocupadoHastaUtc: new Date(finOcupa).toISOString(),
            professionalId: pro.id,
            professionalName: pro.name,
            roomId,
            label: labelInTz(startUtc, tz),
          });
        }
      }
    }
  }

  return out.sort(
    (a, b) =>
      Date.parse(a.startUtc) - Date.parse(b.startUtc) ||
      a.professionalId.localeCompare(b.professionalId)
  );
}

export type CargaProfesional = {
  /** Citas activas del profesional por día de pared `YYYY-MM-DD`. */
  citasPorDia: ReadonlyMap<string, number>;
  /** Fin de su última cita (ISO) o null si nunca ha tenido. */
  ultimaCitaUtc: string | null;
};

/**
 * PURA: regla de reparto R6 cuando el paciente no elige profesional.
 * Menos citas ese día → más tiempo sin cita (nunca = primero) → id (determinista).
 */
export function elegirProfesional(
  candidatos: HuecoPro[],
  carga: ReadonlyMap<string, CargaProfesional>,
  diaDePared: string
): HuecoPro | null {
  if (candidatos.length === 0) return null;
  const citas = (id: string) => carga.get(id)?.citasPorDia.get(diaDePared) ?? 0;
  const ultima = (id: string) => {
    const u = carga.get(id)?.ultimaCitaUtc;
    return u ? Date.parse(u) : Number.NEGATIVE_INFINITY;
  };
  return [...candidatos].sort(
    (a, b) =>
      citas(a.professionalId) - citas(b.professionalId) ||
      ultima(a.professionalId) - ultima(b.professionalId) ||
      a.professionalId.localeCompare(b.professionalId)
  )[0]!;
}

/**
 * PURA: un hueco por hora de inicio, con el profesional que asigna R6. Es lo
 * que se le ofrece a un paciente que no pidió a nadie en particular (D2).
 */
export function huecosSinPreferencia(
  huecos: HuecoPro[],
  carga: ReadonlyMap<string, CargaProfesional>,
  diaDe: (startUtc: string) => string
): HuecoPro[] {
  const porInicio = new Map<string, HuecoPro[]>();
  for (const h of huecos) {
    const lista = porInicio.get(h.startUtc) ?? [];
    lista.push(h);
    porInicio.set(h.startUtc, lista);
  }
  const out: HuecoPro[] = [];
  for (const [inicio, lista] of porInicio) {
    const elegido = elegirProfesional(lista, carga, diaDe(inicio));
    if (elegido) out.push(elegido);
  }
  return out.sort((a, b) => Date.parse(a.startUtc) - Date.parse(b.startUtc));
}

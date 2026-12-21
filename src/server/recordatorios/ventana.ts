import { addDaysISO, dayIsoInTz, weekdayKeyOf, zonedWallClockToUtc } from "@/lib/time/slots";
import { esFestivoColombia } from "@/server/recordatorios/festivos";

/**
 * fork: 103 — Ventana legal de envío (Ley 2300 de 2023, D2 de la spec):
 * lunes a viernes 7:00–19:00, sábados 8:00–15:00, nunca domingos ni festivos
 * de Colombia, en la zona del negocio. PURO.
 *
 * `horaDeEnvio` toma la hora ideal (inicio − 24 h o − 2 h) y devuelve:
 *  - la misma, si cae dentro de la ventana;
 *  - si no, el ÚLTIMO momento permitido ANTES de ella (nunca después: un
 *    recordatorio que llega tarde no sirve);
 *  - null si ese momento ya pasó o queda a menos de 30 min de la cita (R2).
 */

export const MARGEN_ANTES_DE_CITA_MS = 30 * 60_000;
/** Último minuto que se usa: «hasta las 7:00 p. m.» ⇒ 18:59. */
const UN_MINUTO = 60_000;

type Franja = { desde: string; hasta: string };

export function franjaDelDia(dia: string, tz: string): Franja | null {
  if (esFestivoColombia(dia)) return null;
  const d = weekdayKeyOf(dia, tz);
  if (d === "sun") return null;
  if (d === "sat") return { desde: "08:00", hasta: "15:00" };
  return { desde: "07:00", hasta: "19:00" };
}

/** ¿Este instante está dentro del horario permitido? */
export function dentroDeVentana(instante: Date, tz: string): boolean {
  const dia = dayIsoInTz(instante, tz);
  const f = franjaDelDia(dia, tz);
  if (!f) return false;
  const ini = zonedWallClockToUtc(dia, f.desde, tz)!;
  const fin = zonedWallClockToUtc(dia, f.hasta, tz)!;
  return instante >= ini && instante < fin;
}

/** Último instante permitido que no es posterior a `instante`. */
export function ultimoPermitidoAntes(instante: Date, tz: string): Date | null {
  let dia = dayIsoInTz(instante, tz);
  for (let i = 0; i < 15; i++) {
    const f = franjaDelDia(dia, tz);
    if (f) {
      const ini = zonedWallClockToUtc(dia, f.desde, tz)!;
      const fin = new Date(zonedWallClockToUtc(dia, f.hasta, tz)!.getTime() - UN_MINUTO);
      if (instante >= ini) return instante <= fin ? instante : fin;
    }
    dia = addDaysISO(dia, -1);
  }
  return null;
}

export function horaDeEnvio(input: { ideal: Date; inicioCita: Date; now: Date; tz: string }): Date | null {
  const t = ultimoPermitidoAntes(input.ideal, input.tz);
  if (!t) return null;
  if (t.getTime() < input.now.getTime() - UN_MINUTO) return null;
  if (input.inicioCita.getTime() - t.getTime() < MARGEN_ANTES_DE_CITA_MS) return null;
  return t;
}

export const TIPOS = { "24h": 24 * 3_600_000, "2h": 2 * 3_600_000 } as const;
export type TipoRecordatorio = keyof typeof TIPOS;

/**
 * PURA: qué recordatorios le tocan a una cita y cuándo (R1, R2, R3).
 * Un tipo cuya hora ideal ya pasó no se envía (R3): la cita se agendó tarde.
 */
export function planDeRecordatorios(input: {
  inicioCita: Date;
  now: Date;
  tz: string;
  tipos: TipoRecordatorio[];
}): { kind: TipoRecordatorio; dueAt: Date | null }[] {
  const plan = input.tipos.map((kind) => {
    const ideal = new Date(input.inicioCita.getTime() - TIPOS[kind]);
    if (ideal.getTime() < input.now.getTime() - UN_MINUTO) return { kind, dueAt: null as Date | null };
    return { kind, dueAt: horaDeEnvio({ ideal, inicioCita: input.inicioCita, now: input.now, tz: input.tz }) };
  });
  // Una cita del lunes 8:00: el de 2 h (6:00) cae fuera de horario y se
  // adelanta al sábado, junto al de 24 h. Dos mensajes casi seguidos no
  // recuerdan nada nuevo: si quedan a menos de 3 h, el de 2 h se omite.
  const d24 = plan.find((p) => p.kind === "24h")?.dueAt;
  const p2 = plan.find((p) => p.kind === "2h");
  if (d24 && p2?.dueAt && p2.dueAt.getTime() - d24.getTime() < SEPARACION_MINIMA_MS) p2.dueAt = null;
  return plan;
}

export const SEPARACION_MINIMA_MS = 3 * 3_600_000;

/**
 * fork: 102 — Cliente fino de `/api/agenda-pro/*` para las pantallas de la
 * agenda multiprofesional. Devuelve `{ ok, data }` o `{ ok:false, message }`
 * con el mensaje del CRM, para mostrarlo tal cual.
 */

export type Interval = { start: string; end: string };
export type DayKey = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
export type WeeklyHours = Partial<Record<DayKey, Interval[]>>;

export type Profesional = {
  id: string;
  name: string;
  specialty: string | null;
  color: string | null;
  active: boolean;
  weeklyHours: WeeklyHours | null;
  userId: string | null;
  serviceIds: string[];
};

export type Unidad = { id: string; name: string; active: boolean };

export type Servicio = {
  id: string;
  name: string;
  durationMinutes: number;
  bufferMinutes: number;
  requiresRoom: boolean;
  priceCents: number | null;
  isDefault: boolean;
  active: boolean;
  roomIds: string[];
};

export type Resultado<T> = { ok: true; data: T } | { ok: false; status: number; message: string; slots?: unknown[] };

export async function pedir<T>(url: string, init?: { method?: string; body?: unknown }): Promise<Resultado<T>> {
  try {
    const res = await fetch(url, {
      method: init?.method ?? "GET",
      headers: init?.body !== undefined ? { "content-type": "application/json" } : undefined,
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
    if (res.status === 204) return { ok: true, data: undefined as T };
    const json = (await res.json().catch(() => ({}))) as {
      error?: { message?: string };
      slots?: unknown[];
    } & T;
    if (!res.ok) {
      return { ok: false, status: res.status, message: json.error?.message ?? `Error ${res.status}`, slots: json.slots };
    }
    return { ok: true, data: json };
  } catch {
    return { ok: false, status: 0, message: "Sin conexión con el servidor" };
  }
}

export const DIAS: { key: DayKey; label: string; corto: string }[] = [
  { key: "mon", label: "Lunes", corto: "Lun" },
  { key: "tue", label: "Martes", corto: "Mar" },
  { key: "wed", label: "Miércoles", corto: "Mié" },
  { key: "thu", label: "Jueves", corto: "Jue" },
  { key: "fri", label: "Viernes", corto: "Vie" },
  { key: "sat", label: "Sábado", corto: "Sáb" },
  { key: "sun", label: "Domingo", corto: "Dom" },
];

/** Colores por defecto para profesionales sin color (contraste AA sobre blanco). */
export const PALETA = ["#2563EB", "#059669", "#D97706", "#DC2626", "#7C3AED", "#0891B2", "#DB2777", "#4D7C0F"];

export function colorDe(p: { color: string | null }, i: number): string {
  return p.color ?? PALETA[i % PALETA.length]!;
}

/** $350.000 a partir de centavos; vacío si no hay precio. */
export function precioTexto(cents: number | null): string {
  if (cents === null) return "";
  const v = cents / 100;
  return `$${new Intl.NumberFormat("es-CO", { maximumFractionDigits: Number.isInteger(v) ? 0 : 2 }).format(v)}`;
}

/** "350000" o "350.000" → centavos; vacío → null; inválido → NaN. */
export function centavosDe(texto: string): number | null {
  const limpio = texto.replace(/[$\s.]/g, "").replace(",", ".");
  if (limpio === "") return null;
  const n = Number(limpio);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : Number.NaN;
}

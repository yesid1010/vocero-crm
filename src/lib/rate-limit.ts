/**
 * Limitación de tasa in-process por clave (IP) con ventana deslizante
 * (FR-062). Suficiente para el monolito de una instancia; sin Redis
 * (Constitución II).
 */

type Bucket = {
  /** timestamps (ms) de los intentos */
  hits: number[];
  /** la ventana con la que se llenó: el barrido la necesita */
  windowMs: number;
};

const globalForRl = globalThis as unknown as {
  __voceroRateLimit?: Map<string, Bucket>;
};

function store(): Map<string, Bucket> {
  if (!globalForRl.__voceroRateLimit) {
    globalForRl.__voceroRateLimit = new Map();
  }
  return globalForRl.__voceroRateLimit;
}

/**
 * Las llaves son por IP en superficies públicas (login, `/api/bot/*`): quien
 * rote IPs —o falsee `x-forwarded-for` si la app queda sin proxy— estrena una
 * llave por request. Sin barrido, el mapa crecería para siempre; con él, la
 * memoria queda acotada por el tráfico de la última ventana.
 */
const SWEEP_AT = 10_000;
let lastSweep = 0;

function sweep(buckets: Map<string, Bucket>, now: number): void {
  if (buckets.size < SWEEP_AT || now - lastSweep < 1000) return;
  lastSweep = now;
  for (const [key, b] of buckets) {
    const last = b.hits[b.hits.length - 1] ?? 0;
    if (last <= now - b.windowMs) buckets.delete(key);
  }
}

export type RateLimitResult = { allowed: boolean; remaining: number };

export function checkRateLimit(
  key: string,
  opts: { windowMs: number; max: number },
  now: number = Date.now()
): RateLimitResult {
  const buckets = store();
  sweep(buckets, now);
  const cutoff = now - opts.windowMs;
  const hits = (buckets.get(key)?.hits ?? []).filter((t) => t > cutoff);

  if (hits.length >= opts.max) {
    buckets.set(key, { hits, windowMs: opts.windowMs });
    return { allowed: false, remaining: 0 };
  }
  hits.push(now);
  buckets.set(key, { hits, windowMs: opts.windowMs });
  return { allowed: true, remaining: opts.max - hits.length };
}

/**
 * fork: F1-05 — cuántos proxies de confianza hay delante de la app.
 *
 * Cada proxy de confianza AÑADE al final de `x-forwarded-for` la IP de quien
 * se le conectó; lo que venga antes lo escribió el cliente y puede ser falso.
 * Con 1 (Caddy o Traefik/Coolify delante, el despliegue normal) la IP real es
 * la última; con 2 (por ejemplo Cloudflare → Traefik → app), la penúltima.
 * Se configura con TRUSTED_PROXY_HOPS (1 a 5, por defecto 1).
 */
export function trustedProxyHops(
  raw: string | undefined = process.env.TRUSTED_PROXY_HOPS
): number {
  const n = Number.parseInt(raw ?? "", 10);
  return Number.isInteger(n) && n >= 1 && n <= 5 ? n : 1;
}

/**
 * La IP del cliente para LIMITAR, jamás para autorizar.
 *
 * fork: F1-05 — antes se tomaba el PRIMER salto de `x-forwarded-for`, que es
 * justo el que escribe el cliente: falseándolo en cada petición se evadía el
 * límite de intentos de login y de `/api/bot/*`. Ahora se toma el salto que
 * añadió el proxy de confianza más externo (ver `trustedProxyHops`), luego
 * `x-real-ip`, y "local" sin proxy.
 */
export function clientIp(
  headers: Headers | null | undefined,
  hops: number = trustedProxyHops()
): string {
  const saltos = (headers?.get("x-forwarded-for") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (saltos.length > 0) {
    return saltos[Math.max(0, saltos.length - hops)]!;
  }
  return headers?.get("x-real-ip")?.trim() || "local";
}

/** Solo para tests. */
export function resetRateLimit(): void {
  store().clear();
  lastSweep = 0;
}

/** Solo para tests: cuántas llaves vivas guarda el limitador. */
export function rateLimitKeys(): number {
  return store().size;
}

/** 10 intentos / 10 minutos por IP en login y registro (FR-062). */
export const AUTH_RATE_LIMIT = { windowMs: 10 * 60 * 1000, max: 10 };

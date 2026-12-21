// fork: F1-12 — la `baseUrl` del proveedor de IA no puede apuntar a la red
// interna en producción.
//
// El servidor llama a esa URL con la llave guardada y con el contexto de las
// conversaciones. Si apunta a `localhost`, a una IP privada o a un nombre de
// la red de Docker (`postgres`, `app`, …), el servidor se convierte en un
// puente hacia servicios que no deberían ser alcanzables (SSRF). Desde la
// spec 100 solo owner/admin pueden cambiarla; esto cierra el resto.
//
// Escape: ALLOW_PRIVATE_AI_BASE_URL=true para quien corre su propio modelo en
// la misma red (por ejemplo Ollama en el mismo docker compose).
//
// Límite conocido: se revisa el nombre tal como se escribe. Un dominio público
// que resuelve a una IP privada (DNS) no se detecta aquí.
import { isIP } from "node:net";

const NOMBRES_INTERNOS = ["localhost", "localhost.localdomain", "ip6-localhost", "ip6-loopback"];
const SUFIJOS_INTERNOS = [".localhost", ".local", ".internal", ".lan", ".home.arpa"];

function ipv4Privada(ip: string): boolean {
  const p = ip.split(".").map(Number);
  if (p.length !== 4 || p.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return false;
  const [a, b] = p as [number, number, number, number];
  return (
    a === 0 || // "esta red"
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) || // CGNAT
    (a === 169 && b === 254) || // link-local y metadatos de la nube
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 198 && (b === 18 || b === 19)) || // pruebas de red
    a >= 224 // multicast y reservadas
  );
}

function ipv6Privada(ip: string): boolean {
  const v = ip.toLowerCase();
  if (v === "::" || v === "::1") return true;
  const mapeada = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(v);
  if (mapeada) return ipv4Privada(mapeada[1]!);
  return /^f[cd]/.test(v) || /^fe[89ab]/.test(v); // ULA y link-local
}

/** ¿El host (nombre o IP, sin puerto) apunta a la red interna? */
export function esHostInterno(hostname: string): boolean {
  const h = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!h) return true;
  const tipo = isIP(h);
  if (tipo === 4) return ipv4Privada(h);
  if (tipo === 6) return ipv6Privada(h);
  if (NOMBRES_INTERNOS.includes(h)) return true;
  if (SUFIJOS_INTERNOS.some((s) => h.endsWith(s))) return true;
  // Un nombre sin punto es de la red local o de Docker (`postgres`, `ollama`).
  return !h.includes(".");
}

export type BaseUrlVeredicto = { ok: true } | { ok: false; motivo: string };

/**
 * Decide si una `baseUrl` es aceptable. En desarrollo todo vale (modelos
 * locales); en producción exige HTTPS y un host público, salvo el escape.
 */
export function revisarBaseUrl(
  url: string,
  env: { NODE_ENV?: string; ALLOW_PRIVATE_AI_BASE_URL?: string } = process.env
): BaseUrlVeredicto {
  if (env.NODE_ENV !== "production") return { ok: true };
  if (env.ALLOW_PRIVATE_AI_BASE_URL === "true") return { ok: true };
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return { ok: false, motivo: "La base URL no es válida" };
  }
  if (u.protocol !== "https:") {
    return { ok: false, motivo: "En producción la base URL debe usar https://" };
  }
  if (esHostInterno(u.hostname)) {
    return {
      ok: false,
      motivo:
        "La base URL apunta a la red interna; usa la dirección pública del proveedor (o ALLOW_PRIVATE_AI_BASE_URL=true si el modelo corre en tu propio servidor)",
    };
  }
  return { ok: true };
}

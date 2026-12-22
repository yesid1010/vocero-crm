/**
 * fork: seguridad — CSP completa (A05 de docs/seguridad.md).
 *
 * Scripts: solo los que llevan el nonce de la petición ('strict-dynamic' deja
 * pasar lo que esos scripts cargan, p. ej. el SDK de Facebook del alta de
 * Meta, que inyecta next/script). Un script inyectado por un XSS no trae el
 * nonce y no corre. connect.facebook.net va además como respaldo para
 * navegadores sin 'strict-dynamic'.
 *
 * Estilos: 'unsafe-inline' a propósito. React escribe `style={…}` como
 * atributo, y con un nonce en style-src el navegador ignoraría 'unsafe-inline'
 * y bloquearía esos atributos. Inyectar estilos no ejecuta código.
 *
 * Imágenes y medios: el CRM sirve todo desde /api/media (mismo origen); las
 * vistas previas son blob:/data:. Facebook, solo para el alta de Meta.
 */
export function construirCsp({ nonce, dev }: { nonce: string; dev: boolean }): string {
  const directivas: Array<[string, string[]]> = [
    ["default-src", ["'self'"]],
    [
      "script-src",
      ["'self'", `'nonce-${nonce}'`, "'strict-dynamic'", "https://connect.facebook.net", ...(dev ? ["'unsafe-eval'"] : [])],
    ],
    ["style-src", ["'self'", "'unsafe-inline'"]],
    ["img-src", ["'self'", "data:", "blob:", "https://*.facebook.com", "https://*.fbcdn.net"]],
    ["media-src", ["'self'", "data:", "blob:"]],
    ["font-src", ["'self'", "data:"]],
    ["connect-src", ["'self'", "https://*.facebook.com", "https://*.facebook.net", ...(dev ? ["ws:", "wss:"] : [])]],
    ["frame-src", ["https://*.facebook.com", "https://*.facebook.net"]],
    ["worker-src", ["'self'", "blob:"]],
    ["object-src", ["'none'"]],
    ["base-uri", ["'self'"]],
    ["form-action", ["'self'"]],
    ["frame-ancestors", ["'self'"]],
  ];
  const texto = directivas.map(([d, v]) => `${d} ${v.join(" ")}`).join("; ");
  // En local (http://localhost) subir a https rompería la app.
  return dev ? texto : `${texto}; upgrade-insecure-requests`;
}

/** Un nonce nuevo por petición: 16 bytes aleatorios en base64. */
export function nuevoNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin);
}

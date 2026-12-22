// fork: F1-09 — cabeceras de seguridad para todas las respuestas
// (las aplica `next.config.ts`).
//
// La CSP completa (con nonce) la pone `src/proxy.ts` en las páginas. Aquí va
// solo `frame-ancestors` para todo lo demás (/api, estáticos): que otra web no
// incruste el CRM (clickjacking). El micrófono queda para la propia app (notas
// de voz en la Bandeja).
export const SECURITY_HEADERS: ReadonlyArray<{ key: string; value: string }> = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  { key: "Permissions-Policy", value: "camera=(), geolocation=(), microphone=(self)" },
];

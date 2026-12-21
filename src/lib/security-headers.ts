// fork: F1-09 — cabeceras de seguridad para todas las respuestas
// (las aplica `next.config.ts`).
//
// Sin CSP completa todavía (Next usa scripts en línea y el alta de Meta carga
// el SDK de Facebook): solo `frame-ancestors`, que impide que otra web incruste
// el CRM (clickjacking). El micrófono queda para la propia app (notas de voz en
// la Bandeja).
export const SECURITY_HEADERS: ReadonlyArray<{ key: string; value: string }> = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Content-Security-Policy", value: "frame-ancestors 'self'" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" },
  { key: "Permissions-Policy", value: "camera=(), geolocation=(), microphone=(self)" },
];

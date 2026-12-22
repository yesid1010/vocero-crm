import { NextResponse, type NextRequest } from "next/server";
import { construirCsp, nuevoNonce } from "@/lib/csp";

/**
 * fork: seguridad — Pone la CSP completa con un nonce por petición en las
 * páginas (Next lee la CSP de la petición y le pone el nonce a sus propios
 * scripts). Las rutas /api y los estáticos no la necesitan: siguen con las
 * cabeceras fijas de next.config.ts (`frame-ancestors`, nosniff…).
 */
export function proxy(request: NextRequest) {
  const nonce = nuevoNonce();
  const csp = construirCsp({ nonce, dev: process.env.NODE_ENV === "development" });
  const cabeceras = new Headers(request.headers);
  cabeceras.set("x-nonce", nonce);
  cabeceras.set("Content-Security-Policy", csp);
  const respuesta = NextResponse.next({ request: { headers: cabeceras } });
  respuesta.headers.set("Content-Security-Policy", csp);
  return respuesta;
}

export const config = {
  matcher: [
    {
      source: "/((?!api|_next/static|_next/image|favicon.ico|icon|apple-icon|manifest|robots.txt).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};

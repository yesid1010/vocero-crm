import { describe, expect, it } from "vitest";
import { construirCsp, nuevoNonce } from "@/lib/csp";

const directiva = (csp: string, d: string) =>
  csp
    .split(";")
    .map((x) => x.trim())
    .find((x) => x.startsWith(`${d} `));

describe("CSP completa", () => {
  it("scripts solo con el nonce de la petición (sin unsafe-inline ni unsafe-eval en producción)", () => {
    const csp = construirCsp({ nonce: "abc123==", dev: false });
    const s = directiva(csp, "script-src")!;
    expect(s).toContain("'nonce-abc123=='");
    expect(s).toContain("'strict-dynamic'");
    expect(s).not.toContain("'unsafe-inline'");
    expect(s).not.toContain("'unsafe-eval'");
    expect(csp).toContain("upgrade-insecure-requests");
  });
  it("cierra lo peligroso: object, base, form y quién nos incrusta", () => {
    const csp = construirCsp({ nonce: "x", dev: false });
    expect(directiva(csp, "object-src")).toBe("object-src 'none'");
    expect(directiva(csp, "base-uri")).toBe("base-uri 'self'");
    expect(directiva(csp, "form-action")).toBe("form-action 'self'");
    expect(directiva(csp, "frame-ancestors")).toBe("frame-ancestors 'self'");
    expect(directiva(csp, "default-src")).toBe("default-src 'self'");
  });
  it("permite el SDK de Facebook del alta de Meta y los medios locales", () => {
    const csp = construirCsp({ nonce: "x", dev: false });
    expect(directiva(csp, "script-src")).toContain("https://connect.facebook.net");
    expect(directiva(csp, "frame-src")).toContain("https://*.facebook.com");
    expect(directiva(csp, "media-src")).toContain("blob:");
    expect(directiva(csp, "img-src")).toContain("data:");
  });
  it("en desarrollo agrega lo que pide React (eval, websocket) y no sube a https", () => {
    const csp = construirCsp({ nonce: "x", dev: true });
    expect(directiva(csp, "script-src")).toContain("'unsafe-eval'");
    expect(directiva(csp, "connect-src")).toContain("ws:");
    expect(csp).not.toContain("upgrade-insecure-requests");
  });
  it("el nonce es nuevo en cada petición y tiene el formato que Next acepta", () => {
    const a = nuevoNonce();
    const b = nuevoNonce();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^[A-Za-z0-9+/]+={0,2}$/);
    expect(Buffer.from(a, "base64")).toHaveLength(16);
  });
});

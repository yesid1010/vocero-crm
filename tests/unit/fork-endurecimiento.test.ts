// fork: F1-08 y F1-09 — avisos de doctor y cabeceras de seguridad.
import { describe, expect, it } from "vitest";
import { checkSecurityHardening } from "@/server/doctor/fork-checks";
import { SECURITY_HEADERS } from "@/lib/security-headers";

describe("F1-08 · avisos de seguridad en pnpm doctor", () => {
  const estado = (env: Record<string, string>) =>
    Object.fromEntries(checkSecurityHardening(env).map((r) => [r.label, r.status]));

  it("en producción sin firma ni código: dos avisos con su arreglo", () => {
    const r = checkSecurityHardening({ NODE_ENV: "production" });
    expect(r.map((x) => x.status)).toEqual(["warn", "warn"]);
    expect(r.every((x) => Boolean(x.fix))).toBe(true);
  });

  it("en producción con ambos: todo ok", () => {
    expect(estado({ NODE_ENV: "production", META_APP_SECRET: "s", SETUP_TOKEN: "t" })).toEqual({
      META_APP_SECRET: "ok",
      SETUP_TOKEN: "ok",
    });
  });

  it("en desarrollo no molesta (skip)", () => {
    expect(estado({ NODE_ENV: "development" })).toEqual({ META_APP_SECRET: "skip", SETUP_TOKEN: "skip" });
  });

  it("un valor en blanco cuenta como ausente", () => {
    expect(estado({ NODE_ENV: "production", META_APP_SECRET: "  ", SETUP_TOKEN: "t" }).META_APP_SECRET).toBe("warn");
  });
});

describe("F1-09 · cabeceras de seguridad", () => {
  const h = Object.fromEntries(SECURITY_HEADERS.map((x) => [x.key, x.value]));

  it.each([
    ["X-Content-Type-Options", "nosniff"],
    ["X-Frame-Options", "SAMEORIGIN"],
    ["Referrer-Policy", "strict-origin-when-cross-origin"],
  ])("%s = %s", (k, v) => {
    expect(h[k]).toBe(v);
  });

  it("impide que otra web incruste el CRM", () => {
    expect(h["Content-Security-Policy"]).toContain("frame-ancestors 'self'");
  });

  it("HSTS de al menos un año", () => {
    const max = Number(/max-age=(\d+)/.exec(h["Strict-Transport-Security"] ?? "")?.[1]);
    expect(max).toBeGreaterThanOrEqual(31_536_000);
  });

  it("el micrófono queda solo para la app (notas de voz) y la cámara apagada", () => {
    expect(h["Permissions-Policy"]).toContain("microphone=(self)");
    expect(h["Permissions-Policy"]).toContain("camera=()");
  });
});

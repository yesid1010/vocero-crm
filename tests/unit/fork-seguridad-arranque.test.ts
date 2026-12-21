// fork: F1-06 y F1-07 — código de instalación y secretos de ejemplo.
import { describe, expect, it, vi } from "vitest";
import {
  checkFirstSignupToken,
  configuredSetupToken,
  setupTokenMatches,
  SETUP_TOKEN_HEADER,
} from "@/server/auth/setup-token";
import { PLACEHOLDER_MARK, safeParseEnv } from "@/lib/env";

const conCodigo = (codigo?: string) =>
  new Headers(codigo === undefined ? {} : { [SETUP_TOKEN_HEADER]: codigo });

describe("F1-06 · código de instalación del primer registro", () => {
  const sinOrganizacion = vi.fn(async () => false);
  const conOrganizacion = vi.fn(async () => true);

  it("sin SETUP_TOKEN no pide nada (comportamiento de siempre)", async () => {
    const r = await checkFirstSignupToken(conCodigo(), { expected: null, orgExists: sinOrganizacion });
    expect(r).toEqual({ ok: true });
  });

  it("con SETUP_TOKEN y sin organización, exige el código", async () => {
    const r = await checkFirstSignupToken(conCodigo(), { expected: "abc123", orgExists: sinOrganizacion });
    expect(r).toEqual({ ok: false, reason: "missing" });
  });

  it("rechaza un código equivocado", async () => {
    const r = await checkFirstSignupToken(conCodigo("otro"), {
      expected: "abc123",
      orgExists: sinOrganizacion,
    });
    expect(r).toEqual({ ok: false, reason: "invalid" });
  });

  it("acepta el código correcto, también con espacios alrededor", async () => {
    const r = await checkFirstSignupToken(conCodigo("  abc123 "), {
      expected: "abc123",
      orgExists: sinOrganizacion,
    });
    expect(r).toEqual({ ok: true });
  });

  it("con la organización ya creada no aplica (lo cierra el gate de siempre)", async () => {
    const r = await checkFirstSignupToken(conCodigo(), { expected: "abc123", orgExists: conOrganizacion });
    expect(r).toEqual({ ok: true });
  });

  it("configuredSetupToken ignora valores vacíos", () => {
    expect(configuredSetupToken(undefined)).toBeNull();
    expect(configuredSetupToken("   ")).toBeNull();
    expect(configuredSetupToken(" xyz ")).toBe("xyz");
  });

  it("setupTokenMatches compara longitud y contenido", () => {
    expect(setupTokenMatches("abc123", "abc123")).toBe(true);
    expect(setupTokenMatches("abc12", "abc123")).toBe(false);
    expect(setupTokenMatches("abc124", "abc123")).toBe(false);
    expect(setupTokenMatches(null, "abc123")).toBe(false);
  });
});

describe("F1-07 · no arrancar con secretos de ejemplo", () => {
  const base = {
    APP_BASE_URL: "https://crm.ejemplo.com",
    DATABASE_URL: "postgresql://u:p@localhost:5432/vocero",
    BETTER_AUTH_SECRET: "un-secreto-real-de-mas-de-16",
    ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
    META_WEBHOOK_VERIFY_TOKEN: "verify-token-real",
  };

  it("un entorno real pasa", () => {
    expect(safeParseEnv(base).success).toBe(true);
  });

  it.each(["BETTER_AUTH_SECRET", "META_WEBHOOK_VERIFY_TOKEN", "DATABASE_URL"])(
    "rechaza %s con el valor de ejemplo",
    (clave) => {
      const valor =
        clave === "DATABASE_URL"
          ? `postgresql://postgres:${PLACEHOLDER_MARK}password_de_postgres@postgres:5432/vocero`
          : `${PLACEHOLDER_MARK}valor_de_ejemplo_largo`;
      const r = safeParseEnv({ ...base, [clave]: valor });
      expect(r.success).toBe(false);
      if (!r.success) {
        const issue = r.error.issues.find((i) => i.path[0] === clave);
        expect(issue?.message).toContain("pnpm init-env");
      }
    }
  );

  it("el .env.example copiado tal cual no arranca", () => {
    const r = safeParseEnv({
      APP_BASE_URL: "REEMPLAZA_https://crm.tudominio.com",
      DATABASE_URL: "postgresql://postgres:REEMPLAZA_password_de_postgres@postgres:5432/vocero",
      BETTER_AUTH_SECRET: "REEMPLAZA_secreto_de_sesiones",
      ENCRYPTION_KEY: "REEMPLAZA_clave_de_cifrado_base64",
      META_WEBHOOK_VERIFY_TOKEN: "REEMPLAZA_token_de_verificacion",
    });
    expect(r.success).toBe(false);
  });

  it("variables que no son del esquema no se revisan", () => {
    expect(safeParseEnv({ ...base, OTRA_COSA: `${PLACEHOLDER_MARK}x` }).success).toBe(true);
  });
});

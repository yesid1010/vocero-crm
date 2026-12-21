// fork: F1-12 — la base URL de IA no puede apuntar a la red interna en producción.
import { afterEach, describe, expect, it, vi } from "vitest";
import { esHostInterno, revisarBaseUrl } from "@/server/ai/base-url-guard";
import { aiSettingsPutSchema } from "@/server/ai/settings";

const PROD = { NODE_ENV: "production" };

describe("esHostInterno", () => {
  it.each([
    "localhost",
    "LOCALHOST",
    "app.localhost",
    "127.0.0.1",
    "127.8.9.10",
    "0.0.0.0",
    "10.0.0.5",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.20",
    "169.254.169.254", // metadatos de la nube
    "100.64.0.1",
    "::1",
    "[::1]",
    "fd00::1",
    "fe80::1",
    "::ffff:127.0.0.1",
    "postgres", // nombre de servicio de Docker
    "ollama",
    "servidor.local",
    "api.internal",
  ])("%s es interno", (host) => {
    expect(esHostInterno(host)).toBe(true);
  });

  it.each(["openrouter.ai", "api.openai.com", "8.8.8.8", "172.32.0.1", "192.169.0.1", "2606:4700::1111"])(
    "%s es público",
    (host) => {
      expect(esHostInterno(host)).toBe(false);
    }
  );
});

describe("revisarBaseUrl", () => {
  it("en desarrollo acepta modelos locales", () => {
    expect(revisarBaseUrl("http://localhost:11434/v1", { NODE_ENV: "development" })).toEqual({ ok: true });
  });

  it("en producción acepta un proveedor público por HTTPS", () => {
    expect(revisarBaseUrl("https://openrouter.ai/api/v1", PROD)).toEqual({ ok: true });
  });

  it("en producción rechaza http://", () => {
    const r = revisarBaseUrl("http://openrouter.ai/api/v1", PROD);
    expect(r.ok).toBe(false);
  });

  it.each([
    "https://localhost/v1",
    "https://127.0.0.1:8080/v1",
    "https://169.254.169.254/latest/meta-data",
    "https://postgres:5432",
    "https://[::1]/v1",
  ])("en producción rechaza %s", (url) => {
    const r = revisarBaseUrl(url, PROD);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.motivo).toMatch(/red interna|https/);
  });

  it("ALLOW_PRIVATE_AI_BASE_URL=true permite un modelo en la misma red", () => {
    expect(
      revisarBaseUrl("http://ollama:11434/v1", { ...PROD, ALLOW_PRIVATE_AI_BASE_URL: "true" })
    ).toEqual({ ok: true });
  });
});

describe("el formulario de IA aplica el guardia", () => {
  afterEach(() => vi.unstubAllEnvs());

  const cuerpo = (baseUrl: string) => ({
    provider: "openai_compatible" as const,
    baseUrl,
    model: "llama3",
    token: "llave-de-prueba-123",
  });

  it("en producción rechaza una base URL interna con su motivo", () => {
    vi.stubEnv("NODE_ENV", "production");
    const r = aiSettingsPutSchema.safeParse(cuerpo("https://10.0.0.8/v1"));
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues.map((i) => i.message).join(" ")).toContain("red interna");
  });

  it("en producción acepta un proveedor público", () => {
    vi.stubEnv("NODE_ENV", "production");
    expect(aiSettingsPutSchema.safeParse(cuerpo("https://api.groq.com/openai/v1")).success).toBe(true);
  });

  it("en desarrollo acepta localhost", () => {
    vi.stubEnv("NODE_ENV", "development");
    expect(aiSettingsPutSchema.safeParse(cuerpo("http://localhost:11434/v1")).success).toBe(true);
  });
});

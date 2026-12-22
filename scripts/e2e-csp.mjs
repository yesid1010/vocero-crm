/**
 * fork: seguridad — Self-test de la CSP en un navegador real (Chrome).
 *
 * Abre las páginas principales con sesión iniciada y falla si el navegador
 * bloquea algo por la CSP o si una página no hidrata. La única excepción
 * conocida: Zod prueba `Function("")` para decidir si compila validadores; la
 * CSP lo bloquea, Zod lo atrapa y sigue sin compilar (sin efecto visible).
 *
 * Uso (con la app de PRODUCCIÓN viva: `pnpm build && pnpm start`):
 *   APP_BASE_URL=http://localhost:3000 E2E_EMAIL=… E2E_PASSWORD=… \
 *   CHROME_PATH=/usr/bin/google-chrome pnpm test:e2e:csp
 * Si la app confía en otro origen (APP_BASE_URL del .env), pásalo en E2E_ORIGIN.
 */
import { chromium } from "playwright";

const BASE = process.env.E2E_BASE ?? process.env.APP_BASE_URL ?? "http://localhost:3000";
const ORIGIN = process.env.E2E_ORIGIN ?? BASE;
const EMAIL = process.env.E2E_EMAIL ?? "e2e@vocero.test";
const PASSWORD = process.env.E2E_PASSWORD ?? "password-e2e-123";
const PAGINAS = ["/inbox", "/agent", "/bookings", "/contacts", "/results", "/lab", "/settings/whatsapp", "/settings/calendar"];
// Zod: detección de eval, atrapada (ver arriba).
const esConocida = (v) => v.directiva.startsWith("script-src") && v.bloqueado === "eval";

let fallos = 0;
let checks = 0;
const ok = (nombre, cond, extra = "") => {
  checks++;
  if (cond) console.log(`  OK  ${nombre}`);
  else {
    fallos++;
    console.log(`  FAIL ${nombre}${extra ? ` — ${extra}` : ""}`);
  }
};

const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || undefined, args: ["--no-sandbox"] });
const ctx = await browser.newContext();
const login = await ctx.request.post(`${BASE}/api/auth/sign-in/email`, { headers: { origin: ORIGIN }, data: { email: EMAIL, password: PASSWORD } });
ok("inicio de sesión", login.ok(), String(login.status()));

const page = await ctx.newPage();
const errores = [];
page.on("pageerror", (e) => errores.push(e.message.slice(0, 160)));
await page.addInitScript(() => {
  window.__csp = [];
  document.addEventListener("securitypolicyviolation", (e) =>
    window.__csp.push({ directiva: e.violatedDirective, bloqueado: e.blockedURI, origen: `${e.sourceFile}:${e.lineNumber}` })
  );
});

for (const ruta of PAGINAS) {
  const r = await page.goto(BASE + ruta, { waitUntil: "load" });
  await page.waitForTimeout(2500); // SSE abierto: no hay «networkidle»
  const cabecera = r?.headers()["content-security-policy"] ?? "";
  const violaciones = (await page.evaluate(() => window.__csp)).filter((v) => !esConocida(v));
  const hidratado = await page.evaluate(() => document.querySelectorAll("button").length > 0);
  ok(`${ruta}: CSP con nonce`, /'nonce-[^']+'/.test(cabecera));
  ok(`${ruta}: nada bloqueado`, violaciones.length === 0, JSON.stringify(violaciones.slice(0, 3)));
  ok(`${ruta}: la página hidrata`, r?.status() === 200 && hidratado, String(r?.status()));
}

await page.goto(BASE + "/inbox", { waitUntil: "load" });
const enlace = page.locator('a[href="/agent"]').first();
if (await enlace.count()) {
  await enlace.click();
  await page.waitForURL("**/agent", { timeout: 10000 }).catch(() => undefined);
  ok("navegación del lado del cliente", page.url().endsWith("/agent"), page.url());
}
ok("sin errores de JavaScript", errores.length === 0, JSON.stringify(errores.slice(0, 3)));

await browser.close();
console.log(`\n${checks - fallos}/${checks} checks en verde`);
process.exit(fallos > 0 ? 1 : 0);

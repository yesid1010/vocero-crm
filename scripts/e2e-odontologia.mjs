/**
 * fork: 104 — F4-01/F4-02. Self-test E2E del kit odontológico y del freno
 * clínico, contra la app REAL (mocks de WhatsApp encendidos) y Nea conectada
 * por despacho (`BRAIN_DISPATCH_URL`). Guion: tests/e2e/us-odontologia.md
 *
 * La urgencia NO pasa por el modelo (mensaje fijo + traspaso), así que esta
 * prueba no necesita llave de IA: es determinista.
 *
 * Uso: node --env-file=.env scripts/e2e-odontologia.mjs  (pnpm test:e2e:odontologia)
 * En tu instancia local: E2E_EMAIL=tu@correo E2E_PASSWORD=… (tu cuenta). Usa
 * el WhatsApp (mock) que ya tengas conectado. Ojo: carga el kit odontológico
 * (rol, conocimiento base, respuestas rápidas) y deja el agente apagado.
 * Requiere: app viva con WA_MOCK_ENABLED=true, AGENDA=on, BOT_API_KEY y
 * BRAIN_DISPATCH_URL apuntando a una Nea de la rama del fork.
 */

const BASE = process.env.APP_BASE_URL ?? "http://localhost:3000";
const BOT_KEY = process.env.BOT_API_KEY ?? "";
let PN = "PN-E2E-1";
const RUN = Date.now().toString(36);
const DIGITOS = String(Date.now() % 1_000_000).padStart(6, "0");
const TELEFONO = "+57 300 555 0101";

let cookie = "";
let failures = 0;
let checks = 0;

function ok(name, cond, extra = "") {
  checks++;
  if (cond) console.log(`  OK  ${name}`);
  else {
    failures++;
    console.log(`  FAIL ${name}${extra ? ` — ${extra}` : ""}`);
  }
}

async function api(path, opts = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...opts,
    headers: { "content-type": "application/json", origin: BASE, ...(cookie ? { cookie } : {}), ...(opts.headers ?? {}) },
  });
  const setCookie = res.headers.getSetCookie?.() ?? [];
  if (setCookie.length) cookie = setCookie.map((c) => c.split(";")[0]).join("; ");
  let json = null;
  try {
    json = await res.clone().json();
  } catch {}
  return { res, json };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function hasta(cond, ms = 20000) {
  const fin = Date.now() + ms;
  for (;;) {
    const v = await cond();
    if (v) return v;
    if (Date.now() > fin) return null;
    await sleep(300);
  }
}

let n = 0;
const entrante = (from, name, text) =>
  api("/api/dev/wa-mock/inbound", {
    method: "POST",
    body: JSON.stringify({ phoneNumberId: PN, from, name, text, waMessageId: `wamid.odo.${RUN}.${++n}` }),
  });
const textosA = async (tel) =>
  ((await api("/api/dev/wa-mock/outbox")).json?.outbox ?? []).filter((m) => m.type === "text" && m.to === tel).map((m) => m.body?.text?.body ?? "");

async function main() {
  if (!BOT_KEY) {
    console.error("Falta BOT_API_KEY en el entorno");
    process.exit(2);
  }
  console.log(`== Setup (${BASE}) ==`);
  // En tu instancia local: tu cuenta (E2E_EMAIL / E2E_PASSWORD).
  const email = process.env.E2E_EMAIL ?? "e2e@vocero.test";
  const password = process.env.E2E_PASSWORD ?? "password-e2e-123";
  let r = await api("/api/auth/sign-in/email", { method: "POST", body: JSON.stringify({ email, password }) });
  if (!r.res.ok && !process.env.E2E_EMAIL) {
    r = await api("/api/auth/sign-up/email", { method: "POST", body: JSON.stringify({ email, password, name: "Operador E2E" }) });
  }
  ok("login del operador", r.res.ok, JSON.stringify(r.json));
  if (!r.res.ok) {
    console.log("\nNo pude entrar. Usa E2E_EMAIL y E2E_PASSWORD con la cuenta con la que entras al CRM.");
    process.exit(1);
  }
  // Con un WhatsApp (mock) ya conectado se usa ese número.
  const actual = (await api("/api/settings/whatsapp")).json?.connection;
  if (actual?.phoneNumberId) {
    PN = actual.phoneNumberId;
    ok(`usa el WhatsApp ya conectado (${PN})`, true);
  } else {
    const conn = await api("/api/settings/whatsapp", {
      method: "PUT",
      body: JSON.stringify({ wabaId: "WABA-E2E", phoneNumberId: PN, token: "tok-e2e" }),
    });
    ok("conexión de WhatsApp (wa-mock)", conn.res.ok, JSON.stringify(conn.json));
  }

  console.log("== Kit odontológico (como el dueño) ==");
  const malo = await api("/api/fork/kit-odontologia", { method: "POST", body: JSON.stringify({ telefonoUrgencias: "llámame" }) });
  ok("un teléfono inválido se rechaza", malo.res.status === 422, String(malo.res.status));
  const kit = await api("/api/fork/kit-odontologia", { method: "POST", body: JSON.stringify({ telefonoUrgencias: TELEFONO }) });
  ok("el kit se carga", kit.res.ok, JSON.stringify(kit.json));
  const otra = await api("/api/fork/kit-odontologia", { method: "POST", body: JSON.stringify({}) });
  ok("cargarlo otra vez no duplica", otra.res.ok && otra.json?.kb?.creadas === 0 && otra.json?.respuestas?.creadas === 0, JSON.stringify(otra.json));

  const perfil = await api("/api/agent/profile");
  ok("el rol queda en «Recepción odontológica» con el teléfono", perfil.json?.profile?.role === "odontologia" && perfil.json?.profile?.urgencyPhone === TELEFONO);
  const bot = await fetch(`${BASE}/api/bot/profile`, { headers: { "x-api-key": BOT_KEY } }).then((x) => x.json());
  ok("el cerebro recibe clinical=true y el teléfono", bot?.profile?.clinical === true && bot?.profile?.urgencyPhone === TELEFONO, JSON.stringify(bot?.profile));
  ok("el conocimiento base viaja al cerebro", /cita de valoración/.test(bot?.kb ?? "") && /no damos diagnósticos ni recetas/.test(bot?.kb ?? ""));

  const on = await api("/api/agent/profile", { method: "PUT", body: JSON.stringify({ enabled: true }) });
  ok(
    "el agente se enciende (Nea contesta su /health)",
    on.res.ok,
    `${JSON.stringify(on.json)} — ¿Nea corre en el puerto 8000 y BRAIN_DISPATCH_URL está en el .env? Si acabas de levantarla, espera un minuto y repite.`
  );
  if (!on.res.ok) return fin();

  console.log("== Urgencia ==");
  const tel = `573${DIGITOS}20001`;
  const nombre = `Paciente Urgencia ${RUN}`;
  await entrante(tel, nombre, "Hola, ayer me sacaron una muela con ustedes. Me sigue sangrando mucho y no para");
  const textos = await hasta(async () => {
    const t = await textosA(tel);
    return t.length ? t : null;
  });
  const respuesta = textos?.[0] ?? "";
  ok("le llega UN mensaje", textos?.length === 1, JSON.stringify(textos));
  ok("con el teléfono de urgencias y cuándo ir a urgencias", respuesta.includes(TELEFONO) && /vaya de inmediato a urgencias/.test(respuesta), respuesta);
  ok("sin consejo clínico", !/ibuprofeno|acetaminof|gasa|hielo|enjuag|es normal|no se preocupe/i.test(respuesta), respuesta);
  const conv = await hasta(async () => {
    const c = ((await api("/api/conversations")).json?.conversations ?? []).find((x) => x.contact?.name === nombre);
    return c?.handoffReason ? c : null;
  });
  ok("la conversación pasa a una persona como «urgencia»", conv?.handoffReason === "urgencia", JSON.stringify(conv?.handoffReason));
  ok("la IA queda en pausa", conv && (conv.aiEnabled === false || conv.handoffAt), JSON.stringify({ ai: conv?.aiEnabled, h: conv?.handoffAt }));

  await entrante(tel, nombre, "¿Qué hago? ¿Me tomo algo?");
  await sleep(4000);
  ok("lo que escribe después ya no lo contesta el agente", (await textosA(tel)).length === 1);

  // Deja el agente apagado: los demás arneses no esperan un cerebro.
  await api("/api/agent/profile", { method: "PUT", body: JSON.stringify({ enabled: false }) });
  return fin();
}

function fin() {
  console.log(`\n${checks - failures}/${checks} checks en verde`);
  process.exit(failures > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

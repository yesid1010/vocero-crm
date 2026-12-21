/**
 * fork: 102 — F2-14. Self-test E2E de la agenda multiprofesional, contra la
 * app REAL (con los mocks de WhatsApp encendidos). Guion: tests/e2e/us-agenda-pro.md
 *
 * Hace de dueño (configura por la API de la UI) y de CEREBRO (como Nea, por
 * `/api/bot/*` con la llave):
 *  1. Llega un WhatsApp: «Hola, quiero una cita».
 *  2. El cerebro pide horarios sin servicio → 422 `service_required` con la
 *     lista: le PREGUNTA al paciente qué servicio (sale por el wa-mock).
 *  3. El paciente contesta «una endodoncia»; el cerebro reconoce el servicio
 *     en el perfil y pide horarios con `serviceId`: huecos de 90 min, solo con
 *     quien la atiende, con `agenda.name`.
 *  4. Reserva SIN repetir servicio ni profesional: la cita queda con lo
 *     ofrecido (servicio, profesional y unidad).
 *  5. La recepción la ve en la vista por profesional y en Resultados.
 *  6. Un segundo paciente a la misma hora con la única unidad ocupada → otra
 *     hora (o 409), nunca un choque.
 * Con AGENDA_PRO apagada: toda la superficie nueva es 404.
 *
 * Uso: node --env-file=.env scripts/e2e-agenda-pro.mjs  (pnpm test:e2e:agenda-pro)
 * Requiere: app viva con WA_MOCK_ENABLED=true, AGENDA=on, BD migrada, BOT_API_KEY.
 */

const BASE = process.env.APP_BASE_URL ?? "http://localhost:3000";
const BOT_KEY = process.env.BOT_API_KEY ?? "";
const PRO = /^(on|1|true|si|sí|yes)$/i.test((process.env.AGENDA_PRO ?? "").trim());
const PN = "PN-E2E-1";
const RUN = Date.now().toString(36);
const DIGITOS = String(Date.now() % 1_000_000).padStart(6, "0");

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

async function bot(path, opts = {}) {
  const res = await fetch(`${BASE}${path}`, {
    ...opts,
    headers: { "content-type": "application/json", "x-api-key": BOT_KEY, ...(opts.headers ?? {}) },
  });
  return { res, json: await res.json().catch(() => null) };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function hasta(cond, ms = 15000) {
  const fin = Date.now() + ms;
  for (;;) {
    const v = await cond();
    if (v) return v;
    if (Date.now() > fin) return null;
    await sleep(250);
  }
}

let n = 0;
const entrante = (from, name, text) =>
  api("/api/dev/wa-mock/inbound", {
    method: "POST",
    body: JSON.stringify({ phoneNumberId: PN, from, name, text, waMessageId: `wamid.agenda-pro.${RUN}.${++n}` }),
  });

const norm = (t) => t.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase();

async function preparar() {
  const email = "e2e@vocero.test";
  const password = "password-e2e-123";
  let r = await api("/api/auth/sign-up/email", { method: "POST", body: JSON.stringify({ email, password, name: "Operador E2E" }) });
  if (!r.res.ok) r = await api("/api/auth/sign-in/email", { method: "POST", body: JSON.stringify({ email, password }) });
  ok("registro o login del operador", r.res.ok, JSON.stringify(r.json));
  const conn = await api("/api/settings/whatsapp", {
    method: "PUT",
    body: JSON.stringify({ wabaId: "WABA-E2E", phoneNumberId: PN, token: "tok-e2e" }),
  });
  ok("conexión de WhatsApp (wa-mock)", conn.res.ok, JSON.stringify(conn.json));
}

async function sinBandera() {
  console.log("== AGENDA_PRO apagada ==");
  for (const ruta of ["/api/agenda-pro/professionals", "/api/agenda-pro/bookings?desde=2027-01-04", "/api/analytics/profesionales"]) {
    const r = await api(ruta);
    ok(`${ruta} → 404`, r.res.status === 404, String(r.res.status));
  }
  const page = await fetch(`${BASE}/bookings/profesionales`, { headers: { cookie } });
  ok("/bookings/profesionales → 404", page.status === 404, String(page.status));
}

async function conBandera() {
  console.log("== Configuración (como el dueño) ==");
  const horas = { start: "08:00", end: "12:00" };
  const cal = await api("/api/calendar/settings", {
    method: "PUT",
    body: JSON.stringify({
      weeklyHours: { mon: [horas], tue: [horas], wed: [horas], thu: [horas], fri: [horas], sat: [horas] },
      timezone: "America/Bogota",
      minNoticeHours: 0,
      maxDaysAhead: 14,
    }),
  });
  ok("horario de la clínica guardado", cal.res.ok, JSON.stringify(cal.json));

  const unidad = await api("/api/agenda-pro/rooms", { method: "POST", body: JSON.stringify({ name: `Unidad ${RUN}` }) });
  ok("unidad creada", unidad.res.status === 201, JSON.stringify(unidad.json));
  const limpieza = await api("/api/agenda-pro/services", { method: "POST", body: JSON.stringify({ name: `Limpieza ${RUN}`, durationMinutes: 30 }) });
  const endo = await api("/api/agenda-pro/services", {
    method: "POST",
    body: JSON.stringify({ name: `Endodoncia ${RUN}`, durationMinutes: 90, bufferMinutes: 15, priceCents: 35000000 }),
  });
  ok("servicios creados", limpieza.res.status === 201 && endo.res.status === 201);
  const ana = await api("/api/agenda-pro/professionals", { method: "POST", body: JSON.stringify({ name: `Dra. Ana ${RUN}` }) });
  const beto = await api("/api/agenda-pro/professionals", { method: "POST", body: JSON.stringify({ name: `Dr. Beto ${RUN}` }) });
  ok("profesionales creados", ana.res.status === 201 && beto.res.status === 201);
  const anaId = ana.json?.professional?.id;
  const betoId = beto.json?.professional?.id;
  const endoId = endo.json?.service?.id;
  const limpiezaId = limpieza.json?.service?.id;
  await api(`/api/agenda-pro/professionals/${anaId}/services`, { method: "PUT", body: JSON.stringify({ ids: [endoId, limpiezaId] }) });
  await api(`/api/agenda-pro/professionals/${betoId}/services`, { method: "PUT", body: JSON.stringify({ ids: [limpiezaId] }) });
  // Solo la unidad de esta corrida: las de corridas anteriores se desactivan.
  for (const u of (await api("/api/agenda-pro/rooms")).json?.rooms ?? []) {
    if (u.id !== unidad.json?.room?.id && u.active) {
      await api(`/api/agenda-pro/rooms/${u.id}`, { method: "PATCH", body: JSON.stringify({ active: false }) });
    }
  }
  // Ningún servicio por defecto: así el cerebro TIENE que preguntar.
  for (const s of (await api("/api/agenda-pro/services")).json?.services ?? []) {
    if (s.isDefault) await api(`/api/agenda-pro/services/${s.id}`, { method: "PATCH", body: JSON.stringify({ isDefault: false }) });
  }

  console.log("== 1. Llega un WhatsApp ==");
  const tel = `57300${DIGITOS}01`;
  const nombre = `Paciente E2E ${RUN}`;
  await entrante(tel, nombre, "Hola, quiero una cita");
  const conv = await hasta(async () =>
    ((await api("/api/conversations")).json?.conversations ?? []).find((c) => c.contact?.name === nombre)
  );
  ok("la conversación existe", !!conv);
  const convId = conv?.id;

  console.log("== 2. El cerebro pregunta el servicio ==");
  const sin = await bot(`/api/bot/availability?conversationId=${convId}`);
  ok("sin servicio → 422 service_required", sin.res.status === 422 && sin.json?.error?.code === "service_required", JSON.stringify(sin.json));
  ok("trae la lista de servicios", (sin.json?.services ?? []).some((s) => s.id === endoId));
  const pregunta = await bot("/api/bot/messages", {
    method: "POST",
    body: JSON.stringify({ conversationId: convId, text: "¡Claro! ¿Qué servicio necesitas? Limpieza o endodoncia." }),
  });
  ok("el cerebro le pregunta al paciente (sale por WhatsApp)", pregunta.res.ok, `${pregunta.res.status} ${JSON.stringify(pregunta.json)}`);

  const ctx = await bot(`/api/bot/context?conversationId=${convId}`);
  const agendas = ctx.json?.booking?.agendas ?? [];
  ok("el contexto trae booking.agendas con qué atiende cada uno", agendas.some((a) => a.id === anaId && /Endodoncia/.test(a.description)));

  console.log("== 3. «una endodoncia» ==");
  await entrante(tel, nombre, "una endodoncia por favor");
  const perfil = await bot("/api/bot/profile");
  const servicio = (perfil.json?.agenda?.services ?? []).find((s) => norm("una endodoncia por favor").includes(norm(s.name.split(" ")[0])));
  ok("el perfil trae los servicios y el cerebro reconoce «endodoncia»", servicio?.id === endoId, JSON.stringify(servicio));
  ok("el conocimiento lista los servicios con precio", /Endodoncia .*90 min, \$350\.000/.test(perfil.json?.kb ?? ""));

  const huecos = await bot(`/api/bot/availability?conversationId=${convId}&serviceId=${endoId}`);
  const slots = huecos.json?.slots ?? [];
  ok("hay horarios", huecos.res.ok && slots.length > 0, JSON.stringify(huecos.json).slice(0, 200));
  ok("todos de 90 min", slots.every((s) => Date.parse(s.endUtc) - Date.parse(s.startUtc) === 90 * 60000));
  ok("solo con quien la atiende, con agenda.name", slots.every((s) => s.agenda?.id === anaId && s.agenda?.name));

  console.log("== 4. Reserva sin repetir servicio ni profesional ==");
  const elegido = slots[0];
  const cita = await bot("/api/bot/bookings", { method: "POST", body: JSON.stringify({ conversationId: convId, startUtc: elegido.startUtc }) });
  ok("201 creada", cita.res.status === 201, `${cita.res.status} ${JSON.stringify(cita.json)}`);

  console.log("== 5. La recepción la ve ==");
  const dia = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Bogota" }).format(new Date(elegido.startUtc));
  const lista = await api(`/api/agenda-pro/bookings?desde=${dia}&hasta=${dia}`);
  const vista = (lista.json?.bookings ?? []).find((b) => b.id === cita.json?.bookingId);
  ok(
    "en la vista por profesional: Dra. Ana, Endodoncia, la unidad, 90 min + 15 de limpieza",
    vista &&
      vista.professionalId === anaId &&
      vista.serviceId === endoId &&
      vista.roomId === unidad.json?.room?.id &&
      Date.parse(vista.endUtc) - Date.parse(vista.startUtc) === 90 * 60000 &&
      Date.parse(vista.occupiedUntilUtc) - Date.parse(vista.endUtc) === 15 * 60000,
    JSON.stringify(vista)
  );
  const pagina = await fetch(`${BASE}/bookings/profesionales?fecha=${dia}`, { headers: { cookie } });
  ok("la página /bookings/profesionales abre", pagina.status === 200, String(pagina.status));
  const res = await api(`/api/analytics/profesionales?from=${dia}&to=${dia}`);
  const filaAna = (res.json?.profesionales ?? []).find((p) => p.professionalId === anaId);
  ok("Resultados la cuenta como pendiente de la Dra. Ana", filaAna?.pendientes >= 1, JSON.stringify(res.json?.totales));

  console.log("== 6. Mismo horario, única unidad ocupada ==");
  const tel2 = `57300${DIGITOS}02`;
  const nombre2 = `Paciente E2E 2 ${RUN}`;
  await entrante(tel2, nombre2, "quiero limpieza");
  const conv2 = await hasta(async () =>
    ((await api("/api/conversations")).json?.conversations ?? []).find((c) => c.contact?.name === nombre2)
  );
  const h2 = await bot(`/api/bot/availability?conversationId=${conv2?.id}&serviceId=${limpiezaId}&date=${dia}`);
  const choca = (h2.json?.slots ?? []).some(
    (s) => Date.parse(s.startUtc) < Date.parse(vista?.occupiedUntilUtc ?? 0) && Date.parse(s.endUtc) > Date.parse(elegido.startUtc)
  );
  ok("no se ofrece ninguna hora que pise la cita (la unidad está ocupada)", h2.res.ok && !choca, JSON.stringify(h2.json?.slots?.slice(0, 3)));
  const forzado = await bot("/api/bot/bookings", {
    method: "POST",
    body: JSON.stringify({ conversationId: conv2?.id, startUtc: elegido.startUtc, serviceId: limpiezaId, professionalId: betoId }),
  });
  ok("reservar a la fuerza esa hora → 409 (no ofrecida u ocupada), sin choque", forzado.res.status === 409, String(forzado.res.status));

  // Limpieza de la corrida: cancelar la cita para no ensuciar la agenda.
  await api(`/api/bookings/${cita.json?.bookingId}`, { method: "PATCH", body: JSON.stringify({ action: "cancel" }) });
}

async function main() {
  if (!BOT_KEY) {
    console.error("Falta BOT_API_KEY en el entorno");
    process.exit(2);
  }
  console.log(`== Setup (${BASE}, AGENDA_PRO=${PRO ? "on" : "off"}) ==`);
  await preparar();
  if (PRO) await conBandera();
  else await sinBandera();
  console.log(`\n${checks - failures}/${checks} checks en verde`);
  process.exit(failures > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

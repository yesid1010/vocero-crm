/**
 * fork: 103 — F3-12. Self-test E2E de los recordatorios de cita, contra la app
 * REAL con los mocks de WhatsApp encendidos. Guion: tests/e2e/us-recordatorios.md
 *
 * Hace de dueño (configura por la API de la UI), de «panel de Meta» (crea la
 * plantilla con botones en el wa-mock, como se hace en el Administrador de
 * WhatsApp) y de pacientes (sus respuestas entran por el webhook simulado).
 * El reloj del barrido lo pone el arnés (`/api/dev/recordatorios`): el
 * horario de la Ley 2300 depende de la hora, y el resultado no puede depender
 * de a qué hora se corre.
 *
 * Con RECORDATORIOS apagada: toda la superficie nueva es 404.
 *
 * Uso: node --env-file=.env scripts/e2e-recordatorios.mjs  (pnpm test:e2e:recordatorios)
 * En tu instancia local: E2E_EMAIL=tu@correo E2E_PASSWORD=… (tu cuenta). Usa
 * el WhatsApp (mock) que ya tengas conectado y devuelve el horario de la
 * clínica al terminar. E2E_CONSERVAR=1 deja las citas para mirarlas.
 * Requiere: app viva con WA_MOCK_ENABLED=true, AGENDA=on, BD migrada.
 */

const BASE = process.env.APP_BASE_URL ?? "http://localhost:3000";
const ON = /^(on|1|true|si|sí|yes)$/i.test((process.env.RECORDATORIOS ?? "").trim());
// Una instancia = un negocio: el mismo operador y número que los demás arneses.
// Con un WhatsApp (mock) ya conectado se usa ese número; si no, este.
let PN = "PN-E2E-1";
let WABA = "WABA-E2E";
// En tu instancia local: tu propia cuenta (E2E_EMAIL / E2E_PASSWORD).
const EMAIL = process.env.E2E_EMAIL ?? "e2e@vocero.test";
const PASSWORD = process.env.E2E_PASSWORD ?? "password-e2e-123";
let horarioOriginal = null;
const RUN = Date.now().toString(36);
const DIGITOS = String(Date.now() % 1_000_000).padStart(6, "0");
const TZ = "America/Bogota";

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
const entrante = (from, name, extra) =>
  api("/api/dev/wa-mock/inbound", {
    method: "POST",
    body: JSON.stringify({ phoneNumberId: PN, from, name, waMessageId: `wamid.rec.${RUN}.${++n}`, ...extra }),
  });
const outbox = async () => (await api("/api/dev/wa-mock/outbox")).json?.outbox ?? [];
const plantillasA = (box, tel) => box.filter((m) => m.type === "template" && m.to === tel);
const textosA = (box, tel) => box.filter((m) => m.type === "text" && m.to === tel).map((m) => m.body?.text?.body ?? "");
const barrido = (now) => api("/api/dev/recordatorios", { method: "POST", body: JSON.stringify({ now: now.toISOString() }) });
const cita = async (id) => (await api(`/api/dev/recordatorios?bookingId=${id}`)).json;
const diaEnTz = (d) => new Intl.DateTimeFormat("en-CA", { timeZone: TZ }).format(d);

async function preparar() {
  let r = await api("/api/auth/sign-in/email", { method: "POST", body: JSON.stringify({ email: EMAIL, password: PASSWORD }) });
  if (!r.res.ok && !process.env.E2E_EMAIL) {
    r = await api("/api/auth/sign-up/email", { method: "POST", body: JSON.stringify({ email: EMAIL, password: PASSWORD, name: "Operador E2E" }) });
  }
  ok("login del operador", r.res.ok, r.res.ok ? "" : `${JSON.stringify(r.json)} — en tu instancia, pasa E2E_EMAIL y E2E_PASSWORD`);
  if (!r.res.ok) {
    // Sin sesión todo lo demás da 401: mejor parar aquí que seguir en rojo.
    console.log("\nNo pude entrar. Usa el correo y la clave con los que entras al CRM.");
    process.exit(1);
  }
  const actual = (await api("/api/settings/whatsapp")).json?.connection;
  if (actual?.phoneNumberId) {
    PN = actual.phoneNumberId;
    WABA = actual.wabaId ?? WABA;
    ok(`usa el WhatsApp ya conectado (${PN})`, true);
  } else {
    const conn = await api("/api/settings/whatsapp", {
      method: "PUT",
      body: JSON.stringify({ wabaId: WABA, phoneNumberId: PN, token: "tok-e2e" }),
    });
    ok("conexión de WhatsApp (wa-mock)", conn.res.ok, JSON.stringify(conn.json));
  }
}

async function sinBandera() {
  console.log("== RECORDATORIOS apagada ==");
  for (const ruta of ["/api/recordatorios/settings", "/api/analytics/recordatorios?from=2027-01-04&to=2027-01-04", "/api/dev/recordatorios?bookingId=x"]) {
    const r = await api(ruta);
    ok(`${ruta} → 404`, r.res.status === 404, String(r.res.status));
  }
}

async function paciente(sufijo, nombre, tel) {
  await entrante(tel, nombre, { text: "Hola, tengo una cita" });
  const conv = await hasta(async () =>
    ((await api("/api/conversations")).json?.conversations ?? []).find((c) => c.contact?.name === nombre)
  );
  return { tel, nombre, convId: conv?.id, contactId: conv?.contact?.id, sufijo };
}

async function conBandera() {
  console.log("== Configuración (como el dueño) ==");
  // Se guarda el horario de la clínica y se devuelve al final.
  horarioOriginal = (await api("/api/calendar/settings")).json?.settings ?? null;
  const horas = { start: "07:00", end: "12:00" };
  const dias = Object.fromEntries(["mon", "tue", "wed", "thu", "fri", "sat", "sun"].map((d) => [d, [horas]]));
  const cal = await api("/api/calendar/settings", {
    method: "PUT",
    body: JSON.stringify({ weeklyHours: dias, timezone: TZ, minNoticeHours: 0, maxDaysAhead: 14 }),
  });
  ok("horario de la clínica guardado", cal.res.ok, JSON.stringify(cal.json));

  // El «panel de Meta»: la plantilla con 3 respuestas rápidas se crea allá
  // (Vocero no crea botones) y se aprueba; luego se sincroniza.
  const nombrePlantilla = `recordatorio_cita_${RUN}`;
  const meta = await fetch(`${BASE}/api/dev/wa-mock/graph/v21.0/${WABA}/message_templates`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: "Bearer tok-e2e" },
    body: JSON.stringify({
      name: nombrePlantilla,
      language: "es",
      category: "UTILITY",
      components: [
        {
          type: "BODY",
          text: "Hola {{1}}, te recordamos tu cita de {{2}} el {{3}}. ¿Nos confirmas tu asistencia?",
          example: { body_text: [["Ana", "limpieza", "mañana a las 9:00"]] },
        },
        {
          type: "BUTTONS",
          buttons: [
            { type: "QUICK_REPLY", text: "Confirmo" },
            { type: "QUICK_REPLY", text: "Cancelar" },
            { type: "QUICK_REPLY", text: "Cambiar hora" },
          ],
        },
      ],
    }),
  });
  ok("plantilla con botones creada en Meta (mock)", meta.ok, String(meta.status));
  await api("/api/dev/wa-mock/template-status", {
    method: "POST",
    body: JSON.stringify({ wabaId: WABA, name: nombrePlantilla, language: "es", event: "APPROVED", notify: false }),
  });
  const sync = await api("/api/templates/sync", { method: "POST" });
  ok("sincronizar plantillas", sync.res.ok, JSON.stringify(sync.json));
  const tpl = ((await api("/api/templates")).json?.templates ?? []).find((t) => t.name === nombrePlantilla);
  ok("la plantilla llega aprobada", tpl?.status === "approved", JSON.stringify(tpl));

  const guardar = await api("/api/recordatorios/settings", {
    method: "PUT",
    body: JSON.stringify({ enabled: true, templateId: tpl?.id, send24h: true, send2h: true }),
  });
  ok("recordatorios encendidos", guardar.res.ok && guardar.json?.settings?.enabled, JSON.stringify(guardar.json));
  ok("Ajustes ve los 3 botones de la plantilla", guardar.json?.botones === 3, String(guardar.json?.botones));

  console.log("== Pacientes y citas ==");
  const P = {
    confirma: await paciente("A", `Ana Confirma ${RUN}`, `573${DIGITOS}10001`),
    cancela: await paciente("B", `Beto Cancela ${RUN}`, `573${DIGITOS}10002`),
    cambia: await paciente("C", `Caro Cambia ${RUN}`, `573${DIGITOS}10003`),
    rotulo: await paciente("D", `Dani Rotulo ${RUN}`, `573${DIGITOS}10004`),
    baja: await paciente("F", `Fer Baja ${RUN}`, `573${DIGITOS}10005`),
    falla: await paciente("E", `Eva SinWhatsApp ${RUN}`, `573${DIGITOS}131026`),
  };
  ok("las 6 conversaciones existen", Object.values(P).every((p) => p.convId && p.contactId));

  // Un día a 3+ días vista con 6 huecos libres (las citas son de mañana,
  // 7:00–12:00) y cuyo día anterior es hábil (lunes a viernes, no festivo):
  // así el recordatorio de 24 h sale a su hora ideal, dentro del horario de
  // la Ley 2300, se corra el arnés el día que se corra. Si una corrida
  // anterior dejó citas (E2E_CONSERVAR=1), se pasa al día siguiente.
  const hoy = new Date();
  let dia = "";
  let huecos = [];
  for (let d = 3; d <= 21 && huecos.length < 6; d++) {
    dia = diaEnTz(new Date(hoy.getTime() + d * 86_400_000));
    const previo = diaEnTz(new Date(hoy.getTime() + (d - 1) * 86_400_000));
    // L–V (7:00–19:00 cubre las 7:00–12:00); el sábado abre a las 8:00.
    const finDeSemana = [0, 6].includes(new Date(`${previo}T12:00:00Z`).getUTCDay());
    const festivo = (await api(`/api/dev/recordatorios?festivo=${previo}`)).json?.festivo === true;
    if (finDeSemana || festivo) {
      huecos = [];
      continue;
    }
    const disp = await api(`/api/calendar/availability?from=${dia}&to=${dia}`);
    huecos = (disp.json?.slots ?? []).filter((s) => s.dayIso === dia);
  }
  ok("hay al menos 6 huecos ese día", huecos.length >= 6, `${dia}: ${huecos.length}`);
  const lista = Object.values(P);
  for (const [i, p] of lista.entries()) {
    const r = await api("/api/bookings", {
      method: "POST",
      body: JSON.stringify({ kind: "session", contactId: p.contactId, conversationId: p.convId, startUtc: huecos[i]?.startUtc }),
    });
    p.bookingId = r.json?.booking?.id;
    p.startUtc = huecos[i]?.startUtc;
  }
  ok("6 citas creadas desde la recepción", lista.every((p) => p.bookingId));

  console.log("== Programación ==");
  // Un barrido «ahora» (antes de que venza nada) solo programa.
  // Programa «un día antes» de las citas (el día puede quedar más allá del
  // horizonte del reloj real si hubo que saltar domingos o festivos).
  const primera = Math.min(...lista.map((p) => Date.parse(p.startUtc)));
  await barrido(new Date(primera - 26 * 3_600_000));
  const plan = await cita(P.confirma.bookingId);
  const r24 = plan?.reminders?.find((r) => r.kind === "24h");
  const r2 = plan?.reminders?.find((r) => r.kind === "2h");
  ok("se programaron el de 24 h y el de 2 h (o se omitió por horario)", r24 && r2, JSON.stringify(plan?.reminders));
  const pendientes = [];
  for (const p of lista) {
    const c = await cita(p.bookingId);
    const x = c?.reminders?.find((r) => r.kind === "24h" && r.status === "pendiente");
    if (x) pendientes.push(Date.parse(x.dueAt));
  }
  ok("todas las citas tienen el de 24 h pendiente", pendientes.length === lista.length, String(pendientes.length));
  const horaEnvio = new Date((pendientes.length ? Math.max(...pendientes) : Date.now()) + 60_000);
  const enHorario = (() => {
    const f = new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "short", hour: "numeric", hour12: false }).formatToParts(horaEnvio);
    const wd = f.find((x) => x.type === "weekday")?.value;
    const h = Number(f.find((x) => x.type === "hour")?.value);
    return wd !== "Sun" && h >= 7 && h < 19;
  })();
  ok("la hora de envío cae en el horario de la Ley 2300", enHorario, String(pendientes.length));
  if (pendientes.length === 0) return restaurarHorario();

  console.log("== Envío ==");
  await api("/api/dev/wa-mock/outbox", { method: "DELETE" });
  await barrido(horaEnvio);
  let box = await outbox();
  for (const p of [P.confirma, P.cancela, P.cambia, P.rotulo, P.baja]) {
    const t = plantillasA(box, p.tel);
    const botones = (t[0]?.body?.template?.components ?? []).filter((c) => c.type === "button");
    ok(
      `recordatorio a ${p.nombre.split(" ")[0]} con 3 botones y payload`,
      t.length === 1 && botones.length === 3 && botones.every((b) => /^rc:.+:(confirmar|cancelar|cambiar)$/.test(b.parameters?.[0]?.payload ?? "")),
      JSON.stringify(t[0]?.body?.template?.components)
    );
    p.payloads = botones.map((b) => b.parameters?.[0]?.payload);
  }
  const variables = (plantillasA(box, P.confirma.tel)[0]?.body?.template?.components ?? []).find((c) => c.type === "body")?.parameters ?? [];
  ok("variables: primer nombre, servicio y cuándo", variables[0]?.text === "Ana" && variables[1]?.text === "tu cita" && /a las/.test(variables[2]?.text ?? ""), JSON.stringify(variables));
  await barrido(horaEnvio);
  ok("un segundo barrido no duplica", (await outbox()).filter((m) => m.type === "template").length === box.filter((m) => m.type === "template").length);
  const fallo1 = await cita(P.falla.bookingId);
  const rf = fallo1?.reminders?.find((r) => r.kind === "24h");
  ok("número sin WhatsApp: queda pendiente para reintento", rf?.status === "pendiente" && rf?.attempts === 1 && /131026/.test(rf?.lastError ?? ""), JSON.stringify(rf));

  console.log("== Respuestas del paciente ==");
  await entrante(P.confirma.tel, P.confirma.nombre, { type: "button", button: { text: "Confirmo", payload: P.confirma.payloads[0] } });
  const a = await hasta(async () => ((await cita(P.confirma.bookingId))?.booking?.confirmedVia === "paciente" ? true : null));
  ok("«Confirmo» → cita confirmada por el paciente", !!a);
  box = await hasta(async () => {
    const b = await outbox();
    return textosA(b, P.confirma.tel).some((t) => t.startsWith("¡Listo!")) ? b : null;
  });
  ok("…y le llega un solo «¡Listo!»", box && textosA(box, P.confirma.tel).filter((t) => t.startsWith("¡Listo!")).length === 1);
  // El mismo toque repetido (Meta reintenta el webhook) no cambia nada.
  await entrante(P.confirma.tel, P.confirma.nombre, { type: "button", button: { text: "Confirmo", payload: P.confirma.payloads[0] } });
  await sleep(1500);
  ok("un toque repetido no manda otro «¡Listo!»", textosA(await outbox(), P.confirma.tel).filter((t) => t.startsWith("¡Listo!")).length === 1);

  await entrante(P.cancela.tel, P.cancela.nombre, { type: "button", button: { text: "Cancelar", payload: P.cancela.payloads[1] } });
  const b = await hasta(async () => ((await cita(P.cancela.bookingId))?.booking?.status === "cancelada" ? true : null));
  ok("«Cancelar» → cita cancelada", !!b);
  const libre = await api(`/api/calendar/availability?from=${dia}&to=${dia}`);
  ok("…y el hueco vuelve a estar libre", (libre.json?.slots ?? []).some((s) => s.startUtc === P.cancela.startUtc));
  const r2b = (await cita(P.cancela.bookingId))?.reminders?.find((r) => r.kind === "2h");
  await barrido(horaEnvio);
  const r2b2 = (await cita(P.cancela.bookingId))?.reminders?.find((r) => r.kind === "2h");
  ok("…y el de 2 h queda anulado", r2b2?.status === "anulado", `${r2b?.status} → ${r2b2?.status}`);

  await entrante(P.cambia.tel, P.cambia.nombre, { type: "button", button: { text: "Cambiar hora", payload: P.cambia.payloads[2] } });
  const c = await hasta(async () => {
    const conv = ((await api("/api/conversations")).json?.conversations ?? []).find((x) => x.id === P.cambia.convId);
    return conv?.handoffReason === "cliente" ? conv : null;
  });
  ok("«Cambiar hora» sin agente → pasa a la recepción", !!c);
  const notas = (await api(`/api/conversations/${P.cambia.convId}/notes`)).json?.notas ?? [];
  ok("…con nota del sistema para reagendar", notas.some((x) => /cambiar la hora/.test(x.texto ?? "")), JSON.stringify(notas).slice(0, 200));
  ok("…y la cita sigue agendada", (await cita(P.cambia.bookingId))?.booking?.status === "agendada");

  // Otro cliente de WhatsApp: el botón llega con el rótulo y sin nuestro payload.
  await entrante(P.rotulo.tel, P.rotulo.nombre, { type: "button", button: { text: "Confirmo" } });
  const d = await hasta(async () => ((await cita(P.rotulo.bookingId))?.booking?.confirmedVia === "paciente" ? true : null));
  ok("rótulo «Confirmo» sin payload → confirma el último recordatorio", !!d);

  await entrante(P.baja.tel, P.baja.nombre, { text: "No quiero más recordatorios" });
  const f = await hasta(async () => ((await api(`/api/recordatorios/contacts/${P.baja.contactId}/opt-out`)).json?.optOut ? true : null));
  ok("«No quiero más recordatorios» → baja", !!f);
  ok("…con confirmación al paciente", textosA(await outbox(), P.baja.tel).some((t) => /no te enviaremos más recordatorios/.test(t)));
  ok("…y su de 2 h anulado", (await cita(P.baja.bookingId))?.reminders?.find((r) => r.kind === "2h")?.status === "anulado");
  const revertir = await api(`/api/recordatorios/contacts/${P.baja.contactId}/opt-out`, { method: "PUT", body: JSON.stringify({ optOut: false }) });
  ok("la recepción la revierte a mano", revertir.res.ok && revertir.json?.optOut === false, JSON.stringify(revertir.json));

  console.log("== Fallo de envío ==");
  let t = horaEnvio.getTime();
  for (const espera of [2, 6, 16]) {
    t += espera * 60_000;
    await barrido(new Date(t));
  }
  const rf2 = (await cita(P.falla.bookingId))?.reminders?.find((r) => r.kind === "24h");
  ok("tras 3 reintentos queda fallido", rf2?.status === "fallido" && rf2?.attempts === 4, JSON.stringify(rf2));
  const notasE = (await api(`/api/conversations/${P.falla.convId}/notes`)).json?.notas ?? [];
  ok("…y el equipo ve el aviso en la conversación", notasE.some((x) => /No se pudo enviar el recordatorio/.test(x.texto ?? "")), JSON.stringify(notasE).slice(0, 200));

  console.log("== Resultados ==");
  const m = await api(`/api/analytics/recordatorios?from=${dia}&to=${dia}`);
  ok(
    "métricas: confirmadas por el paciente, canceladas y el envío fallido",
    m.res.ok && m.json?.conRecordatorio?.confirmadasPorPaciente >= 2 && m.json?.conRecordatorio?.canceladas >= 1 && m.json?.envios?.fallidos >= 1,
    JSON.stringify(m.json)
  );
  const pagina = await fetch(`${BASE}/settings/calendar`, { headers: { cookie } });
  ok("Ajustes → Agenda abre", pagina.status === 200, String(pagina.status));

  // Limpieza: cancelar lo que quedó para no ensuciar la agenda. Con
  // E2E_CONSERVAR=1 se dejan, para mirarlas después en Citas y la Bandeja.
  if (process.env.E2E_CONSERVAR !== "1") {
    for (const p of lista) await api(`/api/bookings/${p.bookingId}`, { method: "PATCH", body: JSON.stringify({ action: "cancel" }) });
  }
  await restaurarHorario();
}

async function restaurarHorario() {
  if (!horarioOriginal) return;
  const { weeklyHours, timezone, minNoticeHours, maxDaysAhead } = horarioOriginal;
  const r = await api("/api/calendar/settings", {
    method: "PUT",
    body: JSON.stringify({ weeklyHours, timezone, minNoticeHours, maxDaysAhead }),
  });
  ok("se devuelve el horario que tenía la clínica", r.res.ok, JSON.stringify(r.json));
  horarioOriginal = null;
}

async function main() {
  console.log(`== Setup (${BASE}, RECORDATORIOS=${ON ? "on" : "off"}) ==`);
  await preparar();
  if (ON) {
    try {
      await conBandera();
    } finally {
      await restaurarHorario(); // también si algo falla a mitad
    }
  }
  else await sinBandera();
  console.log(`\n${checks - failures}/${checks} checks en verde`);
  process.exit(failures > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { CLAVES_HERRAMIENTA, ROLES } from "@/lib/agent-roles";
import { activarAgendaPro } from "@/server/agenda-pro/activacion";
import { agendaProEnabled } from "@/server/agenda-pro/flag";
import { crearServicio, crearUnidad, listarServicios, listarUnidades } from "@/server/agenda-pro/catalogo";

/**
 * fork: 104 — F4-01. El kit odontológico: lo que una clínica nueva necesita
 * para arrancar en minutos. Carga el rol «Recepción odontológica» (con sus
 * reglas clínicas), un conocimiento base que NO tiene precios ni datos que
 * cambian de una clínica a otra, respuestas rápidas y, con AGENDA_PRO, los
 * servicios comunes con su duración y tiempo de esterilización.
 *
 * Lo que es de cada clínica (precios, dirección, horarios, convenios) NO se
 * inventa con un relleno: un «[COMPLETAR]» en el conocimiento acabaría en
 * boca del agente. Se devuelve como lista de pendientes.
 *
 * Idempotente: correrlo dos veces no duplica nada ni pisa lo que la clínica
 * ya escribió (solo el rol, que es lo que se pide al cargarlo).
 */

export const KB_ODONTOLOGIA: { question: string; answer: string }[] = [
  {
    question: "¿Qué es la cita de valoración?",
    answer:
      "Es la primera cita: el odontólogo revisa su boca, le explica qué necesita y le entrega el plan de tratamiento con su presupuesto. Si no sabe qué servicio pedir, empiece por aquí.",
  },
  {
    question: "¿Qué debo llevar a la cita?",
    answer: "Su documento de identidad y, si los tiene, radiografías o exámenes recientes. Le pedimos llegar 10 minutos antes.",
  },
  {
    question: "¿Un menor de edad puede ir solo a la cita?",
    answer: "No. Los menores de edad deben venir con su padre, su madre o un acudiente adulto.",
  },
  {
    question: "¿Qué pasa si no puedo asistir a mi cita?",
    answer: "Avísenos por este chat con la mayor anticipación posible: así liberamos el espacio y le buscamos otro horario.",
  },
  {
    question: "¿Me pueden decir qué tengo o qué medicamento tomar?",
    answer:
      "Por este chat no damos diagnósticos ni recetas: eso lo hace el odontólogo en la cita, después de revisarle. Si tiene dolor fuerte, sangrado o hinchazón, le pasamos de inmediato con el equipo.",
  },
  {
    question: "¿Qué hago si tengo una urgencia?",
    answer:
      "Escríbanos y le pasamos de inmediato con el equipo. Si el sangrado no para, se le hincha la cara o le cuesta respirar o tragar, vaya de inmediato a urgencias.",
  },
];

export const RESPUESTAS_ODONTOLOGIA: { atajo: string; texto: string }[] = [
  { atajo: "bienvenida", texto: "¡Hola {nombre}! Gracias por escribirnos. ¿En qué le podemos ayudar?" },
  { atajo: "llegar10", texto: "Le recordamos llegar 10 minutos antes de su cita, con su documento de identidad." },
  { atajo: "confirmar", texto: "Hola {nombre}, ¿nos confirma su asistencia a la cita de mañana?" },
  { atajo: "reagendar", texto: "Con gusto le buscamos otro horario. ¿Qué día y a qué hora le queda mejor?" },
  {
    atajo: "urgencia",
    texto:
      "Entendemos, ya le atendemos. Si el sangrado no para, se le hincha la cara o le cuesta respirar o tragar, vaya de inmediato a urgencias.",
  },
  {
    atajo: "valoracion",
    texto: "Le recomendamos empezar con una cita de valoración: el odontólogo le revisa y le da el plan de tratamiento con su presupuesto.",
  },
];

/** Duración y esterilización típicas; sin precio (lo pone cada clínica). */
export const SERVICIOS_ODONTOLOGIA: { name: string; durationMinutes: number; bufferMinutes: number; isDefault?: true }[] = [
  { name: "Valoración", durationMinutes: 30, bufferMinutes: 10, isDefault: true },
  { name: "Limpieza (profilaxis)", durationMinutes: 45, bufferMinutes: 10 },
  { name: "Resina", durationMinutes: 60, bufferMinutes: 10 },
  { name: "Endodoncia", durationMinutes: 90, bufferMinutes: 15 },
  { name: "Extracción", durationMinutes: 45, bufferMinutes: 15 },
  { name: "Blanqueamiento", durationMinutes: 60, bufferMinutes: 10 },
  { name: "Control de ortodoncia", durationMinutes: 30, bufferMinutes: 10 },
];

export const PENDIENTES_ODONTOLOGIA = [
  "Conocimiento: dirección y cómo llegar.",
  "Conocimiento: horario de atención.",
  "Conocimiento: formas de pago y si hay financiación.",
  "Conocimiento: si atienden niños y desde qué edad.",
  "Conocimiento: convenios, EPS o prepagadas (o que no hay).",
  "Agente: teléfono de urgencias.",
  "Agenda: precio de cada servicio y qué profesional atiende cada uno.",
];

export type ResultadoKit = {
  kb: { creadas: number; existentes: number };
  respuestas: { creadas: number; existentes: number };
  servicios: { creados: number; existentes: number } | null;
  pendientes: string[];
};

const normal = (t: string) =>
  t
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

export async function aplicarKitOdontologia(
  org: string,
  opts: { telefonoUrgencias?: string | null } = {}
): Promise<ResultadoKit> {
  const db = getDb();
  const rol = ROLES.odontologia;

  // 1. El rol (como «Cargar el rol»), y lo que la clínica no haya escrito.
  const [perfil] = await db
    .select({ tone: schema.agentProfile.tone, greeting: schema.agentProfile.greeting, urgencyPhone: schema.agentProfile.urgencyPhone })
    .from(schema.agentProfile)
    .where(scoped(schema.agentProfile.organizationId, org))
    .limit(1);
  if (!perfil) throw new Error("La organización no tiene perfil del agente");
  const telefono = opts.telefonoUrgencias?.trim() || null;
  await db
    .update(schema.agentProfile)
    .set({
      role: rol.clave,
      instructions: rol.instrucciones,
      escalationRules: rol.reglasDeEscalado,
      tools: [...CLAVES_HERRAMIENTA],
      ...(perfil.tone ? {} : { tone: "Cálido y profesional, en español de Colombia. Trata de usted, salvo que el paciente tutee." }),
      ...(perfil.greeting
        ? {}
        : { greeting: "¡Hola! Soy el asistente de la clínica. ¿En qué le puedo ayudar: agendar una cita, resolver una duda o algo más?" }),
      ...(telefono ? { urgencyPhone: telefono } : {}),
      updatedAt: new Date(),
    })
    .where(scoped(schema.agentProfile.organizationId, org));

  // 2. Conocimiento: una entrada por pregunta, sin repetir ni pisar.
  const existentesKb = await db
    .select({ question: schema.kbEntry.question })
    .from(schema.kbEntry)
    .where(scoped(schema.kbEntry.organizationId, org, eq(schema.kbEntry.kind, "qa")));
  const yaKb = new Set(existentesKb.map((e) => normal(e.question ?? "")));
  const nuevasKb = KB_ODONTOLOGIA.filter((e) => !yaKb.has(normal(e.question)));
  if (nuevasKb.length > 0) {
    await db.insert(schema.kbEntry).values(
      nuevasKb.map((e) => ({ id: newId("kbEntry"), organizationId: org, kind: "qa" as const, question: e.question, answer: e.answer }))
    );
  }

  // 3. Respuestas rápidas: el atajo es único; uno que ya exista no se toca.
  const creadasRr = await db
    .insert(schema.quickReply)
    .values(RESPUESTAS_ODONTOLOGIA.map((r) => ({ id: newId("quickReply"), organizationId: org, atajo: r.atajo, texto: r.texto })))
    .onConflictDoNothing()
    .returning({ id: schema.quickReply.id });

  // 4. Servicios (solo con agenda multiprofesional).
  let servicios: ResultadoKit["servicios"] = null;
  if (agendaProEnabled()) {
    await activarAgendaPro(org); // idempotente: asegura el profesional
    if ((await listarUnidades(org)).filter((u) => u.active).length === 0) {
      await crearUnidad(org, { name: "Unidad 1" });
    }
    const actuales = await listarServicios(org);
    const ya = new Set(actuales.map((s) => normal(s.name)));
    const hayDefault = actuales.some((s) => s.isDefault && s.active);
    const nuevos: string[] = [];
    for (const s of SERVICIOS_ODONTOLOGIA.filter((x) => !ya.has(normal(x.name)))) {
      const creado = await crearServicio(org, {
        name: s.name,
        durationMinutes: s.durationMinutes,
        bufferMinutes: s.bufferMinutes,
        requiresRoom: true,
        isDefault: Boolean(s.isDefault) && !hayDefault,
        priceCents: null,
      });
      nuevos.push(creado.id);
    }
    // Lo nuevo lo atienden todos los profesionales activos (se ajusta en Ajustes).
    if (nuevos.length > 0) {
      const pros = await db
        .select({ id: schema.professional.id })
        .from(schema.professional)
        .where(scoped(schema.professional.organizationId, org, eq(schema.professional.active, true)));
      for (const p of pros) {
        await db
          .insert(schema.professionalService)
          .values(nuevos.map((serviceId) => ({ organizationId: org, professionalId: p.id, serviceId })))
          .onConflictDoNothing();
      }
    }
    servicios = { creados: nuevos.length, existentes: SERVICIOS_ODONTOLOGIA.length - nuevos.length };
  }

  const pendientes = PENDIENTES_ODONTOLOGIA.filter((p) => {
    if (p.startsWith("Agente: teléfono")) return !(telefono || perfil.urgencyPhone);
    if (p.startsWith("Agenda:")) return agendaProEnabled();
    return true;
  });

  return {
    kb: { creadas: nuevasKb.length, existentes: KB_ODONTOLOGIA.length - nuevasKb.length },
    respuestas: { creadas: creadasRr.length, existentes: RESPUESTAS_ODONTOLOGIA.length - creadasRr.length },
    servicios,
    pendientes,
  };
}

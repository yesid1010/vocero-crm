import { and, asc, count, eq, gte, inArray } from "drizzle-orm";
import { z } from "zod";
import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import { scoped } from "@/lib/db/tenant";
import { isValidInterval, WEEKDAYS, type WeekdayKey } from "@/lib/time/slots";
import type { WeeklyHours } from "@/server/agenda/settings";
import { pgErrorCode } from "@/server/agenda-pro/pg-errors";

/**
 * fork: 102 — F2-08. Catálogo de la agenda multiprofesional: profesionales,
 * unidades (sillones) y servicios, y qué presta / dónde se hace cada cosa.
 *
 * Toda función recibe la organización y la usa en CADA consulta (`scoped`). Un
 * id de otra organización responde `not_found`, igual que uno que no existe:
 * no se revela si existe en otra parte. Las FKs compuestas de la migración
 * 0037 son la red de seguridad si algo de esto fallara.
 */

export class CatalogoError extends Error {
  constructor(
    public code: "not_found" | "conflict" | "invalid",
    message: string
  ) {
    super(message);
    this.name = "CatalogoError";
  }
}

export function catalogoErrorStatus(code: CatalogoError["code"]): number {
  return code === "not_found" ? 404 : code === "conflict" ? 409 : 422;
}

// ── Validación ──────────────────────────────────────────────────────────────

const intervalo = z
  .object({ start: z.string(), end: z.string() })
  .refine(isValidInterval, { message: "intervalo inválido: HH:mm y fin después del inicio" });

/**
 * Horario semanal estricto: a diferencia de Ajustes → Agenda (que limpia en
 * silencio), aquí se rechaza lo inválido, para que la UI muestre el error.
 * Franjas del mismo día no pueden solaparse.
 */
export const horarioSchema = z
  // partialRecord: en Zod 4, `record` con llaves enum exige TODOS los días.
  .partialRecord(z.enum(WEEKDAYS as [WeekdayKey, ...WeekdayKey[]]), z.array(intervalo).max(6))
  .superRefine((h, ctx) => {
    for (const [dia, franjas] of Object.entries(h)) {
      const orden = [...(franjas ?? [])].sort((a, b) => a.start.localeCompare(b.start));
      for (let i = 1; i < orden.length; i++) {
        if (orden[i]!.start < orden[i - 1]!.end) {
          ctx.addIssue({ code: "custom", path: [dia], message: "franjas solapadas" });
        }
      }
    }
  });

const nombre = (max: number) => z.string().trim().min(1).max(max);
const color = z.string().regex(/^#[0-9A-Fa-f]{6}$/, "color #RRGGBB");

export const crearProfesionalSchema = z.object({
  name: nombre(120),
  specialty: z.string().trim().max(120).nullish(),
  color: color.nullish(),
  userId: z.string().min(1).nullish(),
  /** null ⇒ hereda el horario de la clínica (R4). */
  weeklyHours: horarioSchema.nullish(),
});
export const editarProfesionalSchema = crearProfesionalSchema.partial().extend({
  active: z.boolean().optional(),
});

export const crearUnidadSchema = z.object({ name: nombre(80) });
export const editarUnidadSchema = crearUnidadSchema.partial().extend({ active: z.boolean().optional() });

/**
 * Campos del servicio SIN valores por defecto. Importa: en Zod 4 un `.default()`
 * sigue aplicando dentro de `.partial()`, así que si el esquema de edición
 * heredara los defaults, un PATCH que solo cambia el nombre reescribiría en
 * silencio `bufferMinutes`, `requiresRoom` e `isDefault`.
 */
const servicioCampos = z.object({
  name: nombre(120),
  durationMinutes: z.number().int().min(5).max(480).refine((n) => n % 5 === 0, "múltiplo de 5"),
  bufferMinutes: z.number().int().min(0).max(120),
  requiresRoom: z.boolean(),
  priceCents: z.number().int().min(0).nullish(),
  /** El que se agenda si el agente no dice cuál (F2-10). Marcar uno desmarca el anterior. */
  isDefault: z.boolean(),
});

export const crearServicioSchema = servicioCampos.extend({
  bufferMinutes: servicioCampos.shape.bufferMinutes.default(0),
  requiresRoom: servicioCampos.shape.requiresRoom.default(true),
  isDefault: servicioCampos.shape.isDefault.default(false),
});
export const editarServicioSchema = servicioCampos.partial().extend({ active: z.boolean().optional() });

export const idsSchema = z.object({ ids: z.array(z.string().min(1)).max(200) });

// ── Utilidades ──────────────────────────────────────────────────────────────

/** 23505 en un nombre único ⇒ conflicto legible. Lo demás se relanza. */
function traducirUnico(err: unknown, que: string): never {
  if (pgErrorCode(err) === "23505") throw new CatalogoError("conflict", `Ya existe ${que} con ese nombre`);
  throw err;
}

/** Las ids deben existir TODAS en la organización; si no, not_found sin decir cuál. */
async function verificarIds(
  tabla: typeof schema.service | typeof schema.room,
  org: string,
  ids: string[]
): Promise<void> {
  if (ids.length === 0) return;
  const unicos = [...new Set(ids)];
  const [r] = await getDb()
    .select({ n: count() })
    .from(tabla)
    .where(scoped(tabla.organizationId, org, inArray(tabla.id, unicos)));
  if ((r?.n ?? 0) !== unicos.length) throw new CatalogoError("not_found", "Algún elemento no existe");
}

const ahora = () => new Date();

// ── Profesionales ───────────────────────────────────────────────────────────

export type Profesional = typeof schema.professional.$inferSelect & { serviceIds: string[] };

export async function listarProfesionales(org: string): Promise<Profesional[]> {
  const db = getDb();
  const pros = await db
    .select()
    .from(schema.professional)
    .where(scoped(schema.professional.organizationId, org))
    .orderBy(asc(schema.professional.name), asc(schema.professional.id));
  const rel = await db
    .select({ p: schema.professionalService.professionalId, s: schema.professionalService.serviceId })
    .from(schema.professionalService)
    .where(scoped(schema.professionalService.organizationId, org));
  return pros.map((p) => ({ ...p, serviceIds: rel.filter((r) => r.p === p.id).map((r) => r.s) }));
}

async function obtenerProfesional(org: string, id: string) {
  const [p] = await getDb()
    .select()
    .from(schema.professional)
    .where(scoped(schema.professional.organizationId, org, eq(schema.professional.id, id)))
    .limit(1);
  if (!p) throw new CatalogoError("not_found", "Profesional no encontrado");
  return p;
}

/** Un login vinculado tiene que ser miembro de ESTA organización. */
async function verificarMiembro(org: string, userId: string): Promise<void> {
  const [m] = await getDb()
    .select({ id: schema.member.id })
    .from(schema.member)
    .where(and(eq(schema.member.organizationId, org), eq(schema.member.userId, userId)))
    .limit(1);
  if (!m) throw new CatalogoError("invalid", "Ese usuario no pertenece al equipo");
}

export async function crearProfesional(org: string, data: z.infer<typeof crearProfesionalSchema>) {
  if (data.userId) await verificarMiembro(org, data.userId);
  try {
    const [p] = await getDb()
      .insert(schema.professional)
      .values({
        id: newId("professional"),
        organizationId: org,
        name: data.name,
        specialty: data.specialty ?? null,
        color: data.color ?? null,
        userId: data.userId ?? null,
        weeklyHours: (data.weeklyHours as WeeklyHours | null | undefined) ?? null,
      })
      .returning();
    return p!;
  } catch (err) {
    traducirUnico(err, "un profesional vinculado a ese usuario");
  }
}

/** Citas futuras activas: lo que la UI avisa antes de desactivar (R9). */
export async function citasFuturas(org: string, professionalId: string, now = new Date()): Promise<number> {
  const [r] = await getDb()
    .select({ n: count() })
    .from(schema.booking)
    .where(
      scoped(
        schema.booking.organizationId,
        org,
        eq(schema.booking.professionalId, professionalId),
        eq(schema.booking.kind, "session"),
        eq(schema.booking.status, "agendada"),
        eq(schema.booking.isTest, false),
        gte(schema.booking.scheduledAt, now)
      )
    );
  return r?.n ?? 0;
}

export async function editarProfesional(org: string, id: string, data: z.infer<typeof editarProfesionalSchema>) {
  await obtenerProfesional(org, id);
  if (data.userId) await verificarMiembro(org, data.userId);
  try {
    const [p] = await getDb()
      .update(schema.professional)
      .set({
        ...(data.name !== undefined && { name: data.name }),
        ...(data.specialty !== undefined && { specialty: data.specialty }),
        ...(data.color !== undefined && { color: data.color }),
        ...(data.userId !== undefined && { userId: data.userId }),
        ...(data.weeklyHours !== undefined && { weeklyHours: data.weeklyHours as WeeklyHours | null }),
        ...(data.active !== undefined && { active: data.active }),
        updatedAt: ahora(),
      })
      .where(scoped(schema.professional.organizationId, org, eq(schema.professional.id, id)))
      .returning();
    return { professional: p!, citasFuturas: data.active === false ? await citasFuturas(org, id) : 0 };
  } catch (err) {
    traducirUnico(err, "un profesional vinculado a ese usuario");
  }
}

/**
 * Solo el horario. Lo puede usar el propio profesional vinculado (además de
 * owner/admin): la ruta decide quién; aquí solo se valida y se guarda.
 */
export async function editarHorarioProfesional(org: string, id: string, weeklyHours: WeeklyHours | null) {
  await obtenerProfesional(org, id);
  const [p] = await getDb()
    .update(schema.professional)
    .set({ weeklyHours, updatedAt: ahora() })
    .where(scoped(schema.professional.organizationId, org, eq(schema.professional.id, id)))
    .returning();
  return p!;
}

/** ¿Este usuario es el profesional `id` de la organización? */
export async function esElProfesional(org: string, id: string, userId: string): Promise<boolean> {
  const [p] = await getDb()
    .select({ userId: schema.professional.userId })
    .from(schema.professional)
    .where(scoped(schema.professional.organizationId, org, eq(schema.professional.id, id)))
    .limit(1);
  return !!p && p.userId === userId;
}

/** Borrar solo si nunca tuvo citas; si tiene, se desactiva (R9). */
export async function borrarProfesional(org: string, id: string): Promise<void> {
  await obtenerProfesional(org, id);
  try {
    await getDb()
      .delete(schema.professional)
      .where(scoped(schema.professional.organizationId, org, eq(schema.professional.id, id)));
  } catch (err) {
    if (pgErrorCode(err) === "23503") {
      throw new CatalogoError("conflict", "Tiene citas registradas: desactívalo en lugar de borrarlo");
    }
    throw err;
  }
}

/** Reemplaza el conjunto completo de servicios que presta. */
export async function asignarServicios(org: string, professionalId: string, serviceIds: string[]) {
  await obtenerProfesional(org, professionalId);
  await verificarIds(schema.service, org, serviceIds);
  const unicos = [...new Set(serviceIds)];
  await getDb().transaction(async (tx) => {
    await tx
      .delete(schema.professionalService)
      .where(
        scoped(schema.professionalService.organizationId, org, eq(schema.professionalService.professionalId, professionalId))
      );
    if (unicos.length > 0) {
      await tx
        .insert(schema.professionalService)
        .values(unicos.map((s) => ({ organizationId: org, professionalId, serviceId: s })));
    }
  });
  return unicos;
}

// ── Unidades ────────────────────────────────────────────────────────────────

export async function listarUnidades(org: string) {
  return getDb()
    .select()
    .from(schema.room)
    .where(scoped(schema.room.organizationId, org))
    .orderBy(asc(schema.room.name), asc(schema.room.id));
}

async function obtenerUnidad(org: string, id: string) {
  const [r] = await getDb()
    .select()
    .from(schema.room)
    .where(scoped(schema.room.organizationId, org, eq(schema.room.id, id)))
    .limit(1);
  if (!r) throw new CatalogoError("not_found", "Unidad no encontrada");
  return r;
}

export async function crearUnidad(org: string, data: z.infer<typeof crearUnidadSchema>) {
  try {
    const [r] = await getDb()
      .insert(schema.room)
      .values({ id: newId("room"), organizationId: org, name: data.name })
      .returning();
    return r!;
  } catch (err) {
    traducirUnico(err, "una unidad");
  }
}

export async function editarUnidad(org: string, id: string, data: z.infer<typeof editarUnidadSchema>) {
  await obtenerUnidad(org, id);
  try {
    const [r] = await getDb()
      .update(schema.room)
      .set({
        ...(data.name !== undefined && { name: data.name }),
        ...(data.active !== undefined && { active: data.active }),
        updatedAt: ahora(),
      })
      .where(scoped(schema.room.organizationId, org, eq(schema.room.id, id)))
      .returning();
    return r!;
  } catch (err) {
    traducirUnico(err, "una unidad");
  }
}

export async function borrarUnidad(org: string, id: string): Promise<void> {
  await obtenerUnidad(org, id);
  try {
    await getDb().delete(schema.room).where(scoped(schema.room.organizationId, org, eq(schema.room.id, id)));
  } catch (err) {
    if (pgErrorCode(err) === "23503") {
      throw new CatalogoError("conflict", "Tiene citas registradas: desactívala en lugar de borrarla");
    }
    throw err;
  }
}

// ── Servicios ───────────────────────────────────────────────────────────────

export type Servicio = typeof schema.service.$inferSelect & { roomIds: string[] };

export async function listarServicios(org: string): Promise<Servicio[]> {
  const db = getDb();
  const svcs = await db
    .select()
    .from(schema.service)
    .where(scoped(schema.service.organizationId, org))
    .orderBy(asc(schema.service.name), asc(schema.service.id));
  const rel = await db
    .select({ s: schema.serviceRoom.serviceId, r: schema.serviceRoom.roomId })
    .from(schema.serviceRoom)
    .where(scoped(schema.serviceRoom.organizationId, org));
  return svcs.map((s) => ({ ...s, roomIds: rel.filter((x) => x.s === s.id).map((x) => x.r) }));
}

async function obtenerServicio(org: string, id: string) {
  const [s] = await getDb()
    .select()
    .from(schema.service)
    .where(scoped(schema.service.organizationId, org, eq(schema.service.id, id)))
    .limit(1);
  if (!s) throw new CatalogoError("not_found", "Servicio no encontrado");
  return s;
}

export async function crearServicio(org: string, data: z.infer<typeof crearServicioSchema>) {
  try {
    return await getDb().transaction(async (tx) => {
      if (data.isDefault) await desmarcarPorDefecto(tx, org);
      const [s] = await tx
        .insert(schema.service)
        .values({
          id: newId("service"),
          organizationId: org,
          name: data.name,
          durationMinutes: data.durationMinutes,
          bufferMinutes: data.bufferMinutes,
          requiresRoom: data.requiresRoom,
          priceCents: data.priceCents ?? null,
          isDefault: data.isDefault,
        })
        .returning();
      return s!;
    });
  } catch (err) {
    traducirUnico(err, "un servicio");
  }
}

type Tx = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

/** Solo puede haber un servicio por defecto: se desmarca el anterior en la misma transacción. */
async function desmarcarPorDefecto(tx: Tx, org: string): Promise<void> {
  await tx
    .update(schema.service)
    .set({ isDefault: false, updatedAt: ahora() })
    .where(scoped(schema.service.organizationId, org, eq(schema.service.isDefault, true)));
}

/** Cambiar la duración NO toca citas ya creadas (R1): cada cita copió la suya. */
export async function editarServicio(org: string, id: string, data: z.infer<typeof editarServicioSchema>) {
  await obtenerServicio(org, id);
  try {
    return await getDb().transaction(async (tx) => {
      if (data.isDefault === true) await desmarcarPorDefecto(tx, org);
      const [s] = await tx
        .update(schema.service)
        .set({
          ...(data.name !== undefined && { name: data.name }),
          ...(data.durationMinutes !== undefined && { durationMinutes: data.durationMinutes }),
          ...(data.bufferMinutes !== undefined && { bufferMinutes: data.bufferMinutes }),
          ...(data.requiresRoom !== undefined && { requiresRoom: data.requiresRoom }),
          ...(data.priceCents !== undefined && { priceCents: data.priceCents }),
          ...(data.isDefault !== undefined && { isDefault: data.isDefault }),
          ...(data.active !== undefined && { active: data.active }),
          updatedAt: ahora(),
        })
        .where(scoped(schema.service.organizationId, org, eq(schema.service.id, id)))
        .returning();
      return s!;
    });
  } catch (err) {
    traducirUnico(err, "un servicio");
  }
}

export async function borrarServicio(org: string, id: string): Promise<void> {
  await obtenerServicio(org, id);
  try {
    await getDb().delete(schema.service).where(scoped(schema.service.organizationId, org, eq(schema.service.id, id)));
  } catch (err) {
    if (pgErrorCode(err) === "23503") {
      throw new CatalogoError("conflict", "Tiene citas registradas: desactívalo en lugar de borrarlo");
    }
    throw err;
  }
}

/** Reemplaza las unidades permitidas. Lista vacía ⇒ cualquier unidad (R5). */
export async function asignarUnidades(org: string, serviceId: string, roomIds: string[]) {
  await obtenerServicio(org, serviceId);
  await verificarIds(schema.room, org, roomIds);
  const unicos = [...new Set(roomIds)];
  await getDb().transaction(async (tx) => {
    await tx
      .delete(schema.serviceRoom)
      .where(scoped(schema.serviceRoom.organizationId, org, eq(schema.serviceRoom.serviceId, serviceId)));
    if (unicos.length > 0) {
      await tx.insert(schema.serviceRoom).values(unicos.map((r) => ({ organizationId: org, serviceId, roomId: r })));
    }
  });
  return unicos;
}

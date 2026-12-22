import { getDb, schema } from "@/lib/db";
import { newId } from "@/lib/db/ids";
import type { NotaDto } from "@/lib/notas";
import { publish } from "@/server/events/bus";

/**
 * fork: 103 — Nota interna del sistema en una conversación (sin autor): el
 * aviso de que un paciente canceló por el recordatorio o de que un envío
 * falló. La bandeja la recibe en vivo como cualquier nota (`note.new`).
 */
export async function crearNotaDelSistema(organizationId: string, conversationId: string, texto: string): Promise<void> {
  const [fila] = await getDb()
    .insert(schema.conversationNote)
    .values({ id: newId("conversationNote"), organizationId, conversationId, authorUserId: null, texto, isSystem: true })
    .returning();
  if (!fila) return;
  const note: NotaDto = {
    id: fila.id,
    conversationId,
    texto,
    createdAt: fila.createdAt.toISOString(),
    autor: null,
    puedeBorrar: false,
    sistema: true,
  };
  publish(organizationId, { type: "note.new", data: { conversationId, note } });
}

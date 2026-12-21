import { z } from "zod";
import { apiError, parseBody } from "@/lib/api";
import { requireBotKey, resolveInstanceOrg } from "@/server/bot/auth";
import { agendaDisabledResponse, agendaEnabled } from "@/server/agenda/flag";
import {
  createSessionBooking,
  rescheduleForConversation,
} from "@/server/agenda/service";
import { bookingErrorResponse, bookingPayload } from "@/server/agenda/http";
import { agendaProEnabled } from "@/server/agenda-pro/flag";
import {
  moverParaBot,
  reservarParaBot,
  ServicioRequerido,
  servicioRequeridoResponse,
} from "@/server/agenda-pro/bot";

export const dynamic = "force-dynamic";

/**
 * 015 — Reservar y mover citas, para quien conduce la conversación.
 *
 * CONTRATO: crear responde **201**, mover responde **200**. No es purismo: en
 * un sistema real un cliente que validaba `status === 200` dejó a TODOS los
 * leads sin poder agendar durante horas, y los mocks no lo detectaron porque
 * respondían 200. Si escribes un cliente, acepta 2xx.
 *
 * Y el sobre del error va ANIDADO (`{"error":{"code":…}}`) con `slots` como
 * hermano: un mock con la forma plana escondió el camino de re-oferta durante
 * semanas en ese mismo sistema.
 */

// fork: 102 — `serviceId` y `professionalId` opcionales. Solo cuentan con
// AGENDA_PRO encendida (ahí `serviceId` es obligatorio al crear); sin ella se
// ignoran y el contrato es el de siempre.
const createSchema = z.object({
  conversationId: z.string().min(1),
  startUtc: z.string().min(1),
  notes: z.string().nullish(),
  serviceId: z.string().min(1).nullish(),
  professionalId: z.string().min(1).nullish(),
  /** Alias de `professionalId` (el nombre que usa Nea). */
  agendaId: z.string().min(1).nullish(),
});

const rescheduleSchema = z.object({
  conversationId: z.string().min(1),
  startUtc: z.string().min(1),
  professionalId: z.string().min(1).nullish(),
  agendaId: z.string().min(1).nullish(),
});

export async function POST(req: Request) {
  const gate = await guard(req);
  if ("response" in gate) return gate.response;

  const body = await parseBody(req, createSchema);
  if (!body.ok) return body.response;

  if (agendaProEnabled()) {
    try {
      const result = await reservarParaBot({
        organizationId: gate.organizationId,
        conversationId: body.data.conversationId,
        startUtc: body.data.startUtc,
        serviceId: body.data.serviceId,
        professionalId: body.data.professionalId ?? body.data.agendaId,
        notes: body.data.notes ?? null,
      });
      return Response.json(bookingPayload(result), { status: 201 });
    } catch (err) {
      if (err instanceof ServicioRequerido) return servicioRequeridoResponse(err);
      return bookingErrorResponse(err);
    }
  }

  try {
    const result = await createSessionBooking({
      organizationId: gate.organizationId,
      conversationId: body.data.conversationId,
      startUtc: body.data.startUtc,
      notes: body.data.notes ?? null,
      source: "ai",
      // La regla innegociable: el agente solo reserva lo que ya ofreció.
      requireOffer: true,
    });
    return Response.json(bookingPayload(result), { status: 201 });
  } catch (err) {
    return bookingErrorResponse(err);
  }
}

export async function PATCH(req: Request) {
  const gate = await guard(req);
  if ("response" in gate) return gate.response;

  const body = await parseBody(req, rescheduleSchema);
  if (!body.ok) return body.response;

  if (agendaProEnabled()) {
    try {
      const result = await moverParaBot({
        organizationId: gate.organizationId,
        conversationId: body.data.conversationId,
        startUtc: body.data.startUtc,
        professionalId: body.data.professionalId ?? body.data.agendaId,
      });
      return Response.json(bookingPayload(result));
    } catch (err) {
      return bookingErrorResponse(err);
    }
  }

  try {
    const result = await rescheduleForConversation({
      organizationId: gate.organizationId,
      conversationId: body.data.conversationId,
      startUtc: body.data.startUtc,
    });
    // 200 y no 201: mover una cita no crea un recurso nuevo.
    return Response.json(bookingPayload(result));
  } catch (err) {
    return bookingErrorResponse(err);
  }
}

/* Cancelar NO existe por esta superficie a propósito: esa decisión es del
 * dueño del negocio, no del agente. El camino es el handoff. */

type Gate = { organizationId: string } | { response: Response };

async function guard(req: Request): Promise<Gate> {
  if (!agendaEnabled()) return { response: agendaDisabledResponse() };
  const denied = requireBotKey(req);
  if (denied) return { response: denied };
  const organizationId = await resolveInstanceOrg();
  if (!organizationId) {
    return {
      response: apiError(409, "no_org", "La instancia aún no tiene organización"),
    };
  }
  return { organizationId };
}


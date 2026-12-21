import { z } from "zod";
import { parseBody } from "@/lib/api";
import { withConfigAuth } from "@/lib/api-config";
import { aplicarKitOdontologia } from "@/server/fork/kit-odontologia";

// fork: 104 — F4-01. Carga el kit odontológico. Solo owner/admin.
export const dynamic = "force-dynamic";

const cuerpo = z.object({
  telefonoUrgencias: z
    .string()
    .trim()
    .max(30)
    .regex(/^\+?[\d\s()-]{7,30}$/, "Escribe un teléfono válido, por ejemplo +57 300 123 4567")
    .nullish()
    .or(z.literal("").transform(() => null)),
});

export const POST = withConfigAuth(async (session, req: Request) => {
  const body = await parseBody(req, cuerpo);
  if (!body.ok) return body.response;
  const r = await aplicarKitOdontologia(session.organizationId, { telefonoUrgencias: body.data.telefonoUrgencias ?? null });
  return Response.json(r);
});

import { withAuth } from "@/lib/api";
import { withConfigAuth } from "@/lib/api-config";
import * as http from "@/server/http/calendar-settings";

export const dynamic = "force-dynamic";

export const GET = withAuth(http.GET);
// fork: 102 — cambiar horario y conector de la agenda es configuración (antes: cualquier miembro).
export const PUT = withConfigAuth(http.PUT);

// fork: F1-04 — regresión global de permisos en Ajustes.
//
// Recorre TODAS las rutas de `src/app/api/settings/` y falla si un handler que
// escribe (POST, PUT, PATCH, DELETE) queda solo con `withAuth`, es decir,
// abierto a cualquier miembro del equipo. Una ruta nueva sin permiso rompe la
// suite antes de llegar a producción.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const API = join(process.cwd(), "src/app/api");
/**
 * Carpetas de configuración que se vigilan. fork: 102 — se suman la agenda
 * (horario y conector) y el catálogo de la agenda multiprofesional.
 */
const RAICES = [
  "settings",
  "calendar/settings",
  // Solo el CATÁLOGO es configuración. `agenda-pro/bookings` y
  // `agenda-pro/availability` son trabajo diario de la recepción (agendar,
  // mover): abiertas a todo el equipo, igual que `/api/bookings`.
  "agenda-pro/professionals",
  "agenda-pro/rooms",
  "agenda-pro/services",
  // fork: 103 — configuración de recordatorios (confirmar una cita es trabajo del equipo).
  "recordatorios/settings",
  // fork: 104 — el kit odontológico reescribe el rol y el conocimiento.
  "fork/kit-odontologia",
];

/** Envoltorios que ya exigen poder configurar. */
const ENVOLTORIOS_SEGUROS = ["withConfigAuth", "withApiSettingsAuth"];

/**
 * Handlers que siguen con `withAuth` porque comprueban el rol por dentro.
 * Cada entrada dice qué texto debe aparecer en el archivo como prueba.
 */
const CON_CHEQUEO_INTERNO: Record<string, string> = {
  "appearance/route.ts POST|PUT": "canConfigure(session.role)",
  "whatsapp/embedded/route.ts POST": "canConfigure(session.role)",
  "whatsapp/embedded/app/route.ts PUT|DELETE": "canConfigure(session.role)",
  "webhook/eventos/route.ts POST": "canConfigure(session.role)",
  "team/route.ts POST": 'session.role !== "owner"',
  // fork: 102 — el profesional vinculado también puede cambiar SU horario.
  "agenda-pro/professionals/[id]/hours/route.ts PUT": "canConfigure(session.role) ||",
};

/** GET que exponen secretos y por eso también exigen configurar. */
const LECTURAS_PROTEGIDAS = ["webhook/route.ts"];

/**
 * Rutas de `settings/` se nombran sin prefijo (como antes de la fork 102) para
 * no reescribir las excepciones; las demás llevan su carpeta.
 */
function nombreRel(p: string): string {
  const rel = relative(API, p).split("\\").join("/");
  return rel.startsWith("settings/") ? rel.slice("settings/".length) : rel;
}

function rutas(dir: string): string[] {
  return readdirSync(dir).flatMap((nombre) => {
    const p = join(dir, nombre);
    if (statSync(p).isDirectory()) return rutas(p);
    return nombre === "route.ts" ? [p] : [];
  });
}

type Handler = { metodo: string; envoltorio: string };

function handlers(codigo: string): Handler[] {
  const re = /export const (GET|POST|PUT|PATCH|DELETE)\s*=\s*([A-Za-z]+)\(/g;
  return [...codigo.matchAll(re)].map((m) => ({ metodo: m[1]!, envoltorio: m[2]! }));
}

function excepcion(rel: string, metodo: string): string | undefined {
  for (const [clave, prueba] of Object.entries(CON_CHEQUEO_INTERNO)) {
    const [archivo, metodos] = clave.split(" ");
    if (archivo === rel && metodos!.split("|").includes(metodo)) return prueba;
  }
  return undefined;
}

const archivos = RAICES.flatMap((r) => rutas(join(API, r))).map((p) => ({
  rel: nombreRel(p),
  codigo: readFileSync(p, "utf8"),
}));

describe("permisos de Ajustes", () => {
  it("encuentra las rutas de Ajustes", () => {
    expect(archivos.length).toBeGreaterThan(20);
  });

  it("vigila también la agenda y el catálogo multiprofesional (fork 102)", () => {
    const rels = archivos.map((a) => a.rel);
    expect(rels).toContain("calendar/settings/route.ts");
    expect(rels.filter((r) => r.startsWith("agenda-pro/")).length).toBeGreaterThanOrEqual(8);
  });

  for (const { rel, codigo } of archivos) {
    for (const { metodo, envoltorio } of handlers(codigo)) {
      if (metodo === "GET" && !LECTURAS_PROTEGIDAS.includes(rel)) continue;

      it(`${rel} ${metodo} exige poder configurar`, () => {
        if (ENVOLTORIOS_SEGUROS.includes(envoltorio)) return;
        const prueba = excepcion(rel, metodo);
        expect(
          prueba,
          `${rel} ${metodo} usa ${envoltorio} sin chequeo de rol: usa withConfigAuth o agrégalo a CON_CHEQUEO_INTERNO con su prueba`
        ).toBeDefined();
        expect(codigo).toContain(prueba);
      });
    }
  }
});

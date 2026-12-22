# Fork de Vocero · reglas de trabajo

Este repositorio (`yesid1010/vocero-crm`) es un fork de [kevinrivm/vocero-crm](https://github.com/kevinrivm/vocero-crm) (licencia MIT).
Se mantiene sincronizado con el original **hasta la Fase 5** del plan de trabajo; desde ahí el producto es propio.

## Remotos

| Remoto | Apunta a | Uso |
|---|---|---|
| `origin` | yesid1010/vocero-crm | push de tu trabajo |
| `upstream` | kevinrivm/vocero-crm | traer versiones del autor |

## Traer una versión del autor

```bash
git checkout main
git fetch upstream
git merge upstream/main        # resolver conflictos si los hay
pnpm install && pnpm typecheck && pnpm lint && pnpm test
git push origin main
```

Hacerlo al menos una vez al mes y siempre que el autor publique un arreglo de seguridad (revisar su CHANGELOG).

## Dónde va el código propio

Para que traer versiones del autor no genere conflictos:

- **Lógica nueva** en módulos propios: `src/server/<modulo-nuevo>/` (por ejemplo `agenda-pro`, `recordatorios`, `caja`).
- **Rutas nuevas** en carpetas propias bajo `src/app/api/`.
- **Tablas nuevas** al final de `src/lib/db/schema.ts`, en un bloque marcado `// --- fork ---`.
- **Archivos del núcleo**: solo cambios mínimos y comentados con `// fork:` explicando por qué.
- **Specs** en `specs/1NN-nombre/` (del 100 en adelante, para no chocar con la numeración del autor).
- **CI propia** en workflows aparte (`seguridad.yml`), sin editar `ci.yml` del autor.

## Ajustes locales que no se versionan

`docker-compose.dev.local.yml` (puerto 55432 en este Mac) está en `.git/info/exclude`. Arrancar Postgres así:

```bash
docker compose -f docker-compose.dev.yml -f docker-compose.dev.local.yml up -d postgres
```

## Pruebas contra Postgres real

Las restricciones de la base (anti-choques, FKs entre organizaciones) solo se
prueban con Postgres de verdad. Van aparte de `pnpm test` y usan una base de
PRUEBA, nunca la de desarrollo con datos:

```bash
docker compose -f docker-compose.dev.yml -f docker-compose.dev.local.yml exec postgres \
  psql -U postgres -c "create database vocero_test"   # solo la primera vez
DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55432/vocero_test pnpm db:migrate
TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55432/vocero_test pnpm test:db
```

Correrlas antes de cada PR que toque `src/lib/db/schema.ts` o `drizzle/`.

## Ramas y PR

- `main` protegida: solo entra por pull request (sin CI de pago: el hook `pre-push` local es la compuerta).
- Una rama por tarea del plan: `f1-02-permisos-ajustes`, `f2-04-exclusion-reservas`, etc.
- Cada PR cumple la Definition of Done del plan de trabajo.

## Operación y clientes

- Servidor de clínicas (despliegue, copias, monitoreo): [operacion.md](operacion.md) · scripts en `ops/` · pruebas `pnpm test:ops`.
- Incorporar un consultorio paso a paso: [manual-incorporacion.md](manual-incorporacion.md).

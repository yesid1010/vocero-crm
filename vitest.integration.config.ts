import { defineConfig } from "vitest/config";
import path from "node:path";

/**
 * fork: pruebas de integración contra Postgres REAL (restricciones, FKs,
 * concurrencia). Separadas de `pnpm test` para que la suite normal no
 * necesite base. Corren con `pnpm test:db` y exigen TEST_DATABASE_URL
 * apuntando a una base ya migrada (`pnpm db:migrate`). NUNCA a producción:
 * cada archivo crea organizaciones de prueba y las borra al terminar.
 */
export default defineConfig({
  test: {
    include: ["tests/integration/**/*.test.ts"],
    setupFiles: ["tests/integration/setup.ts"],
    environment: "node",
    // Las pruebas de concurrencia abren varias conexiones: sin paralelismo
    // entre archivos para que no se pisen los pools.
    fileParallelism: false,
    testTimeout: 20_000,
  },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "src"),
    },
  },
});

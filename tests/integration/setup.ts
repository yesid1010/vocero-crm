/**
 * fork: entorno mínimo para que el código de la app (getDb → getEnv) arranque
 * dentro de las pruebas de integración. La base es SIEMPRE TEST_DATABASE_URL:
 * se pisa DATABASE_URL para que ninguna prueba toque la base de desarrollo.
 * Los demás valores son de relleno; nada de esto sale de la máquina.
 */
const url = process.env.TEST_DATABASE_URL;
if (url) process.env.DATABASE_URL = url;
process.env.APP_BASE_URL ??= "http://localhost:3000";
process.env.BETTER_AUTH_SECRET ??= "prueba-integracion-0123456789";
process.env.ENCRYPTION_KEY ??= Buffer.alloc(32, 7).toString("base64");
process.env.META_WEBHOOK_VERIFY_TOKEN ??= "prueba-integracion";

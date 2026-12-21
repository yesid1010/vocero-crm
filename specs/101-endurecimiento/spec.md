# Especificación: endurecimiento de seguridad

**Tarea(s) del plan**: F1-05, F1-06, F1-07, F1-08, F1-09
**Estado**: aprobada
**Bandera**: ninguna (variables opcionales `SETUP_TOKEN` y `TRUSTED_PROXY_HOPS`)

## Contexto

Hallazgos de la revisión de seguridad de Vocero 2.14.x, además del de permisos (spec 100):

1. `clientIp()` tomaba el primer valor de `X-Forwarded-For`, que escribe el cliente: falseándolo se evadía el límite de intentos de login y de `/api/bot/*`.
2. El registro queda abierto hasta que existe la primera organización: cualquiera que encuentre una instalación recién desplegada podía quedarse como propietario.
3. Un `.env` copiado de `.env.example` arrancaba con secretos públicos (`BETTER_AUTH_SECRET=REEMPLAZA_…` pasa la validación de longitud).
4. Sin `META_APP_SECRET` los webhooks no verifican firma, y nada lo advertía.
5. No había cabeceras de seguridad (clickjacking, sniffing, HSTS).

## Reglas

| Regla | Detalle |
|---|---|
| IP para limitar | El salto que añadió el proxy de confianza más externo: `xff[len - TRUSTED_PROXY_HOPS]`. Por defecto 1 (Caddy o Traefik). |
| Primer registro | Con `SETUP_TOKEN`, el registro público mientras no hay organizaciones exige la cabecera `x-setup-token` (comparación en tiempo constante). La página de registro tiene el campo «Código de instalación». |
| Secretos de ejemplo | Cualquier variable del esquema con `REEMPLAZA_` falla al arrancar y en `pnpm doctor`, con el arreglo (`pnpm init-env`). |
| Doctor | Sección «Seguridad»: aviso en producción si faltan `META_APP_SECRET` o `SETUP_TOKEN`. |
| Cabeceras | `nosniff`, `X-Frame-Options: SAMEORIGIN`, `frame-ancestors 'self'`, `Referrer-Policy`, HSTS de un año y `Permissions-Policy` (micrófono solo para la app). |

## Pruebas

- IP: un XFF falseado no cambia la IP contada; 1 y 2 proxies; menos saltos que proxies; valores inválidos de `TRUSTED_PROXY_HOPS`.
- Código de instalación: sin variable no pide nada; con variable exige, rechaza el equivocado, acepta el correcto; con organización existente no aplica.
- Entorno: el `.env.example` tal cual no arranca; cada secreto de ejemplo se rechaza con su arreglo.
- Doctor y cabeceras: avisos en producción, `skip` en desarrollo; cada cabecera presente.
- Build: `routes-manifest.json` incluye las 6 cabeceras.

## Fuera de alcance

- CSP completa (requiere inventariar scripts en línea y el SDK de Meta).
- Aviso en el panel web de las faltas de configuración (solo `pnpm doctor` por ahora).

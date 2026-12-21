# Especificación: permisos de configuración en Ajustes

**Tarea(s) del plan**: F1-01, F1-02, F1-03, F1-04
**Estado**: aprobada
**Bandera**: ninguna (corrección de seguridad, siempre activa)

## Contexto

En Vocero 2.14.x las rutas de `src/app/api/settings/*` usan `withAuth`, que solo
comprueba que haya sesión. La pantalla oculta Ajustes a un `member`, pero la API
no lo bloquea: un miembro del equipo puede desconectar el número de WhatsApp,
cambiar la llave y la `baseUrl` del proveedor de IA (y con ello enviar el
contexto de las conversaciones a otro servidor), o leer el token del webhook.

## Historias de usuario

### Historia 1 · Solo quien configura cambia la configuración (P1)

Como propietario, quiero que solo yo o un administrador podamos cambiar
conexiones, llaves e integraciones, para que una cuenta de equipo comprometida
o malintencionada no pueda tomar el control del negocio.

**Escenarios de aceptación**

1. Dado un `member`, cuando hace PUT, POST o DELETE en cualquier ruta de Ajustes,
   entonces recibe 403 `forbidden` y nada cambia.
2. Dado un `owner` o `admin`, cuando hace la misma petición, entonces funciona igual que antes.
3. Dado un `member`, cuando pide `GET /api/settings/webhook`, entonces recibe 403 (la URL
   lleva el segmento secreto y el verify token permite firmar como Meta).
4. Sin sesión, cualquier ruta responde 401 como antes.

## Reglas

| Regla | Detalle |
|---|---|
| Quién configura | `canConfigure(role)`: `owner` o `admin` |
| Escrituras | Todo POST, PUT, PATCH y DELETE de Ajustes usa `withConfigAuth`, `withApiSettingsAuth` o un chequeo de rol interno probado |
| Lecturas | Los GET siguen abiertos a la sesión, salvo los que exponen secretos (`webhook`) |

## Pruebas requeridas

- Unitarias de `withConfigAuth`: owner y admin pasan; member, rol vacío y desconocido reciben 403 sin ejecutar el handler; sin sesión 401.
- Comportamiento sobre rutas reales con un member: WhatsApp, IA, CAPI, canales y webhook responden 403.
- Regresión global: recorre todas las rutas de Ajustes y falla si un handler de escritura queda solo con `withAuth`.

## Fuera de alcance

- Permisos por cargo (Fase 6).
- Proponer el arreglo al repositorio del autor (F1-11, PR aparte).

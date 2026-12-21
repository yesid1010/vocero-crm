# Operación del servidor de clínicas (fork, F4-03 a F4-05)

Un VPS con todas las clínicas. Cada clínica tiene lo suyo: CRM, Nea, base de
datos y adjuntos, aislados en su propio proyecto de Docker. Un Caddy
compartido le pone HTTPS a cada una en `https://<slug>.<tu dominio>`.

Los scripts están en `ops/`. Se prueban sin Docker con `pnpm test:ops`
(alta, copia cifrada, restauración real contra Postgres y alertas por
correo).

## Qué necesitas antes

| Qué | Para qué | Costo aproximado |
|---|---|---|
| VPS con Ubuntu 24.04, 2 vCPU y 4 GB de RAM (Hetzner CX22, Contabo, DigitalOcean) | Las clínicas | USD 5–12/mes |
| Un dominio y acceso a su DNS | `*.clinicas.tudominio.co` | USD 10–15/año |
| Cuenta de Backblaze B2, con un bucket privado y una llave solo para ese bucket | Las copias | ~USD 6 por TB al mes; pocas clínicas son centavos |
| Gmail con verificación en 2 pasos y una «contraseña de aplicación» | Las alertas por correo | Gratis |
| Cuenta de UptimeRobot | Avisar si se cae el servidor entero | Gratis (50 monitores) |
| `age` en TU computador (`brew install age` / `apt install age`) | La llave que descifra las copias | Gratis |

Cuántas clínicas caben: cada una gasta del orden de 0,6–1 GB de RAM (CRM,
Nea y Postgres). Es una estimación: mídelo con `docker stats` en tus primeras
clínicas. Cuenta con unas 3 clínicas en 4 GB y unas 7 en 8 GB, dejando margen.

## 1. La llave de las copias (en TU computador, una vez)

```bash
age-keygen -o clave-copias-vocero.txt
```

Esto imprime la llave **pública** (`age1…`), que va en el servidor. El
archivo guarda la **privada**: súbela a tu gestor de contraseñas, guarda una
copia impresa y **nunca la dejes en el servidor**. Sin ella no hay forma de
restaurar; si alguien entra al servidor, no puede leer las copias.

## 2. Preparar el servidor (una vez)

En el DNS, crea un registro A comodín `*.clinicas.tudominio.co` que apunte a
la IP del VPS. Después, en el VPS, como root:

```bash
git clone https://github.com/yesid1010/vocero-crm.git /srv/vocero/codigo/vocero-crm
install -m 600 /srv/vocero/codigo/vocero-crm/ops/ops.env.example /srv/vocero/ops.env
nano /srv/vocero/ops.env        # completa todos los REEMPLAZA_ (la guía va dentro)
/srv/vocero/codigo/vocero-crm/ops/preparar-servidor.sh
```

El script deja todo esto hecho:

- Docker, age y rclone instalados.
- El firewall abierto solo en los puertos 22, 80 y 443.
- Las imágenes del CRM y de Nea construidas desde tus forks.
- El Caddy compartido corriendo.
- Dos tareas programadas: la copia de todas las clínicas a las 3:00 a. m. y la vigilancia cada 5 minutos.

Al final te manda un correo de prueba. Si no te llega, revisa los `SMTP_*`.

## 3. Dar de alta una clínica

```bash
sudo /srv/vocero/codigo/vocero-crm/ops/nueva-clinica.sh sonrisas "Clínica Sonrisas"
```

El script hace esto:

- Crea `/srv/vocero/clinicas/sonrisas/` con su `.env` (permisos 600). Los secretos son aleatorios y no se repiten entre clínicas.
- Enciende `AGENDA`, `AGENDA_PRO` y `RECORDATORIOS`.
- Levanta la clínica y espera a que el CRM conteste.
- Le da HTTPS.
- Imprime la URL del webhook de Meta y lo que falta configurar.

Lo que sigue está en [manual-incorporacion.md](manual-incorporacion.md).

## 4. Actualizar

```bash
sudo /srv/vocero/codigo/vocero-crm/ops/actualizar.sh
```

El script hace esto:

- Baja la rama `main` de los dos forks y construye las imágenes. Las etiqueta con el commit y como `actual`; la versión que estaba queda como `anterior`.
- Reinicia cada clínica. Las migraciones de la base corren solas al arrancar.
- Comprueba que cada clínica conteste.

Si alguna no contesta, se detiene y te avisa por correo. Para volver a la
versión anterior:

```bash
sudo /srv/vocero/codigo/vocero-crm/ops/actualizar.sh --volver
```

Antes de una actualización grande, saca una copia a mano con `ops/copia.sh`.

## 5. Copias de seguridad (F4-04)

**Qué se copia:**

- Cada clínica: la base completa (`pg_dump`) y `/data` (adjuntos, logo e icono), con un `sha256` de cada pieza.
- El paquete se cifra con age **antes** de salir del servidor y se sube a
  `b2:<bucket>/<slug>/<slug>-AAAAMMDD-HHMMSS.tar.age`.

**Cuándo:** todos los días a las 3:00 a. m. Para sacar una a mano:
`sudo ops/copia.sh sonrisas`.

**Retención:** se borran las de más de `RETENCION_DIAS` (30 por defecto).

**Si falla:** te llega un correo, y `vigilar.sh` avisa si una clínica lleva
más de 26 h sin copia.

### Simulacro mensual (obligatorio)

El primer lunes de cada mes:

1. Copia la llave privada al servidor de forma temporal.
2. Prueba la última copia de cada clínica, sin tocarla:

   ```bash
   sudo ops/restaurar.sh sonrisas --identidad /root/clave.txt --verificar
   ```

   Esto restaura la copia en un Postgres temporal y comprueba su integridad: el
   sha256, que sea de esa clínica y el conteo de organizaciones, contactos,
   conversaciones, mensajes y citas. Al terminar, borra el Postgres temporal.

3. Borra la llave del servidor: `shred -u /root/clave.txt`.
4. Anota la fecha y el resultado en tu bitácora.

### Restaurar de verdad

Solo si se perdió algo:

```bash
sudo ops/restaurar.sh sonrisas --identidad /root/clave.txt                  # la más reciente
sudo ops/restaurar.sh sonrisas --identidad /root/clave.txt --archivo sonrisas-20270105-080000.tar.age
```

Para confirmar, te pide escribir el slug. Después hace esto:

- Saca una copia de lo que hay ahora.
- Detiene el CRM y Nea.
- Reemplaza la base y los adjuntos.
- Vuelve a encender el CRM y Nea.

**Si se perdió el servidor entero:**

1. Prepara un VPS nuevo (paso 2).
2. Da de alta la clínica con el mismo slug (paso 3).
3. Copia el `.env` viejo **si lo tienes**. Las llaves cifradas de la base dependen de `ENCRYPTION_KEY`.
4. Restaura la copia.

Por eso conviene guardar también el `.env` de cada clínica en tu gestor de
contraseñas.

## 6. Monitoreo (F4-05)

**En el servidor, `ops/vigilar.sh`** corre cada 5 minutos y revisa cada clínica:

- `/api/health` contesta `{"ok":true}`.
- La cola de webhooks de Meta: avisa si hay webhooks agotados, o si quedan más de 20 pendientes dos revisiones seguidas.
- Que la última copia buena no tenga más de 26 h.

Manda el correo **solo cuando algo cambia**: «ALERTA» cuando falla y
«Recuperado» cuando vuelve. Una caída de horas no te llena el buzón. El
registro queda en `/var/log/vocero-vigilar.log`.

### Si se cae el servidor entero

Si el servidor cae, `vigilar.sh` no corre y no puede avisar. Para eso hay
que crear un monitor externo en UptimeRobot, uno por clínica:

1. *Add New Monitor*, tipo **Keyword**.
2. URL: `https://sonrisas.clinicas.tudominio.co/api/health`.
3. Keyword `"ok":true`, en modo «alert when keyword not exists».
4. Intervalo de 5 minutos.
5. Alert contact: tu correo. Si instalas la app de UptimeRobot, también te llega al celular.

Para probarlo: `sudo docker compose --project-name vocero-sonrisas stop app`.
En 5 a 10 minutos te llegan los dos correos (el de `vigilar.sh` y el de
UptimeRobot). Después vuelve a encenderla con `start app`.

## Seguridad

- `ops.env` y el `.env` de cada clínica tienen permisos 600 y nunca van al repositorio.
- La llave privada de age nunca queda en el servidor.
- Entra por SSH con llave, no con contraseña (`PasswordAuthentication no` en `/etc/ssh/sshd_config`).
- Cada clínica tiene sus propios secretos y su propia base: una filtración de una no abre las demás.

#!/usr/bin/env bash
# fork: 104 — F4-03. Prepara un VPS Ubuntu 24.04 limpio (una sola vez, como root):
#
#   git clone https://github.com/yesid1010/vocero-crm.git /srv/vocero/codigo/vocero-crm
#   install -m 600 /srv/vocero/codigo/vocero-crm/ops/ops.env.example /srv/vocero/ops.env
#   nano /srv/vocero/ops.env            # completa los REEMPLAZA_
#   /srv/vocero/codigo/vocero-crm/ops/preparar-servidor.sh
#
# Instala Docker, age y rclone; cierra el firewall (solo 22, 80 y 443);
# construye las imágenes del fork (CRM y Nea); levanta el Caddy compartido; y
# programa la copia diaria (3:00 a. m.) y la vigilancia (cada 5 minutos).
# Se puede volver a correr: no rompe lo que ya está.
# shellcheck source=ops/lib.sh
. "$(dirname "$0")/lib.sh"

[[ "$(id -u)" == "0" ]] || die "Córrelo como root (sudo)"
cargar_ops_env

log "Paquetes…"
apt-get update -q
DEBIAN_FRONTEND=noninteractive apt-get install -y -q docker.io docker-compose-v2 docker-buildx age rclone git curl cron ufw openssl
systemctl enable --now docker cron

log "Firewall: 22, 80 y 443…"
ufw allow 22/tcp >/dev/null
ufw allow 80/tcp >/dev/null
ufw allow 443/tcp >/dev/null
ufw --force enable >/dev/null

mkdir -p "$CLINICAS_DIR" "$ESTADO_DIR" "$VOCERO_RAIZ/servidor/clinicas" "$VOCERO_RAIZ/codigo"
chmod 700 "$VOCERO_RAIZ"
docker network inspect vocero_proxy >/dev/null 2>&1 || docker network create vocero_proxy >/dev/null
cp "$OPS_DIR/servidor/docker-compose.yml" "$OPS_DIR/servidor/Caddyfile" "$VOCERO_RAIZ/servidor/"

log "Imágenes del fork…"
"$OPS_DIR/actualizar.sh" --solo-imagenes

log "Caddy…"
docker compose --project-name vocero-servidor --project-directory "$VOCERO_RAIZ/servidor" \
  -f "$VOCERO_RAIZ/servidor/docker-compose.yml" --env-file "$VOCERO_RAIZ/ops.env" up -d

log "Tareas programadas…"
cat >/etc/cron.d/vocero <<CRON
# fork: 104 — copias diarias y vigilancia de las clínicas
SHELL=/bin/bash
PATH=/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin
0 3 * * * root $OPS_DIR/copia.sh >>/var/log/vocero-copias.log 2>&1
*/5 * * * * root $OPS_DIR/vigilar.sh >>/var/log/vocero-vigilar.log 2>&1
CRON
chmod 644 /etc/cron.d/vocero

log "Prueba del correo de alertas…"
enviar_correo "Vocero: servidor listo" "El servidor $(hostname) quedó listo. Si te llegó este correo, las alertas funcionan." \
  || log "AVISO: el correo de prueba no salió — revisa SMTP_* en ops.env"

cat <<FIN

✓ Servidor listo. Siguiente: sudo $OPS_DIR/nueva-clinica.sh <slug> "Nombre de la clínica"
  Y crea el monitor externo (UptimeRobot) — docs/operacion.md, «Si se cae el servidor entero».
FIN

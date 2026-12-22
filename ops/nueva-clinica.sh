#!/usr/bin/env bash
# fork: 104 — F4-03. Da de alta una clínica en el servidor:
#   sudo ops/nueva-clinica.sh <slug> ["Nombre de la clínica"]
#
# Crea /srv/vocero/clinicas/<slug>/ con su .env (secretos aleatorios, nunca
# repetidos entre clínicas), levanta CRM + Nea + Postgres, le da HTTPS en
# https://<slug>.<DOMINIO_BASE> y deja impreso lo que falta (crear la cuenta,
# el webhook de Meta). No pisa una clínica que ya existe.
# shellcheck source=ops/lib.sh
. "$(dirname "$0")/lib.sh"

slug="${1:-}"; nombre="${2:-$slug}"
[[ -n "$slug" ]] || die "Uso: $0 <slug> [\"Nombre de la clínica\"]"
cargar_ops_env
dir="$(dir_clinica "$slug")"
[[ ! -e "$dir" ]] || die "La clínica «$slug» ya existe en $dir"
host="$slug.$DOMINIO_BASE"

aleatorio_hex() { openssl rand -hex "$1"; }
aleatorio_b64() { openssl rand -base64 "$1" | tr -d '\n'; }

mkdir -p "$dir"
umask 077
pg_pass="$(aleatorio_hex 24)"
verify="$(aleatorio_hex 24)"
cat >"$dir/.env" <<ENV
# Clínica: $nombre — generado por ops/nueva-clinica.sh el $(date -I). NO compartir.
SLUG=$slug
APP_BASE_URL=https://$host
DOMAIN=$host
POSTGRES_PASSWORD=$pg_pass
BETTER_AUTH_SECRET=$(aleatorio_b64 32)
ENCRYPTION_KEY=$(aleatorio_b64 32)
META_WEBHOOK_VERIFY_TOKEN=$verify
META_GRAPH_API_VERSION=v25.0
BOT_API_KEY=$(aleatorio_hex 32)
AGENDA=on
AGENDA_PRO=on
RECORDATORIOS=on
# Mientras pruebas, solo le contesta a estos números (separados por coma). Vacía = a todos.
ALLOWED_WA_IDS=
ENV
cp "$OPS_DIR/plantilla/docker-compose.yml" "$dir/docker-compose.yml"
chmod 600 "$dir/.env"

caddy_snippet="$VOCERO_RAIZ/servidor/clinicas/$slug.caddy"
mkdir -p "$(dirname "$caddy_snippet")"
cat >"$caddy_snippet" <<CADDY
$host {
	reverse_proxy $slug-app:3000 {
		flush_interval -1
	}
	encode gzip
}
CADDY

if [[ -n "$MODO_PRUEBA" ]]; then
  log "Modo prueba: no levanto contenedores"
else
  log "Levantando $slug…"
  compose_clinica "$slug" up -d
  log "Esperando a que el CRM conteste (migraciones del primer arranque)…"
  listo=""
  for _ in $(seq 1 60); do
    if compose_clinica "$slug" exec -T app wget -qO- http://127.0.0.1:3000/api/health 2>/dev/null | grep -q '"ok":true'; then
      listo=1; break
    fi
    sleep 5
  done
  [[ -n "$listo" ]] || die "El CRM de $slug no contestó en 5 minutos: revisa «docker compose logs app»"
  docker compose --project-directory "$VOCERO_RAIZ/servidor" -f "$VOCERO_RAIZ/servidor/docker-compose.yml" \
    --env-file "$VOCERO_RAIZ/ops.env" exec -T caddy caddy reload --config /etc/caddy/Caddyfile
fi

cat <<FIN

✓ Clínica «$nombre» lista en https://$host

Falta (en este orden — manual: docs/manual-incorporacion.md):
  1. Abre https://$host y crea la cuenta del dueño (la primera cuenta crea la organización;
     después el registro se cierra solo).
  2. Agente → «Cargar kit odontológico» con el teléfono de urgencias.
  3. Ajustes → WhatsApp: conecta el número del consultorio.
     Webhook de Meta: https://$host/api/webhooks/wa/$verify  (token de verificación: $verify)
  4. Ajustes → IA: proveedor y llave. Luego enciende el agente.
FIN

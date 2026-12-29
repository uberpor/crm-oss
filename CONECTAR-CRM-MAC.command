#!/bin/zsh
# Conecta el CRM de OSS Consulting a Claude Code con TU clave personal.
# La clave se crea en el CRM: Ajustes → Claude Code → Crear clave. Se pega acá, nunca en el chat.
# Guarda la clave en .mcp.json de ESTA carpeta (sin tocar otros conectores que ya tengas).
set -eu
cd "${0:A:h}"
URL="SIN-PUBLICAR"
if [ "$URL" = "SIN-PUBLICAR" ]; then
  echo "Este CRM todavía no está publicado."
  read -r "?Presiona Enter para cerrar."
  exit 1
fi

echo ""
echo "Conectar el CRM de OSS Consulting a Claude Code"
echo "1. Entra al CRM → Ajustes → Claude Code → Crear clave y cópiala."
echo "2. Pégala acá (no se ve mientras la pegas) y presiona Enter."
echo ""
read -rs "CLAVE?Clave: "
echo ""
# Toma la clave aunque al pegar vengan espacios, comillas u otros caracteres alrededor.
CLAVE="$(printf '%s' "$CLAVE" | grep -oE 'crmoss_[0-9a-f]{64}' | head -1 || true)"
if [ -z "$CLAVE" ]; then
  echo "No encontré una clave del CRM en lo que pegaste (empieza con crmoss_)."
  echo "En el CRM: Ajustes → Claude Code → Crear clave → botón «Copiar clave», y vuelve a abrir este archivo."
  read -r "?Presiona Enter para cerrar."
  exit 1
fi

echo "Probando la clave..."
RESP="$(curl -sS -m 30 -X POST "$URL" -H "Authorization: Bearer $CLAVE" -H 'content-type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"crm_quien_soy","arguments":{}}}' || true)"
if ! printf '%s' "$RESP" | grep -q 'hoy_lima'; then
  if [ -z "$RESP" ]; then echo "No pude comunicarme con el CRM. Revisa tu internet y vuelve a intentar."
  else echo "El CRM no aceptó la clave (puede estar vencida o revocada). Crea otra en el CRM y vuelve a intentar."; fi
  read -r "?Presiona Enter para cerrar."
  exit 1
fi

umask 077
CRM_URL="$URL" CRM_CLAVE="$CLAVE" /usr/bin/python3 - <<'PY'
import json, os
ruta = '.mcp.json'
datos = {}
if os.path.exists(ruta):
    try:
        with open(ruta) as f:
            datos = json.load(f)
    except Exception:
        os.replace(ruta, ruta + '.respaldo')
        datos = {}
datos.setdefault('mcpServers', {})['crm-oss'] = {
    'type': 'http',
    'url': os.environ['CRM_URL'],
    'headers': {'Authorization': 'Bearer ' + os.environ['CRM_CLAVE']},
}
with open(ruta, 'w') as f:
    json.dump(datos, f, indent=2)
    f.write('\n')
PY
chmod 600 .mcp.json
unset CLAVE RESP

echo ""
echo "═══════════════════════════════════════════════════════"
echo " CRM conectado. Abre Claude Code en esta carpeta; la"
echo " primera vez acepta el conector «crm-oss»."
echo " No compartas esta carpeta: .mcp.json tiene tu clave."
echo "═══════════════════════════════════════════════════════"
read -r "?Presiona Enter para cerrar."

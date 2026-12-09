#!/usr/bin/env bash
set -euo pipefail

KEYSTORE_FILE="${1:-vora-tv-os-release.jks}"
KEY_ALIAS="${2:-voratv}"

if [ -f "$KEYSTORE_FILE" ]; then
  echo "El archivo $KEYSTORE_FILE ya existe. Elimínalo o indica otro nombre para no sobrescribir tu llave persistente."
  exit 1
fi

echo "Generando keystore persistente para Vora TV OS ($KEYSTORE_FILE)..."
read -rsp "Contraseña del keystore (mínimo 6 caracteres, ANDROID_KEYSTORE_PASSWORD): " STORE_PASS
echo
if [ "${#STORE_PASS}" -lt 6 ]; then
  echo "Error: La contraseña del keystore debe tener al menos 6 caracteres."
  exit 1
fi

read -rsp "Contraseña de la llave (Enter para usar la misma, ANDROID_KEY_PASSWORD): " KEY_PASS
echo
if [ -z "$KEY_PASS" ]; then
  KEY_PASS="$STORE_PASS"
fi
if [ "${#KEY_PASS}" -lt 6 ]; then
  echo "Error: La contraseña de la llave debe tener al menos 6 caracteres."
  exit 1
fi

keytool -genkeypair \
  -v \
  -keystore "$KEYSTORE_FILE" \
  -alias "$KEY_ALIAS" \
  -keyalg RSA \
  -keysize 2048 \
  -validity 10000 \
  -storepass "$STORE_PASS" \
  -keypass "$KEY_PASS" \
  -dname "CN=Vora TV OS, OU=TV, O=Vora, L=Local, ST=Local, C=ES"

echo ""
echo "=== HUELLA SHA-256 DEL CERTIFICADO (consérvala para verificar actualizaciones) ==="
keytool -list -v -keystore "$KEYSTORE_FILE" -alias "$KEY_ALIAS" -storepass "$STORE_PASS" | grep -i "SHA256:" || true

echo ""
echo "=== CONFIGURA ESTOS 4 SECRETS EN GITHUB (Settings > Secrets and variables > Actions) ==="
echo "ANDROID_KEY_ALIAS         = $KEY_ALIAS"
echo "ANDROID_KEYSTORE_PASSWORD = (la contraseña que ingresaste)"
echo "ANDROID_KEY_PASSWORD      = (la contraseña de llave que ingresaste)"
echo "ANDROID_KEYSTORE_BASE64   ="
base64 -w 0 "$KEYSTORE_FILE" 2>/dev/null || base64 -i "$KEYSTORE_FILE" | tr -d '\n'
echo ""
echo ""
echo "Guarda $KEYSTORE_FILE en un lugar seguro (NO lo subas al repositorio Git)."

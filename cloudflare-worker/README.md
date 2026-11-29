# Puente Remoto en Cloudflare Workers (Carga de listas a distancia)

Este Worker gratuito permite enviar listas M3U o credenciales Xtream desde cualquier país (ej. Bolivia → EE. UU.) usando el código QR de **EDU-IPTV PRO**.

## Despliegue en 3 minutos (100% gratis)

1. Crea una cuenta gratuita en https://dash.cloudflare.com
2. En esta carpeta (`cloudflare-worker/`), inicia sesión y crea el KV:
   ```powershell
   npx wrangler login
   npx wrangler kv namespace create RELAY_KV
   ```
3. Copia el `id` que te devuelva el comando y pégalo en `wrangler.toml`.
4. Publica el Worker:
   ```powershell
   npx wrangler deploy
   ```
5. Cloudflare te dará una URL como:
   `https://edu-iptv-relay.TU-USUARIO.workers.dev`
6. Pega esa URL en `DEFAULT_CLOUD_RELAY_URL` dentro de `www/js/core/remote.js` (o directamente dentro del modal en la pestaña **A Distancia**).

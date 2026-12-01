# Política de Privacidad — EDU-IPTV PRO

**Última actualización:** Noviembre de 2026

En **EDU-IPTV PRO** respetamos tu privacidad. Esta Política de Privacidad explica cómo maneja la aplicación tu información y qué datos se almacenan en tu dispositivo.

---

## 1. Datos que NO recopilamos ni almacenamos en la nube
* **EDU-IPTV PRO no crea cuentas de usuario ni almacena perfiles, listas o historiales de reproducción en bases de datos del desarrollador.**
* La aplicación **no contiene rastreadores de publicidad (Ads), analíticas de terceros ni telemetría remota**.
* Cuando usas la app en **Android TV, Móvil Android o Windows Desktop**, tus listas M3U y credenciales Xtream se conectan directamente desde tu dispositivo hacia los servidores que tú configures.

## 1.1 Uso opcional de servicios puente en Cloudflare (QR a Distancia y Versión Web)
* **Carga por QR a Distancia (opcional):** Si eliges generar un código QR a distancia, el texto que envíes desde el teléfono (URL M3U o credenciales Xtream) transita temporalmente por nuestro servicio puente en **Cloudflare Workers** (`edu-iptv-relay.eduvc71.workers.dev`) usando un código efímero de 6 caracteres. Ese dato expira automáticamente (máx. 5–10 minutos) y **se elimina inmediatamente** en el instante en que el TV lo descarga.
* **Versión Web / PWA (opcional):** En navegadores web (donde el navegador bloquea peticiones `http://` o sin cabeceras CORS), las consultas de listas/streams pueden pasar en tránsito por el proxy HTTPS de Cloudflare Workers sin almacenarse en disco ni en registros permanentes.

## 2. Datos almacenados localmente en tu dispositivo
Para funcionar correctamente, la aplicación guarda información **únicamente de forma local** en tu dispositivo:
* **Preferencias y perfil (`localStorage`):** Configuración del reproductor (motor, buffer, idioma, control parental/PIN), favoritos, progreso de reproducción ("Continuar viendo") y datos de conexión introducidos por ti.
* **Caché de catálogos (`IndexedDB`):** Listas de canales, categorías, películas y series descargadas desde tus fuentes para agilizar la carga.
* **Registros de diagnóstico (`logs` locales):** Archivo local de errores técnicos y de red (`app.log`, rotado automáticamente con límite de tamaño) dentro del almacenamiento privado de la app, usado solo para diagnóstico si decides consultarlo.

Puedes eliminar toda esta información en cualquier momento desde **Ajustes → Cerrar sesión** o borrando los datos de la aplicación desde los ajustes de Android.

## 3. Conexiones de Red y Servicios de Terceros
* La aplicación solicita permiso de Internet (`INTERNET`, `ACCESS_NETWORK_STATE`, `ACCESS_WIFI_STATE`) únicamente para conectarse directamente a los servidores IPTV, listas M3U o fuentes EPG que tú configures, así como para cargar imágenes/posters incluidos en dichas listas.
* Dichos servidores externos tienen sus propias políticas de privacidad y condiciones; el desarrollador de **EDU-IPTV PRO** no controla ni es responsable de las prácticas de privacidad de los proveedores externos a los que te conectes.

## 4. Privacidad de Menores
* La aplicación no está dirigida específicamente a menores de 13 años ni recopila conscientemente datos de menores. Incluye una función opcional de Control Parental por PIN gestionada localmente por el usuario.

## 5. Cambios en esta Política
* Podemos actualizar esta Política de Privacidad para reflejar mejoras técnicas o requisitos legales de Google Play. La versión vigente estará siempre disponible en la URL publicada en la ficha de Google Play Store.

## 6. Contacto
Si tienes preguntas sobre esta Política de Privacidad, contáctanos a través del correo electrónico de desarrollador publicado en la ficha de Google Play Store.

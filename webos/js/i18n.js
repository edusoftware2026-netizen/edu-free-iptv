(function (global) {
  'use strict';
  var dictionaries = {
    es: { language: 'Idioma', spanish: 'Español', english: 'Inglés', portuguese: 'Portugués', back: 'Atrás', settings: 'Ajustes', legal_title:'Aviso legal obligatorio', legal_intro:'EDU-IPTV PRO es un reproductor de listas M3U y paneles Xtream Codes proporcionados por el usuario.', legal_no_content:'NO incluye canales, listas, películas, series ni contenido audiovisual precargado, tampoco credenciales ni proveedores.', legal_responsibility:'El usuario declara ser responsable del origen, legalidad y derechos de cualquier fuente que agregue.', legal_no_affiliation:'No existe afiliación con Xtream Codes ni con proveedores IPTV.', legal_trial:'Prueba gratuita y privacidad del equipo', legal_contact:'Para desbloquear y activar la licencia de por vida, o para consultar o solicitar la eliminación de los datos de licencia, escribe a edusoftware2026@gmail.com o por WhatsApp al +591 63127007.', accept:'Aceptar', reject:'No aceptar', must_accept:'Debes aceptar para usar la aplicación.', connect_source:'Conectar fuente', m3u_tab:'Lista M3U', xtream_tab:'Xtream Codes', optional_name:'Nombre (opcional)', m3u_url:'URL de lista M3U', server_url:'Servidor (URL)', username:'Usuario', password:'Contraseña', connect:'Conectar', qr_mobile:'Cargar desde móvil (QR)', invalid_url:'URL inválida (http/https).', authenticating:'Autenticando...', loading:'Cargando...', invalid_channels:'La lista no contiene canales válidos.', fill_fields:'Completa servidor, usuario y contraseña.', server_protocol:'Servidor debe empezar por http:// o https://', loaded_channels:'Cargado: {count} canales' },
    en: { language: 'Language', spanish: 'Spanish', english: 'English', portuguese: 'Portuguese', back: 'Back', settings: 'Settings', legal_title:'Mandatory legal notice', legal_intro:'EDU-IPTV PRO is a player for M3U playlists and Xtream Codes panels provided by the user.', legal_no_content:'It does NOT include channels, playlists, movies, series, preloaded audiovisual content, credentials, or providers.', legal_responsibility:'The user is responsible for the origin, legality, and rights of every source they add.', legal_no_affiliation:'There is no affiliation with Xtream Codes or IPTV providers.', legal_trial:'Free trial and device privacy', legal_contact:'To unlock and activate the lifetime license, or to request information or deletion of license data, write to edusoftware2026@gmail.com or WhatsApp +591 63127007.', accept:'Accept', reject:'Decline', must_accept:'You must accept to use the application.' },
    pt: { language: 'Idioma', spanish: 'Espanhol', english: 'Inglês', portuguese: 'Português', back: 'Voltar', settings: 'Configurações', legal_title:'Aviso legal obrigatório', legal_intro:'EDU-IPTV PRO é um reprodutor de listas M3U e painéis Xtream Codes fornecidos pelo usuário.', legal_no_content:'NÃO inclui canais, listas, filmes, séries, conteúdo audiovisual pré-carregado, credenciais ou provedores.', legal_responsibility:'O usuário é responsável pela origem, legalidade e direitos de qualquer fonte adicionada.', legal_no_affiliation:'Não existe afiliação com Xtream Codes ou provedores de IPTV.', legal_trial:'Teste gratuito e privacidade do dispositivo', legal_contact:'Para desbloquear e ativar a licença vitalícia, ou solicitar informações ou exclusão dos dados da licença, escreva para edusoftware2026@gmail.com ou WhatsApp +591 63127007.', accept:'Aceitar', reject:'Não aceitar', must_accept:'Você deve aceitar para usar o aplicativo.' }
  };
  var textMap = {
    'Ajustes': ['Settings', 'Configurações'], 'Atrás': ['Back', 'Voltar'], 'Salir': ['Exit', 'Sair'],
    'Agregar lista': ['Add playlist', 'Adicionar lista'], 'Idioma': ['Language', 'Idioma'],
    'Actualizar Catálogo': ['Refresh catalog', 'Atualizar catálogo'], 'Cerrar': ['Close', 'Fechar'],
    'Cancelar': ['Cancel', 'Cancelar'], 'Aceptar': ['Accept', 'Aceitar'], 'Reintentar': ['Retry', 'Tentar novamente'],
    'Cargando': ['Loading', 'Carregando'], 'Cargando contenido': ['Loading content', 'Carregando conteúdo'],
    'Sin contenido.': ['No content.', 'Sem conteúdo.'], 'Sin categorías.': ['No categories.', 'Sem categorias.'],
    'Conectar': ['Connect', 'Conectar'], 'Guardar': ['Save', 'Guardar'], 'Eliminar': ['Delete', 'Excluir'],
    'Sí': ['Yes', 'Sim'], 'No': ['No', 'Não'], 'Activar': ['Activate', 'Ativar'],
    'Desconectar': ['Disconnect', 'Desconectar'], 'Política de Privacidad': ['Privacy Policy', 'Política de Privacidade'],
    'Términos de Uso': ['Terms of Use', 'Termos de Uso'], 'Conexión restablecida.': ['Connection restored.', 'Conexão restaurada.'],
    'Sin conexión a Internet.': ['No Internet connection.', 'Sem conexão com a Internet.']
    ,'Esperando lista desde el móvil...': ['Waiting for playlist from mobile...', 'Aguardando lista do celular...']
    ,'No se pudo dibujar el QR. Usa el código mostrado.': ['Could not draw the QR code. Use the code shown.', 'Não foi possível desenhar o QR. Use o código exibido.']
    ,'Pista de audio': ['Audio track', 'Faixa de áudio'], 'Subtítulos': ['Subtitles', 'Legendas']
    ,'No se pudo cargar la serie.': ['Could not load the series.', 'Não foi possível carregar a série.']
    ,'Conectar fuente': ['Connect source', 'Conectar fonte']
    ,'Prueba sin registrar: quedan ': ['Unregistered trial: ', 'Teste não registrado: ']
    ,' h de gracia. Conéctate a internet para activar la prueba de 15 días.': [' hours remaining. Connect to the internet to activate the 15-day trial.', ' horas restantes. Conecte-se Ã  internet para ativar o teste de 15 dias.']
    ,'Pega este enlace en el navegador del móvil: ': ['Paste this link into your mobile browser: ', 'Cole este link no navegador do celular: ']
  };
  var phraseMap = {
    'No se pudo': ['Could not', 'Não foi possível'], 'No hay': ['There are no', 'Não há'],
    'Sin contenido': ['No content', 'Sem conteúdo'], 'Cargando': ['Loading', 'Carregando'],
    'Descargando': ['Downloading', 'Baixando'], 'Guardar': ['Save', 'Salvar'],
    'Eliminar': ['Delete', 'Excluir'], 'Conectar': ['Connect', 'Conectar'],
    'Actualizar': ['Refresh', 'Atualizar'], 'Categorías': ['Categories', 'Categorias'],
    'Películas': ['Movies', 'Filmes'], 'Series': ['Series', 'Séries'], 'Canales': ['Channels', 'Canais'],
    'Lista': ['Playlist', 'Lista'], 'Fuente': ['Source', 'Fonte'], 'Error': ['Error', 'Erro'],
    'Prueba': ['Trial', 'Teste'], 'Licencia': ['License', 'Licença'], 'Activar': ['Activate', 'Ativar'],
    'Cerrar': ['Close', 'Fechar'], 'Cancelar': ['Cancel', 'Cancelar'], 'Aceptar': ['Accept', 'Aceitar'],
    'Volver': ['Back', 'Voltar'], 'Atrás': ['Back', 'Voltar'], 'Configuración': ['Settings', 'Configurações'],
    'Privacidad': ['Privacy', 'Privacidade'], 'Términos': ['Terms', 'Termos'], 'Internet': ['Internet', 'Internet']
  };
  var supported = ['es', 'en', 'pt'];
  Object.assign(dictionaries.en, {play_live_action:'Play live',play_action:'Play',go_back:'Back',category_heading:'Categories',connect_source:'Connect source',m3u_tab:'M3U playlist',xtream_tab:'Xtream Codes',optional_name:'Name (optional)',m3u_url:'M3U playlist URL',server_url:'Server (URL)',username:'Username',password:'Password',connect:'Connect',qr_mobile:'Load from mobile (QR)',invalid_url:'Invalid URL (http/https).',authenticating:'Authenticating...',loading:'Loading...',invalid_channels:'The playlist contains no valid channels.',fill_fields:'Complete server, username, and password.',server_protocol:'Server must start with http:// or https://',loaded_channels:'Loaded: {count} channels'});
  Object.assign(dictionaries.pt, {play_live_action:'Reproduzir ao vivo',play_action:'Reproduzir',go_back:'Voltar',category_heading:'Categorias',connect_source:'Conectar fonte',m3u_tab:'Lista M3U',xtream_tab:'Xtream Codes',optional_name:'Nome (opcional)',m3u_url:'URL da lista M3U',server_url:'Servidor (URL)',username:'Usuário',password:'Senha',connect:'Conectar',qr_mobile:'Carregar do celular (QR)',invalid_url:'URL inválida (http/https).',authenticating:'Autenticando...',loading:'Carregando...',invalid_channels:'A lista não contém canais válidos.',fill_fields:'Preencha servidor, usuário e senha.',server_protocol:'O servidor deve começar com http:// ou https://',loaded_channels:'Carregado: {count} canais'});
  Object.assign(dictionaries.es, {play_live_action:'Reproducir en vivo',play_action:'Reproducir',go_back:'Volver',category_heading:'Categorías',home:'Inicio',live:'Live',movies:'Películas',series:'Series',my_lists:'Mis listas',catalog:'Catálogo',catalog_pending:'Catálogo pendiente de cargar.',load_sections:'Cargar secciones',load_catalog:'Cargar catálogo',continue_watching:'Continuar viendo',live_tv:'TV en vivo',featured_movie:'Película destacada',play_now:'▶ Reproducir ahora',watch_live:'▶ Ver en vivo'});
  Object.assign(dictionaries.en, {home:'Home',live:'Live',movies:'Movies',series:'Series',my_lists:'My playlists',catalog:'Catalog',catalog_pending:'Catalog waiting to be loaded.',load_sections:'Load sections',load_catalog:'Load catalog',continue_watching:'Continue watching',live_tv:'Live TV',featured_movie:'Featured movie',play_now:'▶ Play now',watch_live:'▶ Watch live'});
  Object.assign(dictionaries.pt, {home:'Início',live:'Ao vivo',movies:'Filmes',series:'Séries',my_lists:'Minhas listas',catalog:'Catálogo',catalog_pending:'Catálogo aguardando carregamento.',load_sections:'Carregar seções',load_catalog:'Carregar catálogo',continue_watching:'Continuar assistindo',live_tv:'TV ao vivo',featured_movie:'Filme em destaque',play_now:'▶ Reproduzir agora',watch_live:'▶ Assistir ao vivo'});
  Object.assign(dictionaries.es, {choose_sections:'Elige qué secciones deseas cargar. Cada una se descarga y guarda por separado.',ready:'Listo',not_loaded:'Sin cargar',retry:'Reintentar',close:'Cerrar',section_not_loaded:'Sección sin cargar.',connect_valid_source:'Sin contenido. Conecta una fuente válida.',load_live:'Cargar TV Live',reload_live:'Recargar TV Live',load_movies:'Cargar películas',reload_movies:'Recargar películas',load_series:'Cargar Series',reload_series:'Recargar Series',live_channels:'canales Live',movies_count:'películas',series_count:'series'});
  Object.assign(dictionaries.en, {choose_sections:'Choose which sections to load. Each one is downloaded and saved separately.',ready:'Ready',not_loaded:'Not loaded',retry:'Retry',close:'Close',section_not_loaded:'Section not loaded.',connect_valid_source:'No content. Connect a valid source.',load_live:'Load Live TV',reload_live:'Reload Live TV',load_movies:'Load movies',reload_movies:'Reload movies',load_series:'Load series',reload_series:'Reload series',live_channels:'Live channels',movies_count:'movies',series_count:'series'});
  Object.assign(dictionaries.pt, {choose_sections:'Escolha quais seções deseja carregar. Cada uma é baixada e salva separadamente.',ready:'Pronto',not_loaded:'Não carregado',retry:'Tentar novamente',close:'Fechar',section_not_loaded:'Seção não carregada.',connect_valid_source:'Sem conteúdo. Conecte uma fonte válida.',load_live:'Carregar TV ao vivo',reload_live:'Recarregar TV ao vivo',load_movies:'Carregar filmes',reload_movies:'Recarregar filmes',load_series:'Carregar séries',reload_series:'Recarregar séries',live_channels:'canais ao vivo',movies_count:'filmes',series_count:'séries'});
  Object.assign(dictionaries.es, {settings_sub:'Personaliza la interfaz, el catálogo, la seguridad y la licencia de tu televisor.',ui_play:'Interfaz y reproducción',reduce_motion:'Reducir animaciones',enabled:'Activado',disabled:'Desactivado',buffer:'Buffer (s)',buffer_hint:'Margen de espera antes de reproducir (5 a 120 segundos).',catalog_lists:'Catálogo y listas',auto_catalog:'Actualización automática del catálogo al iniciar',my_iptv:'Mis listas IPTV',manage_lists:'Administrar Mis listas',qr_mobile_list:'Cargar lista por QR (móvil)',security_license:'Seguridad y licencia',parental_pin:'PIN parental (4-8 dígitos)',configure_pin:'Configurar PIN',lifetime:'Licencia de por vida',activate_license:'Activar licencia',license:'Licencia',view_license:'Ver licencia',legal_support:'Legal y soporte',privacy:'Política de Privacidad',terms:'Términos de Uso',session_exit:'Sesión y salida',wipe:'Cerrar sesión y borrar datos',exit_app:'Salir de la Aplicación'});
  Object.assign(dictionaries.en, {settings_sub:'Customize your TV interface, catalog, security, and license.',ui_play:'Interface and playback',reduce_motion:'Reduce animations',enabled:'Enabled',disabled:'Disabled',buffer:'Buffer (s)',buffer_hint:'Waiting margin before playback (5 to 120 seconds).',catalog_lists:'Catalog and playlists',auto_catalog:'Automatically update catalog on startup',my_iptv:'My IPTV playlists',manage_lists:'Manage my playlists',qr_mobile_list:'Load playlist by QR (mobile)',security_license:'Security and license',parental_pin:'Parental PIN (4-8 digits)',configure_pin:'Set PIN',lifetime:'Lifetime license',activate_license:'Activate license',license:'License',view_license:'View license',legal_support:'Legal and support',privacy:'Privacy Policy',terms:'Terms of Use',session_exit:'Session and exit',wipe:'Sign out and erase data',exit_app:'Exit application'});
  Object.assign(dictionaries.pt, {settings_sub:'Personalize a interface, o catálogo, a segurança e a licença da TV.',ui_play:'Interface e reprodução',reduce_motion:'Reduzir animações',enabled:'Ativado',disabled:'Desativado',buffer:'Buffer (s)',buffer_hint:'Margem de espera antes de reproduzir (5 a 120 segundos).',catalog_lists:'Catálogo e listas',auto_catalog:'Atualização automática do catálogo ao iniciar',my_iptv:'Minhas listas IPTV',manage_lists:'Gerenciar minhas listas',qr_mobile_list:'Carregar lista por QR (celular)',security_license:'Segurança e licença',parental_pin:'PIN parental (4-8 dígitos)',configure_pin:'Configurar PIN',lifetime:'Licença vitalícia',activate_license:'Ativar licença',license:'Licença',view_license:'Ver licença',legal_support:'Legal e suporte',privacy:'Política de Privacidade',terms:'Termos de Uso',session_exit:'Sessão e saída',wipe:'Sair e apagar dados',exit_app:'Sair do aplicativo'});
  Object.assign(dictionaries.es, {license_title:'Licencia y activación',license_active:'Licencia de por vida ACTIVA',trial_expired:'Periodo de prueba EXPIRADO',trial_unregistered:'Prueba no registrada',thanks:'¡Gracias por activar EDU-IPTV PRO!',verify:'Verificar activación',verifying:'Verificando...',retry_registration:'Reintentar registro',registering:'Registrando prueba...',continue:'Continuar',scan_mobile:'Escanea con tu móvil',step1:'1. Escanea el QR o abre el enlace de activación en tu teléfono.',step2:'2. Ingresa la clave de activación en la página del móvil.',step3:'3. La TV detectará la licencia automáticamente en unos segundos.',device_id:'ID DE DISPOSITIVO'});
  Object.assign(dictionaries.en, {license_title:'License and activation',license_active:'LIFETIME LICENSE ACTIVE',trial_expired:'TRIAL PERIOD EXPIRED',trial_unregistered:'Trial not registered',thanks:'Thank you for activating EDU-IPTV PRO!',verify:'Verify activation',verifying:'Verifying...',retry_registration:'Retry registration',registering:'Registering trial...',continue:'Continue',scan_mobile:'Scan with your phone',step1:'1. Scan the QR code or open the activation link on your phone.',step2:'2. Enter the activation key on the mobile page.',step3:'3. The TV will detect the license automatically within seconds.',device_id:'DEVICE ID'});
  Object.assign(dictionaries.pt, {license_title:'Licença e ativação',license_active:'LICENÇA VITALÍCIA ATIVA',trial_expired:'PERÍODO DE TESTE EXPIRADO',trial_unregistered:'Teste não registrado',thanks:'Obrigado por ativar o EDU-IPTV PRO!',verify:'Verificar ativação',verifying:'Verificando...',retry_registration:'Tentar registro novamente',registering:'Registrando teste...',continue:'Continuar',scan_mobile:'Escaneie com seu celular',step1:'1. Escaneie o QR ou abra o link de ativação no celular.',step2:'2. Digite a chave de ativação na página do celular.',step3:'3. A TV detectará a licença automaticamente em alguns segundos.',device_id:'ID DO DISPOSITIVO'});
  Object.assign(dictionaries.es, {catalog_updated:'Catálogo actualizado.',network_restored:'Conexión restablecida.',offline:'Sin conexión a Internet.',invalid_remote:'URL remota inválida.',error_generic:'Error.',retry_connection:'No se pudo registrar la prueba. Revisa tu conexión.',trial_registered:'Prueba gratuita de 15 días registrada.',license_activated:'Licencia de por vida activada.',expired_activate:'El periodo de prueba expiró. Activa tu licencia.',cancel:'Cancelar',confirm:'Aceptar',loading_content:'Cargando contenido...',buffering:'Buffering...'});
  Object.assign(dictionaries.en, {catalog_updated:'Catalog updated.',network_restored:'Connection restored.',offline:'No Internet connection.',invalid_remote:'Invalid remote URL.',error_generic:'Error.',retry_connection:'Could not register the trial. Check your connection.',trial_registered:'15-day free trial registered.',license_activated:'Lifetime license activated.',expired_activate:'The trial period expired. Activate your license.',cancel:'Cancel',confirm:'Accept',loading_content:'Loading content...',buffering:'Buffering...'});
  Object.assign(dictionaries.pt, {catalog_updated:'Catálogo atualizado.',network_restored:'Conexão restaurada.',offline:'Sem conexão com a Internet.',invalid_remote:'URL remota inválida.',error_generic:'Erro.',retry_connection:'Não foi possível registrar o teste. Verifique sua conexão.',trial_registered:'Teste gratuito de 15 dias registrado.',license_activated:'Licença vitalícia ativada.',expired_activate:'O período de teste expirou. Ative sua licença.',cancel:'Cancelar',confirm:'Aceitar',loading_content:'Carregando conteúdo...',buffering:'Buffering...'});
  // Diálogo de carga de contenido: todos los textos se leen con I18n.t() en
  // main.js (el título se traducía una vez al render, pero el estado con
  // porcentaje se reescribía en español cada 120 ms).
  Object.assign(dictionaries.es, {validating_url:'Validando URL...',checking_availability:'Comprobando disponibilidad del contenido...',load_timeout:'Tiempo de espera agotado al cargar el contenido.',url_validate_failed:'No se pudo validar la URL del contenido.',url_invalid_active:'No se pudo validar la URL del contenido. Verifique que el enlace esté activo.',content_valid:'Contenido válido. Abriendo reproductor...',playback_failed:'No se pudo reproducir el contenido. Verifique que el enlace esté activo.'});
  Object.assign(dictionaries.en, {validating_url:'Validating URL...',checking_availability:'Checking content availability...',load_timeout:'Timed out while loading the content.',url_validate_failed:'Could not validate the content URL.',url_invalid_active:'Could not validate the content URL. Check that the link is active.',content_valid:'Valid content. Opening player...',playback_failed:'Could not play the content. Check that the link is active.'});
  Object.assign(dictionaries.pt, {validating_url:'Validando URL...',checking_availability:'Verificando a disponibilidade do conteúdo...',load_timeout:'Tempo esgotado ao carregar o conteúdo.',url_validate_failed:'Não foi possível validar a URL do conteúdo.',url_invalid_active:'Não foi possível validar a URL do conteúdo. Verifique se o link está ativo.',content_valid:'Conteúdo válido. Abrindo o reprodutor...',playback_failed:'Não foi possível reproduzir o conteúdo. Verifique se o link está ativo.'});
  Object.assign(dictionaries.es, {enabled_auto:'Activada',disabled_auto:'Desactivada',legal_contact_short:'Para desbloquear y activar la licencia de por vida, escribe a edusoftware2026@gmail.com o por WhatsApp al +591 63127007.',continue_watching_label:'▶ Continuar viendo'});
  Object.assign(dictionaries.en, {enabled_auto:'Enabled',disabled_auto:'Disabled',legal_contact_short:'To unlock and activate the lifetime license, write to edusoftware2026@gmail.com or WhatsApp +591 63127007.',continue_watching_label:'▶ Continue watching'});
  Object.assign(dictionaries.pt, {enabled_auto:'Ativada',disabled_auto:'Desativada',legal_contact_short:'Para desbloquear e ativar a licença vitalícia, escreva para edusoftware2026@gmail.com ou WhatsApp +591 63127007.',continue_watching_label:'▶ Continuar assistindo'});
  Object.assign(dictionaries.es, {legal_document:'Documento legal · Versión 1.1.0',auto_catalog:'Actualización automática del catálogo al iniciar',qr_load:'Cargar lista por QR (móvil)'});
  Object.assign(dictionaries.en, {legal_document:'Legal document · Version 1.1.0',auto_catalog:'Automatically update catalog on startup',qr_load:'Load playlist by QR (mobile)'});
  Object.assign(dictionaries.pt, {legal_document:'Documento legal · Versão 1.1.0',auto_catalog:'Atualização automática do catálogo ao iniciar',qr_load:'Carregar lista por QR (celular)'});
  Object.assign(dictionaries.es, {remote_edit_hint:'Usa las flechas para moverte. Pulsa OK dos veces para editar un campo.'});
  Object.assign(dictionaries.en, {remote_edit_hint:'Use the arrows to move. Press OK twice to edit a field.'});
  Object.assign(dictionaries.pt, {remote_edit_hint:'Use as setas para mover. Pressione OK duas vezes para editar um campo.'});
  Object.assign(dictionaries.es, {favorites:'Favoritos',favorite_added:'Canal agregado a favoritos.',favorite_removed:'Canal quitado de favoritos.',favorite_add_action:'Agregar a favoritos',favorite_remove_action:'Quitar de favoritos',no_favorites:'No tienes canales favoritos.',favorite_remote_hint:'Pulsa OK sobre la estrella o el botón amarillo para marcar el canal.'});
  Object.assign(dictionaries.en, {favorites:'Favorites',favorite_added:'Channel added to favorites.',favorite_removed:'Channel removed from favorites.',favorite_add_action:'Add to favorites',favorite_remove_action:'Remove from favorites',no_favorites:'You have no favorite channels.',favorite_remote_hint:'Press OK on the star or the yellow button to favorite the channel.'});
  Object.assign(dictionaries.pt, {favorites:'Favoritos',favorite_added:'Canal adicionado aos favoritos.',favorite_removed:'Canal removido dos favoritos.',favorite_add_action:'Adicionar aos favoritos',favorite_remove_action:'Remover dos favoritos',no_favorites:'Você não tem canais favoritos.',favorite_remote_hint:'Pressione OK na estrela ou o botão amarelo para favoritar o canal.'});
  Object.assign(dictionaries.es, {live_expand_title:'Reproducir en pantalla grande',live_expand_message:'¿Quiere reproducir este canal en pantalla grande?',yes:'Sí',no:'No'});
  Object.assign(dictionaries.en, {live_expand_title:'Play in full screen',live_expand_message:'Would you like to play this channel in full screen?',yes:'Yes',no:'No'});
  Object.assign(dictionaries.pt, {live_expand_title:'Reproduzir em tela cheia',live_expand_message:'Deseja reproduzir este canal em tela cheia?',yes:'Sim',no:'Não'});
  Object.assign(dictionaries.es, {loading_channel:'Cargando canal... espere por favor...',live_unavailable:'El enlace del canal no está disponible. Selecciona otro canal o actualiza la lista.',vod_unavailable:'No se pudo reproducir este contenido. Selecciona otro contenido o actualiza la lista.'});
  Object.assign(dictionaries.en, {loading_channel:'Loading channel... please wait...',live_unavailable:'The channel link is unavailable. Select another channel or update the list.',vod_unavailable:'This content could not be played. Select another title or update the list.'});
  Object.assign(dictionaries.pt, {loading_channel:'Carregando canal... aguarde...',live_unavailable:'O link do canal não está disponível. Selecione outro canal ou atualize a lista.',vod_unavailable:'Não foi possível reproduzir este conteúdo. Selecione outro conteúdo ou atualize a lista.'});

  /* ===== Pantalla de bienvenida (solo primera instalación) ===== */
  Object.assign(dictionaries.es, {
    welcome_skip:'Saltar', welcome_next:'Siguiente', welcome_start:'Empezar',
    welcome1_title:'Bienvenido a EDU-IPTV PRO',
    welcome1_text:'Tu reproductor IPTV para webOS TV: canales en vivo, películas y series en una sola interfaz oscura y rápida.',
    welcome1_p1:'Funciona con paneles Xtream Codes y listas M3U',
    welcome1_p2:'Pensado para el televisor y el mando a distancia (D-Pad)',
    welcome1_p3:'Sin contenido precargado: tú eliges tus propias fuentes',
    welcome2_title:'Todo tu contenido, en un solo lugar',
    welcome2_text:'Una vez conectada tu fuente, la app organiza todo el catálogo en Inicio para que encuentres lo que quieres ver en segundos.',
    welcome2_p1:'Canales en vivo con guía de ahora y después',
    welcome2_p2:'Películas y series con continuar viendo y favoritos',
    welcome2_p3:'Búsqueda global y reproducción con búfer configurable',
    welcome3_title:'Empieza en un minuto',
    welcome3_text:'Conecta tu fuente y listo. Si aún no tienes lista, puedes cargarla desde tu móvil con el código QR.',
    welcome3_p1:'Pega la URL de tu lista M3U o conecta con Xtream Codes',
    welcome3_p2:'Carga tu lista desde el móvil con el código QR',
    welcome3_p3:'Prueba gratuita de 15 días activada al registrar el televisor'
  });
  Object.assign(dictionaries.en, {
    welcome_skip:'Skip', welcome_next:'Next', welcome_start:'Get started',
    welcome1_title:'Welcome to EDU-IPTV PRO',
    welcome1_text:'Your IPTV player for webOS TV: live channels, movies and series in one dark, fast interface.',
    welcome1_p1:'Works with Xtream Codes panels and M3U playlists',
    welcome1_p2:'Built for the TV and remote control (D-Pad)',
    welcome1_p3:'No preloaded content: you choose your own sources',
    welcome2_title:'All your content in one place',
    welcome2_text:'Once your source is connected, the app organizes the whole catalog on Home so you find what you want to watch in seconds.',
    welcome2_p1:'Live channels with a now and next guide',
    welcome2_p2:'Movies and series with resume and favorites',
    welcome2_p3:'Global search and playback with a configurable buffer',
    welcome3_title:'Start in a minute',
    welcome3_text:'Connect your source and you are set. If you do not have a playlist yet, load it from your phone with the QR code.',
    welcome3_p1:'Paste your M3U playlist URL or connect with Xtream Codes',
    welcome3_p2:'Load your playlist from your phone with the QR code',
    welcome3_p3:'15-day free trial activated when the TV is registered'
  });
  Object.assign(dictionaries.pt, {
    welcome_skip:'Pular', welcome_next:'Próximo', welcome_start:'Começar',
    welcome1_title:'Bem-vindo ao EDU-IPTV PRO',
    welcome1_text:'Seu reprodutor IPTV para webOS TV: canais ao vivo, filmes e séries em uma única interface escura e rápida.',
    welcome1_p1:'Funciona com painéis Xtream Codes e listas M3U',
    welcome1_p2:'Feito para a TV e o controle remoto (D-Pad)',
    welcome1_p3:'Sem conteúdo pré-carregado: você escolhe suas próprias fontes',
    welcome2_title:'Todo o seu conteúdo em um só lugar',
    welcome2_text:'Depois de conectar sua fonte, o app organiza todo o catálogo na tela inicial para você encontrar o que quer ver em segundos.',
    welcome2_p1:'Canais ao vivo com guia de agora e a seguir',
    welcome2_p2:'Filmes e séries com continuar assistindo e favoritos',
    welcome2_p3:'Busca global e reprodução com buffer configurável',
    welcome3_title:'Comece em um minuto',
    welcome3_text:'Conecte sua fonte e pronto. Se você ainda não tem uma lista, carregue-a do celular com o código QR.',
    welcome3_p1:'Cole a URL da sua lista M3U ou conecte com Xtream Codes',
    welcome3_p2:'Carregue sua lista do celular com o código QR',
    welcome3_p3:'Teste gratuito de 15 dias ativado ao registrar a TV'
  });
  Object.assign(dictionaries.es, {
    legal_trial_registration: 'La prueba gratuita dura 15 días desde el registro del televisor. Para controlar la prueba y la licencia, la app lee la MAC del equipo (o, si no está disponible, un identificador alternativo del sistema) y la envía por HTTPS al servidor de licencias.',
    legal_trial_privacy: 'El servidor guarda únicamente un hash HMAC-SHA-256 de ese identificador. La dirección MAC se muestra enmascarada en pantalla. El dato se usa exclusivamente para gestionar la prueba y la licencia. Se excluye su uso publicitario y su divulgación a terceros.'
  });
  Object.assign(dictionaries.en, {
    legal_trial_registration: 'The free trial lasts 15 days from the date the TV is registered. To manage the trial and license, the app reads the TV’s MAC address (or an alternative system identifier if the address is unavailable) and sends it to the license server over HTTPS.',
    legal_trial_privacy: 'The server stores only an HMAC-SHA-256 hash of that identifier. The MAC address is masked on screen. The data is used exclusively to manage the trial and license. Advertising use and sharing with third parties are excluded.'
  });
  Object.assign(dictionaries.pt, {
    legal_trial_registration: 'O teste gratuito dura 15 dias a partir do registro da TV. Para gerenciar o teste e a licença, o aplicativo lê o endereço MAC da TV (ou um identificador alternativo do sistema, se o endereço estiver indisponível) e o envia ao servidor de licenças por HTTPS.',
    legal_trial_privacy: 'O servidor armazena apenas um hash HMAC-SHA-256 desse identificador. O endereço MAC é exibido de forma mascarada na tela. O dado é usado exclusivamente para gerenciar o teste e a licença. Seu uso para publicidade e seu compartilhamento com terceiros são excluídos.'
  });
  Object.assign(dictionaries.es, {
    refresh_catalog: 'Actualizar catálogo', all_categories: 'Todas las categorías', recently_added: 'Recientemente agregados', vod_audio: 'Audio', vod_subtitles: 'Subtítulos', vod_no_audio_tracks: 'No hay pistas de audio seleccionables.', vod_no_subtitle_tracks: 'No hay subtítulos seleccionables.', search: 'Buscar', search_live: 'Buscar canales',
    vod_track_selection_failed: 'No se pudo seleccionar esa pista.',
    movie_details: 'Ver ficha',
    vod_unfinished: 'Recientemente vistas',
    vod_unfinished_empty: 'No tienes títulos pendientes de terminar.',
    vod_remove_unfinished: 'Quitar de Recientemente vistas',
    vod_resume_title: '¿Desde dónde quieres reproducir?',
    vod_start_over: 'Desde el inicio',
    app_exit: 'Salir',
    app_exit_title: 'Salir de la aplicación',
    app_exit_confirm: '¿Deseas cerrar EDU-IPTV PRO en este televisor?',
    catalog_shortcuts_hint: 'Atajos del mando: 1 TV en vivo · 2 Películas · 3 Series.',
    catalog_shortcuts_title: 'Accesos directos del mando',
    catalog_shortcuts_intro: 'Pulsa un número del mando para elegir una sección.',
    catalog_shortcuts_live_description: 'Live',
    catalog_shortcuts_vod_description: 'Películas',
    catalog_shortcuts_series_description: 'Series',
    parental_recommend_title: 'Configura el control parental',
    parental_recommend_message: 'La lista ya está conectada. Te recomendamos configurar un PIN para proteger el acceso al contenido sensible.',
    parental_recommend_later: 'Más tarde',
    catalog_shortcuts_opt_out: 'No volver a mostrar al inicio',
    catalog_shortcuts_destination: 'Al aceptar, irás a {section}.',
    vod_loading_attempt: 'Cargando contenido · Intento {number}',
    vod_manual_retry: 'Reintentar ({number}/{total})',
    app_version: 'Versión {version}',
    close_player_title: 'Cerrar reproductor',
    close_player_message: '¿Quieres detener la reproducción y salir del reproductor?',
    close_player_confirm: 'Cerrar reproductor',
    close_player_button1: 'Cierra reproductor e ingresa al menú "Tv Live"',
    close_player_button2: 'Cierra reproductor e ingresa al menú "Peliculas"',
    close_player_button3: 'Cierra reproductor e ingresa al menú "Series"',
    vod_audio_auto: 'Automático',
    vod_audio_on_play: 'El audio se detectará al reproducir.',
    audio_lang_es: 'Español', audio_lang_en: 'Inglés', audio_lang_pt: 'Portugués', audio_lang_ko: 'Coreano',
    source_session_only: 'No se pudo guardar la conexión de forma segura. La lista estará conectada solo en esta sesión.',
    source_refresh_failed: 'No se pudo actualizar la lista. Se conserva el catálogo anterior.',
    source_refresh_done: 'Catálogo actualizado.',
    search_vod: 'Buscar películas', search_series: 'Buscar series', search_edit: 'Escribir nombre',
    search_empty: 'No hay resultados.', search_refine: 'Se muestran 40 resultados. Escribe más para acotar la búsqueda.'
  });
  Object.assign(dictionaries.en, {
    refresh_catalog: 'Refresh catalog', all_categories: 'All categories', recently_added: 'Recently added', vod_audio: 'Audio', vod_subtitles: 'Subtitles', vod_no_audio_tracks: 'No selectable audio tracks.', vod_no_subtitle_tracks: 'No selectable subtitles.', search: 'Search', search_live: 'Search channels',
    vod_track_selection_failed: 'Could not select that track.',
    movie_details: 'View details',
    vod_unfinished: 'Recently watched',
    vod_unfinished_empty: 'You have no unfinished titles.',
    vod_remove_unfinished: 'Remove from Recently watched',
    vod_resume_title: 'Where would you like to start?',
    vod_start_over: 'From the beginning',
    app_exit: 'Exit',
    app_exit_title: 'Exit the app',
    app_exit_confirm: 'Do you want to close EDU-IPTV PRO on this TV?',
    catalog_shortcuts_hint: 'Remote shortcuts: 1 Live · 2 Movies · 3 Series.',
    catalog_shortcuts_title: 'Remote shortcuts',
    catalog_shortcuts_intro: 'Press a number on your remote to choose a section.',
    catalog_shortcuts_live_description: 'Live',
    catalog_shortcuts_vod_description: 'Feature films',
    catalog_shortcuts_series_description: 'Series',
    parental_recommend_title: 'Set up parental controls',
    parental_recommend_message: 'Your playlist is connected. We recommend setting a PIN to protect access to sensitive content.',
    parental_recommend_later: 'Later',
    catalog_shortcuts_opt_out: 'Do not show again at startup',
    catalog_shortcuts_destination: 'Select Accept to open {section}.',
    vod_loading_attempt: 'Loading content · Attempt {number}',
    vod_manual_retry: 'Retry ({number}/{total})',
    app_version: 'Version {version}',
    close_player_title: 'Close player',
    close_player_message: 'Do you want to stop playback and exit the player?',
    close_player_confirm: 'Close player',
    close_player_button1: 'Close player and go to Live menu',
    close_player_button2: 'Close player and go to Movies menu',
    close_player_button3: 'Close player and go to Series menu',
    vod_audio_auto: 'Automatic',
    vod_audio_on_play: 'Audio tracks will be detected during playback.',
    audio_lang_es: 'Spanish', audio_lang_en: 'English', audio_lang_pt: 'Portuguese', audio_lang_ko: 'Korean',
    source_session_only: 'The connection could not be saved securely. The playlist will stay connected for this session only.',
    source_refresh_failed: 'Could not refresh the playlist. The previous catalog was kept.',
    source_refresh_done: 'Catalog updated.',
    search_vod: 'Search movies', search_series: 'Search series', search_edit: 'Enter a name',
    search_empty: 'No results found.', search_refine: 'Showing 40 results. Type more to narrow your search.'
  });
  Object.assign(dictionaries.pt, {
    refresh_catalog: 'Atualizar catálogo', all_categories: 'Todas as categorias', recently_added: 'Adicionados recentemente', vod_audio: 'Áudio', vod_subtitles: 'Legendas', vod_no_audio_tracks: 'Nenhuma faixa de áudio disponível para seleção.', vod_no_subtitle_tracks: 'Nenhuma legenda disponível para seleção.', search: 'Buscar', search_live: 'Buscar canais',
    vod_track_selection_failed: 'Não foi possível selecionar essa faixa.',
    movie_details: 'Ver detalhes',
    vod_unfinished: 'Assistidos recentemente',
    vod_unfinished_empty: 'Você não tem títulos para terminar.',
    vod_remove_unfinished: 'Remover de Assistidos recentemente',
    vod_resume_title: 'De onde você quer começar?',
    vod_start_over: 'Do início',
    app_exit: 'Sair',
    app_exit_title: 'Sair do aplicativo',
    app_exit_confirm: 'Deseja fechar o EDU-IPTV PRO nesta TV?',
    catalog_shortcuts_hint: 'Atalhos do controle: 1 Ao vivo · 2 Filmes · 3 Séries.',
    catalog_shortcuts_title: 'Atalhos do controle',
    catalog_shortcuts_intro: 'Pressione um número no controle para escolher uma seção.',
    catalog_shortcuts_live_description: 'Ao vivo',
    catalog_shortcuts_vod_description: 'Longas-metragens',
    catalog_shortcuts_series_description: 'Séries',
    parental_recommend_title: 'Configure o controle parental',
    parental_recommend_message: 'Sua lista está conectada. Recomendamos configurar um PIN para proteger o acesso a conteúdo sensível.',
    parental_recommend_later: 'Mais tarde',
    catalog_shortcuts_opt_out: 'Não mostrar novamente ao iniciar',
    catalog_shortcuts_destination: 'Selecione Aceitar para abrir {section}.',
    vod_loading_attempt: 'Carregando conteúdo · Tentativa {number}',
    vod_manual_retry: 'Tentar novamente ({number}/{total})',
    app_version: 'Versão {version}',
    close_player_title: 'Fechar reprodutor',
    close_player_message: 'Deseja parar a reprodução e sair do reprodutor?',
    close_player_confirm: 'Fechar reprodutor',
    close_player_button1: 'Fecha reprodutor e entra no menu "Live"',
    close_player_button2: 'Fecha reprodutor e entra no menu "Peliculas"',
    close_player_button3: 'Fecha reprodutor e entra no menu "Series"',
    vod_audio_auto: 'Automático',
    vod_audio_on_play: 'O áudio será detectado durante a reprodução.',
    audio_lang_es: 'Espanhol', audio_lang_en: 'Inglês', audio_lang_pt: 'Português', audio_lang_ko: 'Coreano',
    source_session_only: 'Não foi possível salvar a conexão com segurança. A lista ficará conectada apenas nesta sessão.',
    source_refresh_failed: 'Não foi possível atualizar a lista. O catálogo anterior foi mantido.',
    source_refresh_done: 'Catálogo atualizado.',
    search_vod: 'Buscar filmes', search_series: 'Buscar séries', search_edit: 'Digite um nome',
    search_empty: 'Nenhum resultado encontrado.', search_refine: 'Exibindo 40 resultados. Digite mais para refinar a busca.'
  });
  Object.assign(dictionaries.es, {
    source_reconnect: 'Introduce los datos de la lista para volver a conectarla.',
    source_type_mismatch: 'Introduce una lista M3U para esta fuente guardada.',
    parental_denied: 'PIN incorrecto o no disponible.'
  });
  Object.assign(dictionaries.en, {
    source_reconnect: 'Enter the playlist details to reconnect.',
    source_type_mismatch: 'Enter an M3U playlist for this saved source.',
    parental_denied: 'The PIN is incorrect or unavailable.'
  });
  Object.assign(dictionaries.pt, {
    source_reconnect: 'Digite os dados da lista para reconectá-la.',
    source_type_mismatch: 'Digite uma lista M3U para esta fonte salva.',
    parental_denied: 'PIN incorreto ou indisponível.'
  });
  Object.assign(dictionaries.es, {parental_saved:'PIN guardado. Contenido restringido oculto.',parental_save_failed:'No se pudo guardar el PIN en este equipo.',parental_show:'Mostrar contenido restringido en esta sesión',parental_hide:'Ocultar contenido restringido'});
  Object.assign(dictionaries.en, {parental_saved:'PIN saved. Restricted content is hidden.',parental_save_failed:'The PIN could not be saved on this device.',parental_show:'Show restricted content for this session',parental_hide:'Hide restricted content'});
  Object.assign(dictionaries.pt, {parental_saved:'PIN salvo. O conteúdo restrito está oculto.',parental_save_failed:'Não foi possível salvar o PIN neste dispositivo.',parental_show:'Mostrar conteúdo restrito nesta sessão',parental_hide:'Ocultar conteúdo restrito'});
  Object.assign(dictionaries.es, {qr_review_title:'Lista recibida',qr_review_hint:'Esta pantalla avanza en 5 segundos. La conexión es automática.',qr_send_hint:'Escanea el QR y envía una lista M3U o Xtream para conectar automáticamente.',source_connect_failed:'No se pudo conectar la fuente. Revisa los datos e inténtalo de nuevo.'});
  Object.assign(dictionaries.en, {qr_review_title:'Playlist received',qr_review_hint:'This screen advances in 5 seconds. The connection is automatic.',qr_send_hint:'Scan the QR code and send an M3U or Xtream playlist to connect automatically.',source_connect_failed:'Could not connect to the source. Check the details and try again.'});
  Object.assign(dictionaries.pt, {qr_review_title:'Lista recebida',qr_review_hint:'Esta tela avança em 5 segundos. A conexão é automática.',qr_send_hint:'Escaneie o QR e envie uma lista M3U ou Xtream para conectar automaticamente.',source_connect_failed:'Não foi possível conectar à fonte. Confira os dados e tente novamente.'});
  Object.assign(dictionaries.es, {parental_confirm_pin:'Repite el PIN',parental_edit_hint:'Con el mando, pulsa OK dos veces sobre el campo para escribir o editar el PIN. Usa el ojo para revisar los dígitos antes de guardar.',parental_pin_mismatch:'Los dos PIN deben coincidir.',parental_eye_show:'Mostrar PIN',parental_eye_hide:'Ocultar PIN',parental_save:'Guardar PIN',parental_active:'PIN guardado. Control parental activo.',parental_not_set:'PIN sin configurar.',parental_protected:'Contenido protegido'});
  Object.assign(dictionaries.en, {parental_confirm_pin:'Repeat PIN',parental_edit_hint:'On the remote, press OK twice on the field to enter or edit the PIN. Use the eye button to check the digits before saving.',parental_pin_mismatch:'The PINs must match.',parental_eye_show:'Show PIN',parental_eye_hide:'Hide PIN',parental_save:'Save PIN',parental_active:'PIN saved. Parental controls are active.',parental_not_set:'PIN not set.',parental_protected:'Protected content'});
  Object.assign(dictionaries.pt, {parental_confirm_pin:'Repita o PIN',parental_edit_hint:'No controle remoto, pressione OK duas vezes no campo para digitar ou editar o PIN. Use o botão de olho para conferir os dígitos antes de salvar.',parental_pin_mismatch:'Os dois PINs devem coincidir.',parental_eye_show:'Mostrar PIN',parental_eye_hide:'Ocultar PIN',parental_save:'Salvar PIN',parental_active:'PIN salvo. Controle parental ativo.',parental_not_set:'PIN não configurado.',parental_protected:'Conteúdo protegido'});
  Object.assign(dictionaries.es, {vod_versions:'Versiones disponibles',vod_play_option:'Reproducir opción {number}',vod_category_unknown:'Sin categoría'});
  Object.assign(dictionaries.en, {vod_versions:'Available versions',vod_play_option:'Play option {number}',vod_category_unknown:'Uncategorized'});
  Object.assign(dictionaries.pt, {vod_versions:'Versões disponíveis',vod_play_option:'Reproduzir opção {number}',vod_category_unknown:'Sem categoria'});
  Object.assign(dictionaries.es, {vod_option_unavailable:'Esta opción no está disponible. Puedes elegir otra o volver a intentarlo.'});
  Object.assign(dictionaries.en, {vod_option_unavailable:'This option is unavailable. You can choose another one or try again.'});
  Object.assign(dictionaries.pt, {vod_option_unavailable:'Esta opção não está disponível. Você pode escolher outra ou tentar novamente.'});
  Object.assign(dictionaries.es, {speed_test:'Velocidad de Internet',speed_start:'Iniciar prueba',speed_latency:'Midiendo tiempo de respuesta…',speed_download:'Midiendo descarga…',speed_upload:'Midiendo subida…',speed_cancelled:'Prueba cancelada.',speed_failed:'No se pudo completar la prueba. Revisa la conexión e inténtalo de nuevo.',speed_result:'Descarga {download} Mbps · Subida {upload} Mbps · Respuesta {latency} ms'});
  Object.assign(dictionaries.en, {speed_test:'Internet speed',speed_start:'Run test',speed_latency:'Measuring response time…',speed_download:'Measuring download…',speed_upload:'Measuring upload…',speed_cancelled:'Test cancelled.',speed_failed:'The test could not finish. Check your connection and try again.',speed_result:'Download {download} Mbps · Upload {upload} Mbps · Response {latency} ms'});
  Object.assign(dictionaries.pt, {speed_test:'Velocidade da internet',speed_start:'Iniciar teste',speed_latency:'Medindo tempo de resposta…',speed_download:'Medindo download…',speed_upload:'Medindo upload…',speed_cancelled:'Teste cancelado.',speed_failed:'Não foi possível concluir o teste. Verifique a conexão e tente novamente.',speed_result:'Download {download} Mbps · Upload {upload} Mbps · Resposta {latency} ms'});
  Object.assign(dictionaries.es, {buffering:'Almacenando en búfer…'});
  Object.assign(dictionaries.en, {buffering:'Buffering…'});
  Object.assign(dictionaries.pt, {buffering:'Armazenando em buffer…'});
  var legalDocs = {
    en: {
      privacy: { title:'Privacy Policy', html:'<div class="legal-note"><strong>Summary:</strong> EDU-IPTV PRO does not include channels, playlists, movies, series, or credentials. It processes only the data needed to configure your sources, remember preferences, and manage the free trial and license.</div><section><h2>1. Data processed locally</h2><ul><li>M3U or Xtream source configuration entered by the user.</li><li>Favorites, playback progress, settings, and parental-control configuration.</li><li>The local deviceId, hardware identifier, or masked MAC needed for trial and license management.</li><li>Local storage and IndexedDB data on the TV.</li></ul></section><section><h2>2. Trial and license registration</h2><ul><li>After legal acceptance, the app may read a device identifier and send it over HTTPS to register the 15-day trial and manage activation.</li><li>The server stores a protected HMAC hash and a masked identifier. It does not store the complete MAC address.</li><li>The trial is linked to the device. Reinstalling the app or deleting local data does not restart it.</li><li>Without connectivity, a local grace period of up to 24 hours may apply only on the first unregistered start.</li></ul></section><section><h2>3. Sources and credentials</h2><ul><li>URLs and credentials entered by the user are sent to the server selected by the user.</li><li>Source connection details are saved encrypted on the TV when secure storage is available. If it fails, the connection is kept for the current session only.</li><li>The app does not use these data for advertising or sell them to third parties.</li></ul></section><section><h2>4. Cloud infrastructure</h2><p>The license service uses Cloudflare infrastructure for trial, license, and temporary QR sessions. Content is not stored by the app.</p></section><section><h2>5. Retention and deletion</h2><p>Local data can be deleted from Settings → Sign out and erase data. Server-side trial records linked to the device are not reset by deleting local data.</p></section><section><h2>6. Contact</h2><p>For privacy or license requests, contact edusoftware2026@gmail.com or WhatsApp +591 63127007.</p></section><section><h2>7. Changes to this policy</h2><p>If this policy changes, its date and version will be updated and the app may request acceptance again.</p></section>' },
      terms: { title:'Terms of Use', html:'<div class="legal-note"><strong>Important:</strong> EDU-IPTV PRO is a technical player only. It does not include or distribute audiovisual content, channels, playlists, or credentials.</div><ol class="legal-clauses"><li><strong>Player purpose</strong>EDU-IPTV PRO plays M3U playlists and Xtream panels supplied by the user.</li><li><strong>No included content</strong>The app includes no channels, playlists, movies, series, or providers.</li><li><strong>User responsibility</strong>The user is solely responsible for the origin and legality of every source added.</li><li><strong>No affiliation</strong>The app is not affiliated with Xtream Codes or IPTV providers.</li><li><strong>License</strong>The free trial lasts 15 days and is linked to the device identifier. External activation is handled through the activation page.</li><li><strong>Privacy</strong>Device identifiers are handled according to the Privacy Policy.</li><li><strong>Guarantees</strong>The app is provided as-is, without guarantees of availability or codec compatibility on every TV model.</li><li><strong>Changes</strong>The developer may update these terms and the user must accept the new version.</li></ol>' }
    },
    pt: {
      privacy: { title:'Política de Privacidade', html:'<div class="legal-note"><strong>Resumo:</strong> EDU-IPTV PRO não inclui canais, listas, filmes, séries ou credenciais. Trata apenas os dados necessários para configurar fontes, lembrar preferências e controlar o teste gratuito e a licença.</div><section><h2>1. Dados tratados localmente</h2><ul><li>Configuração de fontes M3U ou Xtream inserida pelo usuário.</li><li>Favoritos, progresso de reprodução, configurações e controle parental.</li><li>O deviceId local, identificador de hardware ou MAC mascarada necessários para o teste e a licença.</li><li>Dados do armazenamento local e IndexedDB da TV.</li></ul></section><section><h2>2. Registro do teste e da licença</h2><ul><li>Após aceitar o aviso legal, o app pode ler um identificador do dispositivo e enviá-lo por HTTPS para registrar o teste de 15 dias e gerenciar a ativação.</li><li>O servidor armazena um hash HMAC protegido e um identificador mascarado. A MAC completa não é armazenada.</li><li>O teste está vinculado ao dispositivo. Reinstalar o app ou apagar dados locais não o reinicia.</li><li>Sem conexão, pode existir uma graça local de até 24 horas apenas no primeiro início sem registro.</li></ul></section><section><h2>3. Fontes e credenciais</h2><ul><li>URLs e credenciais inseridas pelo usuário são enviadas ao servidor escolhido pelo usuário.</li><li>Os dados de conexão das listas são armazenados criptografados na TV quando o armazenamento seguro está disponível. Em caso de falha, a conexão é mantida apenas durante a sessão.</li><li>O app não usa esses dados para publicidade nem os vende a terceiros.</li></ul></section><section><h2>4. Infraestrutura de nuvem</h2><p>O serviço de licença usa a infraestrutura Cloudflare para teste, licença e sessões temporárias de QR. O conteúdo não é armazenado pelo app.</p></section><section><h2>5. Retenção e exclusão</h2><p>Os dados locais podem ser apagados em Configurações → Sair e apagar dados. O registro do teste no servidor não é reiniciado ao apagar dados locais.</p></section><section><h2>6. Contato</h2><p>Para solicitações de privacidade ou licença, escreva para edusoftware2026@gmail.com ou WhatsApp +591 63127007.</p></section><section><h2>7. Alterações nesta política</h2><p>Se esta política mudar, a data e a versão serão atualizadas e o app poderá solicitar nova aceitação.</p></section>' },
      terms: { title:'Termos de Uso', html:'<div class="legal-note"><strong>Importante:</strong> EDU-IPTV PRO é apenas um reprodutor técnico. Não inclui nem distribui conteúdo audiovisual, canais, listas ou credenciais.</div><ol class="legal-clauses"><li><strong>Objetivo do reprodutor</strong>EDU-IPTV PRO reproduz listas M3U e painéis Xtream fornecidos pelo usuário.</li><li><strong>Sem conteúdo incluído</strong>O app não inclui canais, listas, filmes, séries ou provedores.</li><li><strong>Responsabilidade do usuário</strong>O usuário é o único responsável pela origem e legalidade de cada fonte adicionada.</li><li><strong>Sem afiliação</strong>O app não possui afiliação com Xtream Codes ou provedores de IPTV.</li><li><strong>Licença</strong>O teste gratuito dura 15 dias e está vinculado ao identificador do dispositivo. A ativação externa ocorre pela página de ativação.</li><li><strong>Privacidade</strong>Os identificadores do dispositivo são tratados conforme a Política de Privacidade.</li><li><strong>Garantias</strong>O app é fornecido como está, sem garantia de disponibilidade ou compatibilidade de codecs em todos os modelos.</li><li><strong>Alterações</strong>O desenvolvedor pode atualizar estes termos e o usuário deverá aceitar a nova versão.</li></ol>' }
    }
  };
  Object.assign(dictionaries.es, { qr_load_title: 'Cargar lista por QR', qr_expired: 'El código expiró. Genera uno nuevo.',
    source_deleted: 'Lista eliminada.', no_episodes: 'No hay episodios disponibles.', season_label: 'Temporada {number}' });
  Object.assign(dictionaries.en, { qr_load_title: 'Load playlist by QR code', qr_expired: 'The code has expired. Generate a new one.',
    source_deleted: 'Playlist deleted.', no_episodes: 'No episodes available.', season_label: 'Season {number}' });
  Object.assign(dictionaries.pt, { qr_load_title: 'Carregar lista por QR code', qr_expired: 'O código expirou. Gere um novo.',
    source_deleted: 'Lista excluída.', no_episodes: 'Nenhum episódio disponível.', season_label: 'Temporada {number}' });

  Object.assign(dictionaries.es, {
    catalog_live_title: "TV LIVE",
    catalog_movies_title: "PELÍCULAS",
    catalog_series_title: "SERIES",
    catalog_live_categories: "Cargando categorías de TV Live...",
    catalog_live_download: "Descargando canales Live...",
    catalog_movie_categories: "Cargando categorías de películas...",
    catalog_movie_download: "Descargando catálogo completo de películas...",
    catalog_movie_fallback: "Descarga completa falló; cargando por categorías...",
    catalog_movie_grouped: "Cargando películas por categorías...",
    catalog_series_categories: "Cargando categorías de series...",
    catalog_series_download: "Descargando series...",
    catalog_load_failed: "No se pudo cargar.",
    catalog_refresh_failed: "Error al actualizar.",
    catalog_save_live: "Guardando TV Live ({count} canales)...",
    catalog_save_movies: "Guardando películas ({count})...",
    catalog_save_series: "Guardando series ({count})...",
    catalog_movie_bytes: "Descargando películas... {size} MB",
    catalog_movie_percent: "Descargando películas... {size} MB ({pct}%)",
    catalog_movie_group_progress: "Cargando películas... {loaded}/{total} categorías · {count} ({pct}%)",
    wipe_message: "Se eliminarán las listas, catálogos, favoritos y progreso guardados en este televisor. Esta acción no se puede deshacer.",
    license_activation_heading: "EDU-IPTV PRO · Activación",
    license_pending: "Registro de prueba pendiente",
    license_saved_thanks: "Tu licencia de por vida está activa y guardada en este televisor. Ya puedes disfrutar de la app incluso sin conexión.",
    license_offline_saved: "Sin conexión con el servidor: se muestra el último estado guardado en la TV.",
    license_offline_grace: "Sin conexión con el servidor: usando la gracia local de 24 h. Conéctate para registrar la prueba de 15 días.",
    license_offline_unregistered: "Sin conexión con el servidor: no se pudo registrar la prueba. Conéctate a internet y pulsa Reintentar registro.",
    license_trial_help: "La prueba gratuita dura 15 días desde el registro de este TV. Escanea el código QR con tu móvil para activar o verificar la licencia. La licencia queda guardada en la TV para funcionar sin conexión.",
    license_equipment_id: "IDENTIFICADOR DEL EQUIPO",
    license_equipment_mac: "MAC DEL EQUIPO",
    license_mac_note: "Identificador alternativo: la MAC no estuvo disponible.",
    license_mac_warning: "Tu TV no expuso la MAC; se usará un identificador alternativo.",
    license_no_trial: "Sin prueba registrada. Conéctate a internet y pulsa Reintentar registro.",
    license_grace_retained: "Sin conexión: se mantiene la gracia de 24 h.",
    license_grace_badge: "Prueba sin registrar ({value} h de gracia)",
    license_trial_badge: "Prueba gratuita ({value} días restantes)",
    license_trial_start: "Inicio: {value}",
    license_trial_end: "Vence: {value}",
    license_trial_duration: "Duración: {value} días",
    license_grace_end: "Gracia local hasta: {value}",
  });
  Object.assign(dictionaries.en, {
    catalog_live_title: "LIVE TV",
    catalog_movies_title: "MOVIES",
    catalog_series_title: "SERIES",
    catalog_live_categories: "Loading live TV categories...",
    catalog_live_download: "Downloading live channels...",
    catalog_movie_categories: "Loading movie categories...",
    catalog_movie_download: "Downloading the full movie catalog...",
    catalog_movie_fallback: "Full download failed. Loading by category...",
    catalog_movie_grouped: "Loading movies by category...",
    catalog_series_categories: "Loading series categories...",
    catalog_series_download: "Downloading series...",
    catalog_load_failed: "Could not load the catalog.",
    catalog_refresh_failed: "Could not refresh the catalog.",
    catalog_save_live: "Saving live TV ({count} channels)...",
    catalog_save_movies: "Saving movies ({count})...",
    catalog_save_series: "Saving series ({count})...",
    catalog_movie_bytes: "Downloading movies... {size} MB",
    catalog_movie_percent: "Downloading movies... {size} MB ({pct}%)",
    catalog_movie_group_progress: "Loading movies... {loaded}/{total} categories · {count} ({pct}%)",
    wipe_message: "This will erase the playlists, catalogs, favorites, and playback progress saved on this TV. This action cannot be undone.",
    license_activation_heading: "EDU-IPTV PRO - Activation",
    license_pending: "Trial registration pending",
    license_saved_thanks: "Your lifetime license is active and saved on this TV. You can use the app offline.",
    license_offline_saved: "Cannot reach the server. Showing the last status saved on this TV.",
    license_offline_grace: "Cannot reach the server. The 24-hour local grace period is active. Connect to register the 15-day trial.",
    license_offline_unregistered: "Cannot reach the server to register the trial. Connect to the internet and select Retry registration.",
    license_trial_help: "The free trial lasts 15 days from the date this TV is registered. Scan the QR code with your phone to activate or verify the license. The license is saved on this TV for offline use.",
    license_equipment_id: "DEVICE IDENTIFIER",
    license_equipment_mac: "DEVICE MAC ADDRESS",
    license_mac_note: "An alternative identifier is shown because the MAC address was unavailable.",
    license_mac_warning: "The TV did not provide its MAC address. An alternative identifier will be used.",
    license_no_trial: "No trial registered. Connect to the internet and select Retry registration.",
    license_grace_retained: "Offline. The 24-hour grace period remains active.",
    license_grace_badge: "Unregistered trial ({value} h grace period)",
    license_trial_badge: "Free trial ({value} days remaining)",
    license_trial_start: "Start: {value}",
    license_trial_end: "Expires: {value}",
    license_trial_duration: "Duration: {value} days",
    license_grace_end: "Local grace period ends: {value}",
  });

  Object.assign(dictionaries.es, {
    confirm_title: "Confirmar",
    playlist_rename: "Renombrar lista",
    playlist_name: "Nombre de la lista",
    playlist_name_required: "Ingresa un nombre para la lista.",
    playlist_renamed: "Lista renombrada.",
    playlist_delete: "Eliminar lista",
    playlist_delete_failed: "No se pudo eliminar la lista.",
    playlist_add: "Agregar lista",
    playlist_rename_action: "Renombrar",
    playlist_delete_action: "Eliminar",
    playlist_active: "Activa",
    playlist_activate: "Activar",
    playlist_manage_hint: "Cambia entre tus listas, renómbralas o elimínalas. Cada lista conserva su propio catálogo, favoritos y progreso.",
    playlist_empty: "Aún no tienes listas guardadas",
    playlist_empty_hint: "Agrega una lista M3U o Xtream para comenzar.",
    qr_generating: "Generando código QR...",
    qr_regenerate: "Generar otro QR",
    qr_waiting: "Esperando lista desde el móvil...",
    qr_render_failed: "No se pudo dibujar el QR. Usa el código mostrado.",
    qr_server_failed: "No se pudo conectar con el servidor QR.",
    qr_invalid_xtream: "Datos Xtream remotos inválidos.",
    qr_connecting_xtream: "Conectando Xtream desde el móvil...",
    qr_auth_failed: "No se pudo autenticar el Xtream remoto.",
    qr_downloading_m3u: "Descargando lista M3U desde el móvil...",
    qr_m3u_failed: "No se pudo cargar la lista M3U remota.",
    qr_empty_playlist: "La lista remota no contiene canales válidos.",
    qr_apply_failed: "No se pudo aplicar la lista remota.",
    catalog_queued: "En cola...",
    xtream_authenticating: "Autenticando Xtream...",
    source_valid_value: "Ingresa un valor válido.",
    source_name: "Nombre",
    ui_fullscreen: "Pantalla completa",
    ui_exit_fullscreen: "Reducir pantalla",
    ui_mute: "Silenciar",
    ui_unmute: "Activar sonido",
    ui_skip_back: "Retroceder 10 segundos",
    ui_skip_forward: "Avanzar 10 segundos",
    ui_play_pause: "Pausar o reproducir",
    ui_stop: "Detener",
    catalog_partial_refresh: "No se pudieron actualizar todas las secciones; las que fallaron conservan su catálogo anterior.",
    catalog_sections_xtream: "La carga por secciones solo está disponible para fuentes Xtream.",
    catalog_refresh_sections_xtream: "La actualización por secciones solo está disponible para fuentes Xtream.",
    playlist_activated: "Lista activada: {name}",
    playlist_delete_message: "Se eliminará \"{name}\" y sus catálogos descargados. Esta acción no se puede deshacer.",
    qr_code: "Código: {code}",
    qr_m3u_added: "Lista M3U agregada desde el móvil ({count} canales).",
    loading_bytes: "Cargando {size}...",
    catalog_load_more: "Cargar más (mostrando {shown} de {total})",
  });
  Object.assign(dictionaries.en, {
    confirm_title: "Confirm",
    playlist_rename: "Rename playlist",
    playlist_name: "Playlist name",
    playlist_name_required: "Enter a playlist name.",
    playlist_renamed: "Playlist renamed.",
    playlist_delete: "Delete playlist",
    playlist_delete_failed: "Could not delete the playlist.",
    playlist_add: "Add playlist",
    playlist_rename_action: "Rename",
    playlist_delete_action: "Delete",
    playlist_active: "Active",
    playlist_activate: "Activate",
    playlist_manage_hint: "Switch between, rename, or delete playlists. Each playlist keeps its own catalog, favorites, and progress.",
    playlist_empty: "You have no saved playlists yet",
    playlist_empty_hint: "Add an M3U or Xtream playlist to get started.",
    qr_generating: "Generating QR code...",
    qr_regenerate: "Generate another QR code",
    qr_waiting: "Waiting for a playlist from your phone...",
    qr_render_failed: "Could not display the QR code. Use the code shown.",
    qr_server_failed: "Could not connect to the QR server.",
    qr_invalid_xtream: "Invalid Xtream details received from your phone.",
    qr_connecting_xtream: "Connecting to Xtream using details from your phone...",
    qr_auth_failed: "Could not sign in to the Xtream source.",
    qr_downloading_m3u: "Downloading the M3U playlist sent from your phone...",
    qr_m3u_failed: "Could not load the M3U playlist sent from your phone.",
    qr_empty_playlist: "The playlist sent from your phone has no valid channels.",
    qr_apply_failed: "Could not apply the playlist sent from your phone.",
    catalog_queued: "Queued...",
    xtream_authenticating: "Signing in to Xtream...",
    source_valid_value: "Enter a valid value.",
    source_name: "Name",
    ui_fullscreen: "Full screen",
    ui_exit_fullscreen: "Exit full screen",
    ui_mute: "Mute",
    ui_unmute: "Unmute",
    ui_skip_back: "Skip back 10 seconds",
    ui_skip_forward: "Skip forward 10 seconds",
    ui_play_pause: "Play or pause",
    ui_stop: "Stop",
    catalog_partial_refresh: "Some sections could not be refreshed and kept their previous catalog.",
    catalog_sections_xtream: "Loading individual sections is only available for Xtream sources.",
    catalog_refresh_sections_xtream: "Refreshing individual sections is only available for Xtream sources.",
    playlist_activated: "Playlist activated: {name}",
    playlist_delete_message: "This will delete \"{name}\" and its downloaded catalogs. This action cannot be undone.",
    qr_code: "Code: {code}",
    qr_m3u_added: "M3U playlist added from your phone ({count} channels).",
    loading_bytes: "Loading {size}...",
    catalog_load_more: "Load more (showing {shown} of {total})",
  });

  Object.assign(dictionaries.es, {
    home_minutes_watched: "{value} min vistos",
    home_movie_fallback: "Película",
  });
  Object.assign(dictionaries.en, {
    home_minutes_watched: "{value} min watched",
    home_movie_fallback: "Movie",
  });
  Object.assign(dictionaries.pt, {
    license_activation_heading: "EDU-IPTV PRO · Ativação",
    license_pending: "Registro do teste pendente",
    license_saved_thanks: "Sua licença vitalícia está ativa e salva nesta TV. Você pode usar o aplicativo mesmo sem conexão.",
    license_offline_saved: "Não foi possível conectar ao servidor. Exibindo o último estado salvo na TV.",
    license_offline_grace: "Não foi possível conectar ao servidor. O período de tolerância local de 24 h está ativo. Conecte-se para registrar o teste de 15 dias.",
    license_offline_unregistered: "Não foi possível registrar o teste. Conecte-se à internet e selecione Tentar registro novamente.",
    license_trial_help: "O teste gratuito dura 15 dias a partir do registro desta TV. Escaneie o código QR com seu celular para ativar ou verificar a licença. A licença fica salva na TV para uso sem conexão.",
    license_equipment_id: "IDENTIFICADOR DO DISPOSITIVO",
    license_equipment_mac: "ENDEREÇO MAC DO DISPOSITIVO",
    license_mac_note: "Um identificador alternativo é exibido porque o endereço MAC não estava disponível.",
    license_mac_warning: "A TV não forneceu o endereço MAC. Será usado um identificador alternativo.",
    license_no_trial: "Nenhum teste registrado. Conecte-se à internet e selecione Tentar registro novamente.",
    license_grace_retained: "Sem conexão. O período de tolerância de 24 h continua ativo.",
    license_grace_badge: "Teste sem registro ({value} h de tolerância)",
    license_trial_badge: "Teste gratuito ({value} dias restantes)",
    license_trial_start: "Início: {value}",
    license_trial_end: "Expira em: {value}",
    license_trial_duration: "Duração: {value} dias",
    license_grace_end: "Período de tolerância local até: {value}",
    home_minutes_watched: "{value} min assistidos",
    home_movie_fallback: "Filme",
  });
  Object.assign(dictionaries.es, {
    wipe_done: "Se borraron los datos de la aplicación.",
    wipe_failed: "No se pudo confirmar el borrado de todos los datos. Inténtalo de nuevo.",
    playlist_saved: "Lista guardada y activada.",
    playlist_deleted_named: "Lista «{name}» eliminada.",
  });
  Object.assign(dictionaries.en, {
    wipe_done: "App data was erased.",
    wipe_failed: "Could not confirm that all data was erased. Please try again.",
    playlist_saved: "Playlist saved and activated.",
    playlist_deleted_named: "Playlist “{name}” deleted.",
  });
  Object.assign(dictionaries.pt, {
    wipe_done: "Os dados do aplicativo foram apagados.",
    wipe_failed: "Não foi possível confirmar a exclusão de todos os dados. Tente novamente.",
    playlist_saved: "Lista salva e ativada.",
    playlist_deleted_named: "Lista “{name}” excluída.",
    wipe_message: "As listas, os catálogos, os favoritos e o progresso salvos nesta TV serão apagados. Esta ação não pode ser desfeita.",
    playlist_manage_hint: "Alterne entre suas listas, renomeie ou exclua cada uma. Cada lista mantém seu próprio catálogo, favoritos e progresso.",
    playlist_active: "Ativa",
    playlist_activate: "Ativar",
    playlist_rename: "Renomear lista",
    playlist_name: "Nome da lista",
    playlist_name_required: "Digite um nome para a lista.",
    playlist_rename_action: "Renomear",
    playlist_renamed: "Lista renomeada.",
    playlist_delete: "Excluir lista",
    playlist_delete_action: "Excluir",
    playlist_delete_message: "A lista “{name}” e seus catálogos baixados serão excluídos. Esta ação não pode ser desfeita.",
    playlist_delete_failed: "Não foi possível excluir a lista.",
    playlist_activated: "Lista ativada: {name}",
    playlist_add: "Adicionar lista",
    playlist_empty: "Você ainda não tem listas salvas",
    playlist_empty_hint: "Adicione uma lista M3U ou Xtream para começar.",
  });
  function normalize(value) {
    value = String(value || '').toLowerCase().split('-')[0];
    return supported.indexOf(value) >= 0 ? value : 'es';
  }
  var languageKey = 'webos.startupLanguage';
  var savedLanguage = localStorage.getItem(languageKey);
  var current = normalize(savedLanguage || localStorage.getItem('webos.language') || (navigator && navigator.language));
  global.I18n = {
    hasSelectedLanguage: function () { return supported.indexOf(savedLanguage) >= 0; },
    get language() { return current; },
    t: function (key) {
      if (Object.prototype.hasOwnProperty.call(dictionaries.es, key)) {
        return dictionaries[current][key] || dictionaries.es[key];
      }
      var directKey = Object.keys(dictionaries.es).find(function (k) { return dictionaries.es[k] === key; });
      if (directKey && dictionaries[current] && dictionaries[current][directKey]) return dictionaries[current][directKey];
      var item = textMap[key];
      if (item) return current === 'en' ? item[0] : current === 'pt' ? item[1] : key;
      return (dictionaries[current] && dictionaries[current][key]) || dictionaries.es[key] || key;
    },
    translateDom: function (root) {
      if (current === 'es' || !root) return;
      var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
      var nodes = [], node;
      while ((node = walker.nextNode())) {
        if (node.parentElement && node.parentElement.closest('.player-box,script,style')) continue;
        nodes.push(node);
      }
      nodes.forEach(function (n) {
        var value = n.nodeValue;
        Object.keys(phraseMap).forEach(function (key) {
          var pair = phraseMap[key];
          value = value.split(key).join(current === 'en' ? pair[0] : pair[1]);
        });
        n.nodeValue = value;
      });
    },
    setLanguage: function (language) {
      current = normalize(language);
      savedLanguage = current;
      try { localStorage.setItem(languageKey, current); } catch (_) {}
      document.documentElement.lang = current;
    },
    legalDoc: function (kind, fallback) { return (legalDocs[current] && legalDocs[current][kind]) || fallback; },
    supported: supported.slice()
  };
  document.documentElement.lang = current;
})(window);


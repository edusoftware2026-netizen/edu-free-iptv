Coloca aquí `mpv.exe` (build oficial de Windows 64-bit desde https://mpv.io/installation/ o https://sourceforge.net/projects/mpv-player-windows/files/64bit/) antes de ejecutar `npm run build:win` para incluir reproducción 1080p/4K + HEVC + Dolby AC-3/DTS/MKV 100% embebida dentro del `.exe`.

Si no hay `mpv.exe` aquí, la app buscará `mpv.exe` o `vlc.exe` instalados en Windows, o reproducirá con HLS.js / mpegts.js.

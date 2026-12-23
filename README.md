# Conector MCP para Canvas of Kings

**Conecta tu IA (Claude, Cursor y otros programas compatibles con MCP) con [Canvas of Kings](https://store.steampowered.com/app/2498570/), la app de mapas de Steam.** Le describes un mapa y la IA lo construye, lo ilumina y lo guarda en la propia app, como archivo editable.

> Proyecto no oficial, sin relación con el autor de Canvas of Kings. Necesitas tener la app en Steam. No modifica archivos del juego.

*English: unofficial MCP connector that lets AI assistants build maps in the Steam app Canvas of Kings. Windows only. Install Node.js 20.11+, download this repo, close Steam, run `Instalar.cmd`, reopen Steam, then ask your AI for a map.*

| Ciudad portuaria | Aldea nocturna |
|---|---|
| ![Ciudad portuaria](ejemplos/ciudad-portuaria.jpg) | ![Aldea nocturna](ejemplos/aldea-nocturna.jpg) |

## Cómo conectarlo

**Necesitas:** Windows, Canvas of Kings instalado desde Steam, [Node.js](https://nodejs.org) 20.11 o superior y un programa de IA compatible con servidores MCP locales (stdio).

1. **Descarga** este repositorio: botón verde **Code → Download ZIP**, y descomprímelo.
2. **Cierra Steam** del todo (Steam → Salir).
3. **Ejecuta `Instalar.cmd`** con doble clic. Copia el conector a `%USERPROFILE%\.canvas-of-kings-mcp`, localiza el juego, lo registra en Claude Code si lo tienes y añade «Canvas of Kings (IA)» a tu biblioteca. Antes guarda una copia de `shortcuts.vdf`.
4. **Conecta tu IA:**
   - **Claude Code:** ya está. Abre una sesión nueva.
   - **Claude Desktop, Cursor y otros:** copia en su configuración MCP el bloque que muestra el instalador y reinicia el programa. Tiene esta forma:

     ```json
     {
       "mcpServers": {
         "canvas-of-kings": {
           "command": "node",
           "args": ["C:\\Users\\TU_USUARIO\\.canvas-of-kings-mcp\\server.mjs"]
         }
       }
     }
     ```
5. **Abre Steam y pide un mapa.** Por ejemplo: *«Crea en Canvas of Kings una aldea nevada junto a un lago, de noche, con luces cálidas»*. La primera vez tarda unos 40 segundos mientras carga la app.

Los mapas se guardan en `Documentos\Canvas of Kings MCP`.

**Actualizar:** descarga la versión nueva y ejecuta otra vez `Instalar.cmd`. **Desinstalar:** cierra Steam y ejecuta `node instalar.mjs --quitar`; tus mapas se conservan.

### Si no conecta

- **«¿Está Steam abierto?»** La app necesita Steam en marcha.
- **No encuentra el juego:** define la variable `COK_EXE` con la ruta de `CanvasOfKings.exe`.
- **La IA no ve las herramientas:** reinicia el programa. En Claude Code, `claude mcp get canvas-of-kings` debe decir «Connected».

| Variable | Para qué | Por defecto |
|---|---|---|
| `COK_EXE` | Ruta de `CanvasOfKings.exe` | Se busca en tus bibliotecas de Steam |
| `COK_MAPS_DIR` | Dónde se guardan mapas y PNG | `Documentos\Canvas of Kings MCP` |

## Conexión rápida desde Steam

1. Abre «Canvas of Kings (IA)» desde tu biblioteca.
2. Pide un mapa a tu IA. El MCP detecta esa ventana y se conecta al momento.

También puedes no abrir nada: si no hay ventana, el MCP la abre solo. Para editar a mano usa la entrada normal del juego, porque en la ventana de la IA el autoguardado está desactivado.

**Por qué no está en el Workshop:** Canvas of Kings no tiene mods. Su Workshop comparte mapas, ambientes y elementos, no programas. Meter el conector dentro de un elemento ejecutaría código sin avisar en el equipo de quien se suscriba.

## Herramientas

| Herramienta | Qué hace |
|---|---|
| `canvas_guide` | Devuelve [GUIA.md](GUIA.md): ficha, orden de capas, medidas y técnicas |
| `canvas_status` / `canvas_close` | Abre o cierra la app |
| `canvas_catalog` | Busca elementos, con miniaturas |
| `canvas_new_map`, `canvas_open_map`, `canvas_save_map`, `canvas_list_maps` | Gestiona mapas `.mommap` |
| `canvas_add` | Añade objetos, luces, humo, trazados, áreas, salas, etiquetas, imágenes, tintes (`tint`) y color de suelo (`paint`) |
| `canvas_city` | Construye un pueblo o ciudad con una sola orden: calles, plazas, casas alineadas, tejados de color, árboles y objetos |
| `canvas_scatter` | Esparce vegetación, rocas, etc. en una zona |
| `canvas_environment` | Luz global, sombras, lluvia, nieve, niebla |
| `canvas_grid` | Tamaño del mapa y rejilla |
| `canvas_list_elements`, `canvas_remove` | Lista y borra elementos |
| `canvas_render` | Devuelve la imagen y, si se pide, guarda un PNG |

## Mapas de ejemplo

Están en [ejemplos](ejemplos). Pide a la IA que abra el `.mommap` con su ruta completa. La ciudad necesita la carpeta `texturas` a su lado y abrirse la primera vez con el conector, que actualiza las rutas de los colores.

## Límites

- La primera llamada tarda unos 40 s: es lo que tarda la app en cargar.
- Se abre una ventana propia, «Canvas of Kings - MCP». Mientras está abierta, Steam muestra el juego como en uso.
- Esa ventana es única: no uses el MCP desde dos conversaciones a la vez, porque compartirían el mapa.
- Lo que no se guarda se pierde al cerrar o al empezar otro mapa. Borrar no se puede deshacer.
- Los colores son imágenes de la carpeta `texturas`, junto al mapa. Si mueves el mapa, mueve también esa carpeta y ábrelo una vez con el MCP para que actualice las rutas.
- **Privacidad:** esos mapas guardan la ruta completa de las imágenes, que incluye tu nombre de usuario de Windows. Tenlo en cuenta antes de compartirlos.
- La app limita las salas a 30 unidades² y amuebla salas y parcelas al azar.
- Las luces son manchas de color, como en la app: los muros no las recortan ni proyectan sombra con ellas.
- Se apoya en el funcionamiento interno de la versión 0.1.0.45. Una actualización del juego puede obligar a ajustar `bridge.gd`.

## Licencia

[MIT](LICENSE) para el código de este repositorio. Canvas of Kings y sus gráficos pertenecen a su autor.

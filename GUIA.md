# Guía base para crear mapas en Canvas of Kings

La **parte fija** (secciones 2 a 6) vale para cualquier mapa y no se toca. Para cada encargo solo se rellena la **ficha** de la sección 1.

## 1. Ficha del mapa (lo único que cambia)

| Campo | Valor por defecto | Ejemplo: ciudad portuaria |
|---|---|---|
| Tema | (lo que pida la persona) | Ciudad mediterránea con puerto |
| Imagen de referencia | ninguna | 736×1308 px |
| Tamaño (casillas) | 30×20 | 23×41 |
| Escala de referencia | — | 32 px = 1 unidad |
| Punto focal | centro | Plaza circular con fuente |
| Terreno y agua | tierra | Bahía al sur, muelle diagonal, espigón |
| Densidad | media | Muy alta, casas pegadas |
| Paleta | sepia de la app | Teja `#b8321c`, madera `#94662f`, piedra `#e6ddcc`, sombra `#141a22`, follaje `#3c7d22`, agua `#0a6498` |
| Luz | día | Sol duro (receta «contraste») |
| Etiquetas | ninguna | ninguna |

Si falta un dato, usa el valor por defecto y dilo. No preguntes por cada campo.

## 2. Flujo

1. Rellena la ficha. Si hay imagen, mide en píxeles la costa, las calles, la plaza y los edificios grandes.
2. Convierte: `x = (px - ancho/2) / escala`, `y = (py - alto/2) / escala`. Elige la escala para que una casa normal mida de 1,2 a 2 unidades.
3. `canvas_new_map` con rejilla y ambiente.
4. **Si hay pueblo o ciudad, usa `canvas_city`** (sección 4): hace de una vez el terreno, el color del suelo, las casas, los árboles y los tintes. Pon antes el agua y después muelles, murallas, fuentes y barcos.
   Para lo demás, añade por capas, en este orden y en llamadas separadas:
   1. agua (`ocean`, `lake`, `river_*`)
   2. tierra y pavimento (`plateau`)
   3. color del suelo (`paint`)
   4. muelles, escaleras, murallas
   5. edificios grandes, a mano
   6. relleno de casas pequeñas
   7. árboles y objetos sueltos
   8. tintes (`tint`)
   9. etiquetas
5. `canvas_render`, compara con la ficha y corrige de lo grande a lo pequeño: forma, densidad, color, detalle.
6. `canvas_save_map` y un PNG con `save_as`.

## 3. Medidas reales (en unidades, a escala 1)

La cumbrera de los tejados va a lo ancho, en el eje x.

| Elemento | Ancho × alto | Elemento | Ancho × alto |
|---|---|---|---|
| `HUT_TILES#1` | 1,2 × 1,2 | `HUT_WOODEN#1` | 1,5 × 1,5 |
| `HUT_TILES#2` | 1,95 × 1,5 | `HUT_WOODEN#2` | 1,95 × 1,5 |
| `HUT_TILES#3`, `#4` | 3,6 × 1,9 | `HUT_WOODEN#4` | 1,95 × 1,0 |
| `HUT_TILES#5` | 1,95 × 1,85 | `HUT_WOODEN#6` | 1,95 × 2,0 |
| `COTTAGE#1` | 1,75 × 1,25 | `TAVERN#1` | 3,6 × 2,0 |
| `BOAT#3`, `#4` | 0,4 × 1,1 | `SHIP_A#4` | 1,4 × 3,7 |
| `BOAT#5` | 0,8 × 1,75 | Árbol | 0,9 a 1,2 |

- `HUT_TILES#6`, `HUT_WOODEN#3` y `HUT_WOODEN#5` tienen planta en L: un tinte rectangular no los cubre.
- Los barcos apuntan hacia arriba (proa en -y).
- Muelle `quay_1`: unas 0,4 a 0,5 unidades de ancho con `width` 1. Escalera `stairs_stone`: 0,25.
- `roof_tiles`: tejado de cualquier largo; 1,5 de fondo con `width` 1.

## 4. Técnicas

- **Ciudades con `canvas_city`.** Da el contorno (`area`), las calles, las plazas y, si hace falta, `avoid` y `landmarks`. No escribas casas una a una.
  - Calles: 1,5 a 2 las principales, 0,7 a 1,1 las secundarias. Traza primero las que unen plazas, puertas y muelles. Una manzana cómoda mide de 4 a 7 unidades entre calles.
  - `density`: 0,3 aldea, 0,5 pueblo, 1 casco antiguo. `tiled_share`: 0,1 aldea, 0,3 ciudad.
  - Aldea: `ground: grass`, `block_color: #3c5a24`, `street_color: #c9a56a`. Orilla: `edge: blocky_stones`.
  - No ve lo que ya hay en el mapa: mete ríos, jardines y edificios previos en `avoid`.
  - ¿No convence? Borra con los rangos de ids que devuelve y repite con otra `seed`.

- **Tejados de color.** La app dibuja en sepia y no tiñe objetos. Pon un `tint` `tiles` con la misma posición, giro y tamaño que la casa, `intensity` 0,65-0,7. Alterna 3 o 4 tonos cercanos.
- **Madera vieja:** `tint` `planks`, 0,55-0,6. **Follaje:** `tint` `soft`, 1,1 veces el árbol. **Barcos:** `tint` `boat`.
- **Suelo:** un `paint` con el fondo oscuro y las calles claras encima. Las manzanas oscuras son lo que da profundidad. En mapas grandes, divídelo en zonas de unas 15 unidades con las mismas formas.
- **Tinte pegado al suelo** (muelles): `elevation` 0,5, para que no cubra las casas vecinas.
- **Orilla:** `plateau` encima de `ocean`, con `edge` `blocky_stones`. El borde del océano es difuso: mételo bajo la tierra.
- **Densidad a mano** (solo si `canvas_city` no sirve): coloca primero lo grande y rellena los huecos con casas cada vez menores. Descarta las que pisen calles, agua, árboles u otras casas. Oriéntalas hacia la plaza o la calle con ±9° de variación.
- **Vida:** cajas, leña, carros y arbustos en los huecos. Es lo que más usan los mapas del Workshop: hierba, piedras y vegetación superan a los edificios.
- **Rellenos rápidos** si no hay referencia exacta: `district_merchants`, `district_craftsmen`, `district_farmers`, `forest`, `field`, `market`.

## 5. Recetas de luz (`environment_values`)

| Receta | Valores |
|---|---|
| Contraste (sol duro) | `light_color #e9d9bd, light_energy 0.8, ambient_color #4a6076, ambient_brightness 1, ambient_contrast 1.6, ambient_saturation 1.1, shadow_length 0.9, shadow_opactiy 0.9` |
| Día clásico de la app | plantilla `reset`, sin cambios (la que usan casi todos los mapas del Workshop) |
| Noche | plantilla `night`, `ambient_color #2a3a5c, ambient_brightness 0.75, ambient_saturation 0.8`. Cada foco, dos luces: grande a 0,2 y pequeña a 0,3 |

`objects_no_smoke: true` quita el humo de las chimeneas. `glow_light_alpha: 0.1` apaga las ventanas de día.

## 6. Antes de entregar

- [ ] La forma general se reconoce en miniatura.
- [ ] No hay tintes sueltos donde no hay casa o árbol.
- [ ] Ningún edificio pisa calles o agua.
- [ ] El mapa se ha guardado, reabierto y sigue igual.
- [ ] La carpeta `texturas` viaja junto al `.mommap`: sin ella se pierden los colores.

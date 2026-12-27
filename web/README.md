# culture/on/air, web edition

Explore what the world is listening to. In a tiny helicopter.

Fly a toy helicopter around a cartoon planet and hear what the country below you is listening to. This is a Three.js and TypeScript rebuild of the Unity project in the parent folder. There is no game engine and no server: it is a static site, and the music comes straight from Deezer.

## Run it

```sh
npm install
npm run dev      # local development
npm run build    # type-checks, then builds a static site in dist/
npm run preview  # serves the build
```

The build uses a relative base, so `dist/` works from any sub-folder. `?at=lat,lon,heading,elevation` starts the flight somewhere else, for example `?at=35.5,137.5,30,60`.

## Controls

| Input | Action |
|---|---|
| W A S D or arrow keys | Fly and turn |
| Space or E / C or Q / scroll wheel | Climb / sink |
| Shift | Turbo |
| V or M | Map view |
| P / N / X | Play or pause / next song / mute |
| Drag | Orbit the camera |

Gamepads work too: left stick to fly, triggers to climb and sink, A for turbo, right stick to orbit, Y for the map. On touch screens there is an on-screen stick and hold buttons for up, down and turbo.

## How it works

### Baked planet data

There is no planet model. `tools/build_planet.py` turns open geodata into a few textures and binary files in `public/planet/`, and the game does the rest on the GPU.

- `color.webp` is a land palette. Blue Marble colours are matched to ten hand-picked biomes, and the land colour is smeared out under the sea so coasts never bleed.
- `shape.webp` holds two channels: a signed distance to the coast (R, within 1.5 degrees) and a signed square root of land height or sea depth (G). Heights come from Terrain Tiles elevation data, reprojected from Web Mercator.
- `relief.webp` stores a tangent-space normal (east and north) and forest density.
- `props.bin` is every tree and building: a packed direction, ground height, type and scale, 10 bytes each.
- `countries.bin` is a run-length encoded country lookup, built from the same index image the Unity project uses. `src/countries.ts` decodes it, answers "which country is here?" on the CPU and uploads it as an integer texture for the shaders.

Textures are 4096 by 2048, with `_2k` versions that small devices load instead.

### Cube-sphere chunks, LOD and GPU displacement

`src/terrain.ts` and `src/world.ts` draw the globe as six cube faces, each split into 16 by 16 chunks. A `tan()` warp keeps the cells close to equal in size. Each frame `ChunkGrid` drops chunks behind the horizon or outside the frustum, then sorts the rest into three levels of detail by distance: 64, 36 or 12 quads per side (about a third fewer on touch devices). Chunks of open sea always use the simplest one. Each level is one instanced draw call, and per-chunk data is just a few vec3 attributes.

The vertex shader builds the sphere position from the chunk coordinates and pushes it out by the height in `shape.webp`, so there is no vertex data for the terrain at all. An extra ring of vertices folds down as a skirt to hide cracks between levels.

### Signed-distance coastlines and toy shading

The fragment shader reads the coast distance as a signed distance field. It adds a little noise to the shoreline close up, then uses it for the land and sea blend, wet sand, foam lines and travelling rings, so coasts stay crisp at any zoom. Hillshading uses the baked normals compared with level ground, which gives a soft painterly relief. The sea adds drifting ice near the poles, moving ripples and a glint of sun. Under the helicopter there is a soft shadow, a landing ring and radio waves.

Meshes elsewhere (the helicopter, trees, towns) share a "toy" shading function in `src/shaders.ts`: wrapped light, cool shadows, a sky bounce and a rim. All models are built in code in `src/models.ts`.

### Vector borders and the light curtain

Borders are drawn as vectors. `tools/build_borders.py` traces each country outline out of the country index image with a contour finder, simplifies it, and nudges coastal stretches just offshore using the coast distance. Each point is flagged as coast, land border, or land border already drawn by the neighbour.

`src/borders.ts` smooths the loops, subdivides them to follow the hills and turns them into ribbons that the vertex shader lifts onto the terrain. All land borders get a faint dashed line. The country that is on air gets a glowing outline and a fence of light that rises from the border, revealed outwards from where you entered.

### Trees and towns

`src/scenery.ts` draws trees, cacti, houses and towers as instanced meshes, bucketed by the same chunks as the terrain. Only chunks on screen are uploaded, packed into 12 bytes per prop, and trees come in three levels of detail. Beyond about 380 units props gradually thin out while the remaining ones grow a little, so forests reach the horizon at a steady cost. Clouds and border tiles are skipped when they are off screen or behind the globe. They grow in with a small bounce, and the rotor wash bends the trees beneath the helicopter.

### Flight model and camera

`src/flight.ts` is an arcade model with a bit of weight. The helicopter moves on the sphere by rotating its "up" vector. Standing still it turns on the spot. The faster it flies, the more a turn becomes a banked carve with a slight slide into the curve. Higher up it covers more ground, so the pace on screen stays the same.

The chase camera keeps its own heading that trails the helicopter, and chooses its pitch so the horizon and the ground directly below both stay in frame. Turbo widens the field of view, pulls the camera in a little and adds shake. The sun is attached to the camera's left shoulder, so it is always a bright morning.

### Turbo effects and synthesised sound

Turbo adds flames, a shockwave ring, a camera kick and speed streaks (`src/wind.ts`). The sounds are made at runtime with WebAudio from one second of noise through filters, plus a single oscillator for the thump: the static between stations, the ignition whoosh and the rush of air while turbo is held. There are no audio files for effects. Songs play through a normal audio element and fade between tracks.

### Deezer without a server

Deezer sends no CORS headers but does support JSONP, so `src/radio.ts` loads its API through script tags. Each country in `src/countries.json` has a playlist id. If a playlist fails, the radio searches for "Top 100" plus the country name, then falls back to a worldwide playlist. As soon as you fly over a new country, its playlist starts loading while the game offers to tune in. Preview links are signed and expire, so cached lists are reused for five minutes only. Broken tracks are skipped and replaced from spare ones.

### The Air Tune Curator

The radio host is not a real-time model. It was modelled, groomed and lit in Blender, then rendered with Cycles through Blender's `bpy` Python module (`tools/build_curator.py`). Three short loops are rendered: idle, talk and wave. Each starts and ends in the same pose, so they chain without a jump. `tools/pack_curator.py` packs the frames into 8-column WebP sprite sheets, at 480 px and a smaller 312 px for touch devices. `src/curator.ts` plays them on a 2D canvas at 24 frames per second, picking the clip from what the host is saying.

To rebuild the sheets, install `bpy` (and numpy and Pillow), run `tools/build_curator.py` to render the frames (`--frames "idle:*,talk:*,wave:*"`), then pack them with `tools/pack_curator.py FRAMES_DIR public/img/curator`.

### Keeping it fast

The ground shader is the most expensive part of a frame, so its noise is not computed but read from a small tiling 3D texture (`src/shaders.ts`): one fetch instead of eight hashes. Solid things are drawn before the ground, and the sky comes last, so hidden pixels are not shaded. Ground textures are read from blurrier mip levels in the distance, which hides the simpler models there and costs less, with some haze and fine grain on top. All shaders are compiled before the game starts.

### Adaptive resolution, touch and gamepad

The resolution starts at the device's own, up to 4 million pixels (1.1 million on touch devices). `src/resolution.ts` lowers it in steps when the game drops below about 55 fps and raises it again once things are calm. If fewer pixels do not help, because the browser caps the frame rate for example, it goes back up. Touch devices and GPUs with small textures also use the 2k maps and fewer props. Keyboard, gamepad and touch are merged into one set of controls in `src/input.ts`, with a dead zone on the sticks.

## Rebuilding the map data

You only need this to change how the world looks. The baked files are already in `public/planet/`.

```sh
python3 -m venv .venv && .venv/bin/pip install numpy scipy pillow pyshp contourpy
.venv/bin/python tools/build_planet.py <source-dir> <country-index-png> public/planet
.venv/bin/python tools/build_borders.py <country-index-png> src/countries.json public/planet
```

The source folder needs elevation tiles, NASA Blue Marble and Natural Earth data, as described at the top of `tools/build_planet.py`. The country index image is `Assets/data/CountryIndicesWithOcean.png` in the repository root. Run the planet script first, because the borders script uses its output.

## Credits

Coastlines, borders and cities: Natural Earth (public domain). Land cover: NASA Blue Marble.
Elevation: Terrain Tiles on AWS (Mapzen / Tilezen; includes SRTM, GMTED2010, ETOPO1 and
[others](https://github.com/tilezen/joerd/blob/master/docs/attribution.md)). Font: Jost (SIL Open Font License).
Music previews: Deezer.

Made by [Florian König](https://koeni.dev).

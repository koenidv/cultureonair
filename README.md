# culture/on/air

Explore what the world is listening to. In a tiny helicopter.

**[Play it in your browser](https://koeni.dev/projects/cultureonair/)**

culture/on/air is a small game. You fly a toy helicopter around a cartoon Earth, and the country below you is "on air": a light curtain rises along its border and a radio host introduces what people there are listening to. The music comes from Deezer's national playlists, as 30-second previews. Cross a border and the station changes.

There are two versions of the game in this repository.

| Version | Where | Stack |
|---|---|---|
| Unity original | repo root (`Assets/`, `Packages/`, `ProjectSettings/`) | Unity 6, C# |
| Web rebuild | [`web/`](web/) | Three.js, TypeScript, Vite |

The Unity project came first. It was made as a university class assignment. The web version is a rebuild of the same idea that runs in any modern browser with no install. It keeps the same world: the planet has the same radius (768 units), and the same country index map, `Assets/data/CountryIndicesWithOcean.png`, is the source of the web version's country lookup and borders. The web version has its own renderer, flight model and tooling. Its details are in [`web/README.md`](web/README.md).

## Run the Unity version

1. Install Unity 6 (the project was last saved with 6000.3.12f1) through Unity Hub.
2. Open the repository root as a project.
3. Open `Assets/GameScene.unity` and press Play.

## Run the web version

```sh
cd web
npm install
npm run dev
```

`npm run build` makes a static site in `web/dist/`. Controls, build options and the technology behind it are in [`web/README.md`](web/README.md).

## A tour of the Unity code

- `Assets/input/Player.cs` moves the helicopter on a sphere: it keeps the player at the world radius plus an elevation, with smoothed speed, turning, climbing and boost.
- `Assets/GameCamera.cs` is the chase camera. It uses the small spring helper in `Assets/types/LinearSpring.cs`.
- `Assets/planet/CountryLookup.cs` answers "which country is under this coordinate?". The country index map stores one country id per pixel. Lookup samples it on the GPU through the compute shader `CountryIndex.compute` when compute shaders are supported, and falls back to reading the texture on the CPU.
- `Assets/data/CountriesLoader.cs` reads `Assets/data/countries.json`, which maps each country to a Deezer playlist. The Python scripts in `scripts/` help keep those playlist ids up to date.
- `Assets/deezer/` fetches the playlists and previews with `UnityWebRequest` and plays them. Requests go through a small CORS proxy.
- `Assets/DialogController.cs` and `Assets/data/DialogMessages.cs` drive the host's speech bubbles.
- `Assets/input/` uses Unity's Input System, with an on-screen stick for touch devices. `Assets/Plugins/detectMobile.jslib` is a small WebGL plugin for telling mobile browsers apart.
- The planet itself is a baked model with baked textures (`Assets/models/`) plus an atmosphere shader graph (`Assets/planet/Atmosphere.shadergraph`).

Some folders in `Assets/` are third-party packages (the star skybox, the water texture, UniGLTF, a JSON library and a spinner). They keep their own licences.

## Credits

The web version's credits for map data, fonts and music are listed in [`web/README.md`](web/README.md). Music previews come from Deezer.

Made by [Florian König](https://koeni.dev).

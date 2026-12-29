# Overclock.js

Run `node start.js` from this folder with Node.js 22. Open [the local game](http://127.0.0.1:6021/) in Chrome with WebGPU available. Edit [game/main.js](game/main.js) and reload. Run `node build.js` to build the static game in `dist/`.

## Where to begin

- **Browser** · [engine/browser.js](engine/browser.js) loads features on demand. From `game/main.js`, use `import { world } from '../engine/browser.js'` and then `const { createWorld } = await world()`. Read the starter for setup, updates and shutdown.
- **Server** · [engine/server.js](engine/server.js) ([exports](API.md#server)). The starter serves static files. For multiplayer, import `gamePage` from [start.js](start.js) and call `await startWorldServer({port:6021, serve:gamePage()})` in your own Node entry instead. The server binds to loopback. Use matching maps, rules and simulation settings at both ends. Games own actions, checkpoints and persistent saves.
- **Tools** · [engine/tools.js](engine/tools.js) ([exports](API.md#tools)) runs under Node.js. Keep source assets outside `game/`. Cook game-ready files into it. The [build.js](build.js) command includes everything in that public directory. Host the resulting static site with JavaScript and Wasm MIME types. Run multiplayer separately.

### Browser features

[assets](API.md#browser-assets) · [characters](API.md#browser-characters) · [destruction](API.md#browser-destruction) · [dry](API.md#browser-dry) · [effects](API.md#browser-effects) · [feel](API.md#browser-feel) · [geometry](API.md#browser-geometry) · [green](API.md#browser-green) · [ground](API.md#browser-ground) · [landscape](API.md#browser-landscape) · [layered](API.md#browser-layered) · [liquids](API.md#browser-liquids) · [mapEngine](API.md#browser-mapengine) · [models](API.md#browser-models) · [multiplayer](API.md#browser-multiplayer) · [physics](API.md#browser-physics) · [render](API.md#browser-render) · [terrain](API.md#browser-terrain) · [three](API.md#browser-three) · [tsl](API.md#browser-tsl) · [vegetation](API.md#browser-vegetation) · [water](API.md#browser-water) · [weather](API.md#browser-weather) · [world](API.md#browser-world)

## For an agent reviewing a game idea

1. Break the idea into player actions and world requirements. Search [the API](API.md) by feature or symbol and [the module index](MODULES.md) by subject, worker or setting.
2. Open the relevant implementation and a caller if present. Follow imports to check required data, settings, device limits, fallback behavior, frame timing and cleanup. Check who supplies any models, textures and game rules.
3. Give the creator a short assessment for their game. Separate what the code supports, what looks rough or needs a trial, and what is missing or needs game code. Cite file paths and line numbers. Say what you ran and what you inferred. A missing search hit alone cannot establish a gap.

These indexes describe the delivered source at `004354c3c9cd1c44d2dd43d855ba98a97036a996`. After edits, check the source again. [Third-party notices](THIRD_PARTY.md)

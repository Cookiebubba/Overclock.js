# Overclock.js

**A WebGPU game engine built on Three.js.** Build 3D worlds and multiplayer games in plain JavaScript.

[Run it](#run-it) · [First edit](#put-the-sun-on-the-horizon) · [In game](#inside-a-magic-game) · [Agent guide](START.md) · [API](API.md)

![A turquoise wave curls toward the camera in a field of white foam](preview/breaker.jpg)

*At water level in Overclock.js. The screenshots show worlds built with the engine. You start with open ground, a sky and a camera.*

## Run it

Download and unzip the repository, or clone it. With **Node.js 22** and **Chrome with WebGPU**, run this in the project folder.

```sh
node start.js
```

Chrome opens the world. If it stays closed, open [127.0.0.1:6021](http://127.0.0.1:6021/). **Drag** to look, **WASD** to move, **Q / E** to descend or climb.

Everything you need to run offline is included. Keep both `node_modules` folders and skip `npm install` so the bundled libraries stay intact.

### Fly over the ocean

With the server running, open `/game/open-ocean.html` for a [sunset flight](game/open-ocean.html). Drag to look, fly with **WASD**, descend with **Q** and climb with **E**. Hold **Shift** for speed. On touchscreens, drag with one finger to look or two to fly. Pinch to climb and spread to descend.

Set the swell height, time of day and clouds in the panel. **O** looks down from 900 metres with 6 m swells. **R** restores the starting view, **H** hides the controls and **F** toggles fullscreen.

The [example](game/open-ocean/main.js) uses Overclock's WebGPU water and sky when available. Append `?webgl2` to try the WebGL2 fallback or `?webgl2&overhead` for its aerial view. Both use the same [sea and weather settings](game/open-ocean/environment.js).

## Put the sun on the horizon

Add these two lines just below [the settings in game/main.js](game/main.js#L39) and reload.

```js
sun.position.set(0, 1, -24)
settings.cloudlayer = 'fair'
```

Look straight ahead for the low sun and gold-edged clouds. Change `'fair'` to `'storm'` and reload. Explore [the weather presets](engine/src/clouds/kinds.js) or follow [how the world draws the sky](engine/src/render/world.js).

![A towering sunset cloud catches the last light between two snowy peaks](preview/summit.jpg)

*Storm at sunset in a mountain scene. The two-line edit changes the starter sky. The terrain is a separate layer.*

## Build a world

![Sunlight falls across a meadow seen through the needles of a spruce](preview/meadow.jpg)

- **Across the map.** Stream [terrain tiles](API.md#browser-terrain) and [geometry](API.md#browser-geometry) as the camera moves. Mix [dry](API.md#browser-dry) and [green](API.md#browser-green) regions, then add [grass and woodland](API.md#browser-vegetation).
- **At the waterline.** Render [waves and underwater light](API.md#browser-water). Sample the surface from a [shared water model](engine/src/water/shared.js) and apply [buoyancy and drag](engine/src/water/floating.js) to a body.
- **Underfoot.** Animate a [rigged character](API.md#browser-characters), break a [structure](API.md#browser-destruction) and let debris change the [loose ground](API.md#browser-ground). Your game decides which changes persist.

## Inside a magic game

These four screenshots show a game made with Overclock.js. Follow the lanterns from the town gate to a spell fight in the market.

| At the town gate | Lanterns after dark |
| --- | --- |
| ![Lanterns on either side of a raised iron gate](preview/gate.jpg) | ![An empty lane with window light reflected in wet stone](preview/lane.jpg) |

![Lightning hits a blue shield around a hammer-wielding mage beside the market stalls](preview/shield.jpg)

*Lightning in the market. The shield catches the bolt and casts blue light across the wet stone.*

![First-person view of a staff and an outstretched hand as green mist rolls through the square](preview/mist.jpg)

*Casting a spell in the square, seen through the player's eyes.*

The engine handles [character animation](API.md#browser-characters) and [particles, light and impacts](API.md#browser-effects). The town, character designs, spells and combat rules belong to the game.

## What a late player sees

In **Beacon Run**, a two-player game built separately with this engine, the first player broke a gate across a pier. The second joined later, saw the gap, ran through it and won. Both clients agreed on the opening and finish times.

The [room host](engine/src/multiplayer/host.js) sends checkpoints and subsequent edits for objects you register. The [client](engine/src/multiplayer/net/client.js) predicts movement. The game supplies the gate, the rules and the finish line.

## Start your own game

Load features on demand in the [browser](engine/browser.js). Run local multiplayer rooms on the [server](engine/server.js). Use the [offline tools](engine/tools.js) to prepare GLB models, compressed textures and streamed worlds.

Working with a coding agent? Give it your game idea and this prompt.

> Read [START.md](START.md). Trace my idea through the [API](API.md) and [source map](MODULES.md). Show me what already works, what needs a quick experiment and what I need to build. Cite the files and lines. Suggest the smallest playable version.

Run `node build.js` to make a static site in `dist/`. **Everything in `game/` is public.** Keep source art and server code outside it. Run the multiplayer server separately.

## Current limits

- The starter needs WebGPU and a mouse and keyboard. Test your target hardware early. Grass can flicker in motion.
- Multiplayer binds to this machine. Hosting for remote players, accounts and durable saves are up to your game.
- The screenshots span several development builds. The games and their assets are separate. The mountain sequence was captured frame by frame, so the images do not measure play speed.

[MIT license](LICENSE) · [Third-party notices](THIRD_PARTY.md) · [Image credits](THIRD_PARTY.md#readme-images)

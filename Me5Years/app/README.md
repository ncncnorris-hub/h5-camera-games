# Me5Years prototype

"ME AFTER 5 YEARS": a "5 YEARS later" card sits above the player's head. When recording starts, the card turns, shuffles through outcomes and lands on one after 4 s. The player keeps recording their reaction (up to 30 s), then saves or shares. Plain ES modules, no build step. Reuses `../../shell/`.

## Run

From the `H5Games` folder:

```bash
python3 -m http.server 8777 --bind 127.0.0.1
```

| Page | What it is |
| --- | --- |
| `http://localhost:8777/Me5Years/app/` | The game |
| `http://localhost:8777/Me5Years/app/editor.html` | Deck editor |

| URL parameter | Effect |
| --- | --- |
| `demo=1` | Drawn stand-in instead of the camera, for desktop |
| `debug=1` | Overlay with state, fps, canvas, camera, mic, deck and recording format |
| `mic=0` | Don't ask for the microphone |
| `deck=default` | Ignore local editor changes and use the shipped `deck.json` |

## Cards

The deck lives in `deck.json`: the title, the cover text, and a list of cards `{ id, label, image, weight }`.

- `label` is the caption drawn on the card. Leave it empty when the art already says it (RIP).
- `image` is a path relative to `deck.json`, or a `data:` URL for images uploaded in the editor.
- `weight` sets how likely a card is to land. A card with `0` still flickers past but never lands.

**Editing:** the editor lets you change the title and cover, and add, edit or delete cards. Uploaded images are centre-cropped to 512 px squares. Every change is saved in that browser right away and is picked up by the game in the same browser. To ship your changes, use **Export** and replace `Me5Years/app/deck.json` with the downloaded file. **Reset** drops the local changes.

**Art:** the full-size art is in `../assets/cards/*.png`, made with Codex from `../art/cards.md`. The game loads the 512 px JPEGs next to them, which `sh Me5Years/art/build-cards.sh` creates. A card whose image is missing is drawn as a grey placeholder.

## Files

| Path | What it is |
| --- | --- |
| `card.js` | Card faces, title, perspective flip, roll timeline |
| `effect.js` | Per-frame drawing: camera, title and card |
| `deck.js` | Loading, saving and validating the deck, image upload |
| `main.js` | Screens, recording, lifecycle, save/share |
| `editor.*` | Deck editor |

# TimeWarpScan prototype

The playable prototype: camera → countdown → scan → result, with no final art. Plain ES modules, no build step.

## Run

From the `H5Games` folder:

```bash
python3 -m http.server 8777 --bind 127.0.0.1
```

Open `http://localhost:8777/TimeWarpScan/app/`. Phones need HTTPS for the camera, so test on devices through a hosted HTTPS URL or the app's WebView.

| URL parameter | Effect |
| --- | --- |
| `demo=1` | Moving colour bars instead of the camera, for trying the flow on a desktop |
| `debug=1` | Overlay with state, fps, canvas size, camera, recording format and bridge |

## Files

| Path | What it is |
| --- | --- |
| `../../shell/bridge.js` | `H5GameBridge` adapter, chunked file transfer, browser mock |
| `../../shell/camera.js` | Front/back camera and error classification |
| `../../shell/recorder.js` | Canvas + audio → MediaRecorder, format fallback |
| `../../shell/audio.js` | Countdown beeps and a placeholder music loop |
| `scan.js` | The scan effect engine and the demo source |
| `main.js` | Screens, controls, lifecycle, save/share |

The `shell/` modules are meant to be reused by later camera games. Host `H5Games/` as one site so the relative imports resolve.

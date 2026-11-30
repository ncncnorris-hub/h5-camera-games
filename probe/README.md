# WebView Probe

A single-file test page (`index.html`) for the app team. Load it inside the app's WebView to check that camera games will work there before the full game exists. It follows the TimeWarpScan spec (bridge `H5GameBridge`, v1).

## Hosting

Serve `index.html` over **HTTPS** from the same host the games will use. Camera access needs a secure origin. There are no other files and no network calls.

## What "Run tests" checks

| Result | Passes when |
| --- | --- |
| Environment | Page is a secure context; shows WebView version and safe-area insets |
| Bridge getEnv | The app's bridge answers (yellow = no bridge found, browser mock used) |
| Bridge requestCamera | Returns `granted` |
| Camera start (front) | `getUserMedia` starts the front camera; shows resolution and time to first frame |
| Recording formats | `MediaRecorder` supports MP4 (yellow = WebM only, red = no recording) |
| Preview frame rate | ≥ 24 fps |
| Scan frame rate | ≥ 24 fps during a real 5 s scan, which also shows the effect on screen |
| Still image | 720 × 1280 JPEG produced |
| Recorded video | Clip records, plays back, and reports its format, size, length and audio |

If the camera fails, the page still runs the frame-rate and recording tests on a generated pattern, labelled "(synthetic)".

## Manual checks

- **saveMedia video / image, share video:** sends the file in 512 KB `fileChunk` calls, then calls `saveMedia` or `share`. Confirm the file shows up in the photo library or share sheet.
- **openSettings, haptic, close:** each calls the bridge method once.
- **Lifecycle:** send the app to the background and back. The log should show `pause` / `resume` (and `visibilitychange`), with the camera stopped and restarted. On Android, press Back: the log should show a `back` event.
- **Flip camera:** starts the back camera.

## Sending results back

**Copy report** copies a JSON report of every result and lifecycle event. **Send via track** sends the same JSON through the bridge's `track` method as event `probe_report`. Please send one report per device in the test matrix.

## Running locally

```bash
python3 -m http.server 8777 --bind 127.0.0.1
```

Then open `http://localhost:8777/probe/`. Without an app bridge, the page uses a built-in mock: save downloads the file, and share uses the Web Share API.

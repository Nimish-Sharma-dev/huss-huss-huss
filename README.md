# Huss — one-minute hand challenge

A full-screen camera challenge that counts distinct palm strokes. Each hand has its own count and colored wrist-to-palm line. The total triggers a centered **HUS! HUS! HUS!** at the selected interval.

## Run locally

~~~sh
npm install
npm run dev
~~~

Open the URL printed by Vite, enable the camera, and start a round. Camera access requires localhost or HTTPS. The video stays in the browser. The first start downloads the MediaPipe model and Wasm runtime from Google Cloud Storage and jsDelivr.

## Deploy

Connect the repository to Vercel or Netlify. Use `npm run build` as the build command and `dist` as the output directory.

GitHub Pages is also configured. Every push to `main` builds and publishes the app through the **Deploy to GitHub Pages** workflow.

## Tracking

MediaPipe Hand Landmarker supplies the wrist and the bases of the fingers. The app uses those points to calculate a palm reference and draws only the wrist-to-palm line. It does not use fingertip positions or finger gestures for counting.

The tracker matches observations to left and right hands using predicted position and handedness. Each hand counts a stroke after sufficient displacement and waits for a direction reversal before counting again. Brief missing observations preserve identity, while longer gaps rearm the stroke detector without changing the score. The camera pipeline skips stale frames while inference is busy. It prefers a worker and falls back to the main thread if worker initialization or inference fails.

Open **Debug** during a round to see processing rate, inference time, each hand's state, displacement, velocity, and handedness confidence. The MediaPipe API exposes handedness confidence, not a separate detection confidence score. The displacement and minimum interval controls can be tuned there. Defaults are in `src/motion.js`.

Very fast movements can still be missed between camera frames. Occlusion and overlapping hands can make identity ambiguous. The frame rate depends on the camera and device, and the main thread fallback can make the interface less responsive.

## Checks

~~~sh
npm test
npm run build
~~~

The automated tests exercise synthetic slow and fast strokes, stationary noise, simultaneous hands, temporary gaps, crossing identities, and fingertip independence. They do not measure real camera accuracy. Use the live debug panel to check the actual device and tune thresholds.

# Huss — one-minute hand challenge

A full-screen, browser-based movement challenge with a frosted glass interface. The user enables their camera, enters a team name, and starts a 60-second round. MediaPipe tracks up to two hands locally in the browser, with pose wrist tracking as a fallback when a hand is too far away for detailed landmarks. A small outward wrist movement increments the center counter; it rearms when the wrist returns near its starting point. A centered “HUS!” animation and spoken “Huss! Huss!” cue appear every 10 or 15 pushes.

## Run locally

```bash
npm install
npm run dev
```

Open the local URL printed by Vite and allow camera access. Camera access requires HTTPS in production (localhost is allowed for local development). Video is processed in the browser and is not uploaded by this app.

## Deploy

Both Vercel and Netlify support this Vite project with no additional configuration:

- Build command: `npm run build`
- Output directory: `dist`

Connect the repository to Vercel or Netlify, select Vite if prompted, and deploy. Alternatively, run `npm run build` and publish the generated `dist` directory.

The first camera start downloads the hand and pose tracking models from Google Cloud Storage and the WASM runtime from jsDelivr, so those endpoints must be reachable. Push counting uses vertical wrist movement as a gesture proxy; keep your arm visible and use a clear down-and-return motion.


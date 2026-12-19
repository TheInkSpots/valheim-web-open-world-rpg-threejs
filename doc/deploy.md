### 1. Build to `docs/` and Deploy to GitHub Pages

Your repo remote is `https://github.com/TheInkSpots/valheim-web-open-world-rpg-threejs.git`, so pass `--base=./` (or `--base=/valheim-web-open-world-rpg-threejs/`) and `--outDir docs` to Vite:

```bash
# Typecheck + build into docs/index.html (with relative asset paths for GitHub Pages)
pnpm exec tsc --noEmit && pnpm exec vite build --outDir docs --base=./
```

If you are connecting to a remote/tunneled signaling server from GitHub Pages, **bake `VITE_SIGNALING_URL` in at build time** (read in [SignalingClient.ts](file:///Users/momo1971/workspace/valheim-web-open-world-rpg-threejs/src/net/SignalingClient.ts#L29-L37)):

```bash
VITE_SIGNALING_URL=wss://handled-carried-partially-feat.trycloudflare.com pnpm exec vite build --outDir docs --base=./
```handled-carried-partially-feat

Then commit and push `docs/` to GitHub:

```bash
git add docs
git commit -m "Build site to docs/ for GitHub Pages"
git push
```

In GitHub: **Settings → Pages → Build and deployment → Deploy from a branch → `main` (or your default branch) → `/docs` → Save.**

---

### 2. Opening a Signaling Server for Your Friend — Do You Need Cloudflare Tunnel?

It depends on **how your friend opens the game**:

#### Case A: Same LAN / Internal Network (No Cloudflare Tunnel Needed)
If you and your friend are on the same Wi-Fi/LAN or VPN:
1. Run the signaling server bound to all interfaces (`HOST=0.0.0.0`):
   ```bash
   HOST=0.0.0.0 PORT=8080 pnpm run server
   ```
   *(By default [signalingServer.ts](file:///Users/momo1971/workspace/valheim-web-open-world-rpg-threejs/server/signalingServer.ts#L267-L273) binds to `127.0.0.1:8080`.)*
2. Find your machine's LAN IP (e.g. `192.168.1.50` via `ipconfig getifaddr en0` on macOS).
3. Either run Vite dev server for both of you (`VITE_SIGNALING_URL=ws://192.168.1.50:8080 pnpm exec vite --host 0.0.0.0 --port 5173`), or allow TCP port `8080` through your firewall.

*(Note: browsers block `ws://` from an `https://` page as Mixed Content, so Case A should be opened via `http://192.168.1.50:5173`, not GitHub Pages.)*

#### Case B: Playing via GitHub Pages (`https://...`) or Over the Internet (Use Cloudflare Tunnel)
Because GitHub Pages is HTTPS, the signaling URL **must be `wss://`**. Without a public server/reverse proxy, **Cloudflare Tunnel is the simplest way**:

1. Start the signaling server locally:
   ```bash
   HOST=127.0.0.1 PORT=8080 pnpm run server
   ```
2. Expose port `8080` over HTTPS/WSS with a quick tunnel:
   ```bash
   cloudflared tunnel --url http://127.0.0.1:8080
   ```
   Copy the generated `https://xxxx.trycloudflare.com` URL and use it with `wss://xxxx.trycloudflare.com` when building `docs/`:
   ```bash
   VITE_SIGNALING_URL=wss://xxxx.trycloudflare.com \
     pnpm exec vite build --outDir docs --base=./
   ```
   Then commit & push `docs/`.

> **Tips:**
> - **STUN/TURN:** On the same LAN or standard home routers, WebRTC connects directly using the built-in STUN server (`stun:stun.l.google.com:19302`). If a friend is behind a strict corporate/symmetric NAT, you would also need a TURN server (`TURN_SECRET` env var in [signalingServer.ts](file:///Users/momo1971/workspace/valheim-web-open-world-rpg-threejs/server/signalingServer.ts#L76-L81)).
> - **Permanent URL:** Quick tunnels (`trycloudflare.com`) change URL every restart; for a fixed URL, either set up a **named Cloudflare Tunnel** on your own domain or deploy [signalingServer.ts](file:///Users/momo1971/workspace/valheim-web-open-world-rpg-threejs/server/signalingServer.ts) to a small Node host (e.g., Fly.io, Render, or Railway).

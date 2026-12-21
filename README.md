# Just Saying!

A real-time multiplayer party game with a Node.js, Express, and Socket.IO backend and a static HTML frontend.

## Run locally

Requires Node.js 18 or newer.

```powershell
cd Backend
npm install
npm start
```

Open `http://localhost:3000`. The backend serves the sibling `Frontend/` directory.

## Deploy to Vercel

The root `vercel.json` serves `Frontend/` as static files. Requests under `/api/` are handled by the Vercel function in `api/`, including the Socket.IO WebSocket endpoint.

Room and player state currently lives in server memory. Vercel can run multiple function instances, so reliable multiplayer across instances requires moving this state and Socket.IO event sharing to a shared store before scaling.

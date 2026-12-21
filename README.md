# Just Saying!

A real-time multiplayer party game with a Node.js, Express, and Socket.IO backend and a static HTML frontend.

## Run locally

Requires Node.js 18 or newer.

```powershell
npm install
npm start
```

Open `http://localhost:3000`. The backend serves the sibling `Frontend/` directory.

## Deploy to Vercel

The root `vercel.json` serves `Frontend/` as static files. Requests under `/api/` are handled by the Vercel function in `api/`, including the Socket.IO endpoint.

Multiplayer state and Socket.IO broadcasts are shared through Upstash Redis. Preview and Production use separate Redis namespaces, even when connected to the same database. In the Vercel project:

1. Create an Upstash Redis database on the Free plan and connect it to the project for Production and Preview.
2. Name the connection `UPSTASH` so Vercel provides `UPSTASH_REDIS_URL`.
3. Redeploy after connecting the database so the function receives the Redis environment variables.

The Free plan currently includes 500,000 commands per month and 250 MB of data. Local development works without Redis but uses only in-memory state, so it is not shared across processes.

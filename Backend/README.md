# Just Saying! — Backend

Real-time multiplayer backend for **Just Saying!**, built with **Node.js**, **Express**, and **Socket.IO** using clean in-memory models (no database setup required to run).

## Folder Structure

```text
Backend/
├── server.js
├── routes/
│   └── roomRoutes.js
├── sockets/
│   └── gameSocket.js
├── models/
│   ├── User.js
│   ├── Room.js
│   └── Game.js
├── utils/
│   └── gameLogic.js
├── package.json
└── README.md
```

## Setup & Run

> On Windows PowerShell where `npm.ps1` may be blocked by execution policy, use `npm.cmd`.

```powershell
npm.cmd install
npm.cmd start
```

For auto-restart during development:

```powershell
npm.cmd run dev
```

Default server URL: `http://localhost:3000`  
Optional environment variables:
- `PORT` (default: `3000`)
- `CLIENT_ORIGIN` (default: `*` — set to your frontend origin if you want to restrict CORS)

If a sibling `../frontend` (or `../Frontend`) directory exists next to `Backend/`, `server.js` automatically serves its static files too.

## REST API (`/api`)

| Method | Endpoint | Purpose |
| --- | --- | --- |
| `GET` | `/api/health` | Server health check |
| `GET` | `/api/rooms` | List active rooms (supports `?status=waiting`) |
| `POST` | `/api/rooms` | Create a room (`{ hostName, maxPlayers?, totalRounds?, answerTimeSeconds?, votingTimeSeconds? }`) |
| `GET` | `/api/rooms/:code` | Fetch full room state by room code |
| `POST` | `/api/rooms/:code/join` | Validate/join a room (`{ playerName, playerId? }`) |
| `GET` | `/api/rooms/:code/results` | Fetch leaderboard and round history (`results.html`) |
| `PATCH` | `/api/rooms/:code/settings` | Host updates room settings while in lobby |
| `DELETE` | `/api/rooms/:code` | Host closes and deletes a room |

## Socket.IO Events

### Client → Server
All events support an optional acknowledgment callback `(res) => {}` returning `{ ok, ... }`.

- `room:create` `{ hostName, settings? }` — Create room directly via socket
- `room:join` `{ roomCode, playerName?, playerId? }` — Join or reconnect (safe across `lobby.html` → `game.html` → `results.html`)
- `room:leave` — Leave current room
- `player:ready` `{ isReady? }` — Toggle ready status in lobby
- `room:updateSettings` `{ maxPlayers?, totalRounds?, answerTimeSeconds?, votingTimeSeconds? }` — Host only
- `game:start` `{ customPrompts? }` — Host starts the game
- `game:submitAnswer` `{ answer }` — Submit an answer during the `answering` phase
- `game:submitVote` `{ targetPlayerId }` — Vote during the `voting` phase (self-voting blocked when 2+ answers exist)
- `game:nextRound` — Host moves from round results to the next round
- `game:restart` — Host resets room back to lobby
- `game:chat` `{ message }` — Send a chat message in the room

### Server → Client
- `room:updated` — Full room state snapshot (players, settings, game phase, leaderboard)
- `room:playerJoined` / `room:playerLeft` / `room:closed`
- `game:started`
- `game:phaseChanged` — `{ phase, round, totalRounds, prompt?, submissions?, roundResult?, phaseEndsAt? }`
- `game:answerProgress` — `{ submittedCount, totalPlayers, submittedPlayerIds }`
- `game:voteProgress` — `{ voteCount, totalVoters, votedPlayerIds }`
- `game:roundResults` — Tallied answers, voters, winners, score updates, leaderboard
- `game:finished` — Final leaderboard and round history
- `game:restarted`
- `game:chatMessage`

## Multi-Page Frontend Tip

Store `playerId` and `roomCode` in `sessionStorage` or `localStorage` on `index.html` / `lobby.html`, then emit `room:join` with `{ roomCode, playerId }` when `lobby.html`, `game.html`, or `results.html` loads. The backend keeps the room alive for 60 seconds during page transitions so players reconnect seamlessly.

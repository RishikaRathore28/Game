const User = require('../models/User');
const Room = require('../models/Room');
const Game = require('../models/Game');
const { sanitizeText } = require('../utils/gameLogic');
const { withGameState } = require('../services/gameStateStore');

const roomTimers = new Map();
const cleanupTimers = new Map();
const hostReassignTimers = new Map();

function clearHostReassignTimer(playerId) {
  const existing = hostReassignTimers.get(playerId);
  if (existing) {
    clearTimeout(existing);
    hostReassignTimers.delete(playerId);
  }
}

function scheduleHostReassignTimer(playerId, roomCode, durationMs, callback) {
  clearHostReassignTimer(playerId);
  const timer = setTimeout(() => {
    hostReassignTimers.delete(playerId);
    runBackgroundTask(callback);
  }, durationMs);
  hostReassignTimers.set(playerId, timer);
}

function clearRoomTimer(roomCode) {
  const existing = roomTimers.get(roomCode);
  if (existing) {
    clearTimeout(existing);
    roomTimers.delete(roomCode);
  }
}

function clearCleanupTimer(roomCode) {
  const existing = cleanupTimers.get(roomCode);
  if (existing) {
    clearTimeout(existing);
    cleanupTimers.delete(roomCode);
  }
}

function scheduleCleanupTimer(roomCode, durationMs, callback) {
  clearCleanupTimer(roomCode);
  const timer = setTimeout(() => {
    cleanupTimers.delete(roomCode);
    runBackgroundTask(callback);
  }, durationMs);
  cleanupTimers.set(roomCode, timer);
}

function scheduleRoomTimer(roomCode, durationMs, callback) {
  clearRoomTimer(roomCode);
  const timer = setTimeout(() => {
    roomTimers.delete(roomCode);
    runBackgroundTask(callback);
  }, durationMs);
  roomTimers.set(roomCode, timer);
}

function runBackgroundTask(callback) {
  withGameState(callback).catch((err) => {
    console.error('[Socket Background Task Error]', err);
  });
}

function ack(callback, payload) {
  if (typeof callback === 'function') {
    callback(payload);
  }
}

function emitRoomState(io, room) {
  // Send personalized room snapshots when in the choosing phase so only the
  // chooser sees the random public figure option (like Skribbl).
  if (room.game && room.game.phase === 'choosing' && room.game.currentChooser) {
    for (const p of room.getPlayersArray()) {
      if (p.socketId) {
        io.to(p.socketId).emit('room:updated', room.toJSON(p.id));
      }
    }
    return;
  }
  io.to(room.code).emit('room:updated', room.toJSON());
}

function isPlayerTargetRestricted(room, playerId) {
  return Boolean(
    room &&
      room.game &&
      room.game.currentTarget &&
      room.game.currentTarget.type === 'player' &&
      room.game.currentTarget.id === playerId &&
      room.players.size > 2
  );
}

function startAnsweringPhaseForTarget(io, room, choiceType, targetPlayerId) {
  clearRoomTimer(room.code);
  const info = room.game.selectTarget(
    choiceType,
    targetPlayerId,
    room.settings.answerTimeSeconds,
    room.players
  );
  room.status = 'answering';

  io.to(room.code).emit('game:phaseChanged', {
    phase: 'answering',
    round: info.round,
    totalRounds: room.game.totalRounds,
    prompt: info.prompt,
    target: info.target,
    phaseEndsAt: info.phaseEndsAt,
  });
  emitRoomState(io, room);

  scheduleRoomTimer(room.code, room.settings.answerTimeSeconds * 1000, () => {
    const activeRoom = Room.findByCode(room.code);
    if (!activeRoom || !activeRoom.game || activeRoom.game.phase !== 'answering') return;
    moveToVotingOrResults(io, activeRoom);
  });
}

function autoPickTarget(io, room) {
  if (!room || !room.game || room.game.phase !== 'choosing') return;
  const players = room.getConnectedPlayers();
  const pickPublicFigure = players.length === 0 || Math.random() < 0.5;
  if (pickPublicFigure) {
    startAnsweringPhaseForTarget(io, room, 'public_figure', null);
  } else {
    const randomPlayer = players[Math.floor(Math.random() * players.length)];
    startAnsweringPhaseForTarget(io, room, 'player', randomPlayer.id);
  }
}

function startAnsweringRound(io, room) {
  const chooseSeconds = room.settings.chooseTimeSeconds || 20;
  const chooseInfo = room.game.startChoosingPhase(chooseSeconds, room.players);
  if (chooseInfo.finished) {
    room.status = 'finished';
    clearRoomTimer(room.code);
    io.to(room.code).emit('game:finished', {
      roomCode: room.code,
      leaderboard: room.game.toPublicJSON(room.players).leaderboard,
      history: room.game.history,
    });
    emitRoomState(io, room);
    return;
  }

  room.status = 'choosing';
  io.to(room.code).emit('game:phaseChanged', {
    phase: 'choosing',
    round: chooseInfo.round,
    totalRounds: room.game.totalRounds,
    chooser: chooseInfo.chooser,
    phaseEndsAt: chooseInfo.phaseEndsAt,
  });
  emitRoomState(io, room);

  scheduleRoomTimer(room.code, chooseSeconds * 1000, () => {
    const activeRoom = Room.findByCode(room.code);
    if (!activeRoom || !activeRoom.game || activeRoom.game.phase !== 'choosing') return;
    autoPickTarget(io, activeRoom);
  });
}

function ensureRandomRoomAutoStarted(io, room) {
  if (!room || !room.isRandomRoom || room.status !== 'waiting') return;
  if (room.players.size < room.settings.minPlayers) return;

  for (const p of room.getPlayersArray()) {
    p.resetForNewGame();
  }

  room.game = new Game({
    roomCode: room.code,
    totalRounds: room.settings.totalRounds,
  });

  io.to(room.code).emit('game:started', {
    roomCode: room.code,
    totalRounds: room.settings.totalRounds,
  });

  startAnsweringRound(io, room);
}

function moveToVotingOrResults(io, room) {
  clearRoomTimer(room.code);

  // If no answers were submitted, finalize round right away with empty results
  if (room.game.answers.size === 0) {
    finalizeCurrentRound(io, room);
    return;
  }

  const votingInfo = room.game.startVotingPhase(
    room.settings.votingTimeSeconds,
    room.players,
    room.settings.anonymousVoting
  );
  room.status = 'voting';

  io.to(room.code).emit('game:phaseChanged', {
    phase: 'voting',
    round: room.game.currentRound,
    totalRounds: room.game.totalRounds,
    prompt: room.game.currentPrompt,
    target: room.game.currentTarget,
    submissions: votingInfo.submissions,
    phaseEndsAt: votingInfo.phaseEndsAt,
  });
  emitRoomState(io, room);

  scheduleRoomTimer(room.code, room.settings.votingTimeSeconds * 1000, () => {
    const activeRoom = Room.findByCode(room.code);
    if (!activeRoom || !activeRoom.game || activeRoom.game.phase !== 'voting') return;
    finalizeCurrentRound(io, activeRoom);
  });
}

function finalizeCurrentRound(io, room) {
  clearRoomTimer(room.code);
  const roundResult = room.game.finalizeRound(room.players);

  if (room.game.phase === 'finished') {
    room.status = 'finished';
    io.to(room.code).emit('game:roundResults', roundResult);
    io.to(room.code).emit('game:finished', {
      roomCode: room.code,
      leaderboard: roundResult.leaderboard,
      history: room.game.history,
    });
  } else {
    room.status = 'results';
    io.to(room.code).emit('game:roundResults', roundResult);
    io.to(room.code).emit('game:phaseChanged', {
      phase: 'results',
      round: room.game.currentRound,
      totalRounds: room.game.totalRounds,
      roundResult,
    });
  }

  emitRoomState(io, room);
}

function registerGameSocket(io) {
  io.on('connection', (socket) => {
    const registerHandler = socket.on.bind(socket);
    socket.on = (event, handler) =>
      registerHandler(event, (...originalArgs) => {
        const args = originalArgs.slice();
        const lastIndex = args.length - 1;
        const acknowledge =
          lastIndex >= 0 && typeof args[lastIndex] === 'function' ? args[lastIndex] : null;
        let acknowledgement = null;

        if (acknowledge) {
          args[lastIndex] = (...response) => {
            acknowledgement = response;
          };
        }

        withGameState(() => handler(...args))
          .then(() => {
            if (acknowledge && acknowledgement) acknowledge(...acknowledgement);
          })
          .catch((err) => {
            console.error('[Socket State Error]', err);
            if (acknowledge) {
              acknowledge({ ok: false, error: 'Unable to process game state.' });
            }
          });
      });

    // Helper to resolve current player and room for this socket
    const getContext = () => {
      const player = User.findById(socket.data.playerId) || User.findBySocketId(socket.id);
      if (!player) return { player: null, room: null };
      const room = Room.findByCode(player.roomCode || socket.data.roomCode);
      return { player, room };
    };

    // Create a room directly over sockets (alternative to POST /api/rooms)
    socket.on('room:create', (payload = {}, callback) => {
      try {
        const hostName = sanitizeText(payload.hostName || payload.playerName, 24);
        if (!hostName) {
          return ack(callback, { ok: false, error: 'Player name is required.' });
        }

        const host = User.create({
          name: hostName,
          emoji: sanitizeText(payload.emoji, 8) || '😎',
          socketId: socket.id,
          isHost: true,
        });

        const room = Room.create({
          hostId: host.id,
          settings: payload.settings || {},
        });
        room.updateSettings(payload.settings || payload);
        try {
          room.addPlayer(host);
        } catch (addErr) {
          User.deleteById(host.id);
          Room.deleteByCode(room.code);
          throw addErr;
        }

        socket.data.playerId = host.id;
        socket.data.roomCode = room.code;
        socket.join(room.code);

        emitRoomState(io, room);
        return ack(callback, { ok: true, room: room.toJSON(), player: host.toJSON() });
      } catch (err) {
        return ack(callback, { ok: false, error: err.message });
      }
    });

    // Join or reconnect to an existing room
    socket.on('room:join', (payload = {}, callback) => {
      try {
        const roomCode = sanitizeText(payload.roomCode, 10).toUpperCase();
        const room = Room.findByCode(roomCode);
        if (!room) {
          return ack(callback, { ok: false, error: 'Room not found.' });
        }

        let player = payload.playerId ? room.getPlayer(payload.playerId) : null;

        if (player) {
          clearHostReassignTimer(player.id);
          player.socketId = socket.id;
          player.isConnected = true;
          room.touch();
        } else {
          const playerName = sanitizeText(payload.playerName, 24);
          if (!playerName) {
            return ack(callback, { ok: false, error: 'Player name is required.' });
          }

          if (room.status !== 'waiting' && !(room.isRandomRoom && room.status !== 'finished')) {
            return ack(callback, { ok: false, error: 'Game has already started in this room.' });
          }

          if (room.getPlayerByName(playerName)) {
            return ack(callback, { ok: false, error: 'That name is already taken in this room.' });
          }

          player = User.create({
            name: playerName,
            emoji: sanitizeText(payload.emoji, 8) || '😎',
            socketId: socket.id,
            roomCode: room.code,
            isHost: false,
          });
          try {
            room.addPlayer(player);
          } catch (addErr) {
            User.deleteById(player.id);
            throw addErr;
          }
        }

        socket.data.playerId = player.id;
        socket.data.roomCode = room.code;
        socket.join(room.code);
        clearCleanupTimer(room.code);

        socket.to(room.code).emit('room:playerJoined', { player: player.toJSON() });

        // Auto-start random rooms directly into gameplay as soon as 2+ players join
        if (room.isRandomRoom && room.status === 'waiting' && room.players.size >= room.settings.minPlayers) {
          ensureRandomRoomAutoStarted(io, room);
        } else {
          emitRoomState(io, room);
        }

        return ack(callback, { ok: true, room: room.toJSON(player.id), player: player.toJSON() });
      } catch (err) {
        return ack(callback, { ok: false, error: err.message });
      }
    });

    // Leave room voluntarily
    socket.on('room:leave', (callback) => {
      const { player, room } = getContext();
      if (!player || !room) {
        return ack(callback, { ok: true });
      }

      socket.leave(room.code);
      room.removePlayer(player.id);
      User.deleteById(player.id);
      socket.data.playerId = null;
      socket.data.roomCode = null;

      if (room.isEmpty()) {
        clearRoomTimer(room.code);
        clearCleanupTimer(room.code);
        Room.deleteByCode(room.code);
      } else {
        io.to(room.code).emit('room:playerLeft', {
          playerId: player.id,
          playerName: player.name,
        });
        emitRoomState(io, room);
      }

      return ack(callback, { ok: true });
    });

    // Toggle ready state in lobby
    socket.on('player:ready', (payload = {}, callback) => {
      const { player, room } = getContext();
      if (!player || !room) {
        return ack(callback, { ok: false, error: 'You are not in a room.' });
      }

      player.isReady =
        payload.isReady !== undefined ? Boolean(payload.isReady) : !player.isReady;
      room.touch();
      emitRoomState(io, room);

      return ack(callback, { ok: true, isReady: player.isReady });
    });

    // Host updates room settings in lobby
    socket.on('room:updateSettings', (payload = {}, callback) => {
      const { player, room } = getContext();
      if (!player || !room) {
        return ack(callback, { ok: false, error: 'You are not in a room.' });
      }
      if (!player.isHost) {
        return ack(callback, { ok: false, error: 'Only the host can update settings.' });
      }
      if (room.status !== 'waiting') {
        return ack(callback, { ok: false, error: 'Cannot change settings during a game.' });
      }

      const settings = room.updateSettings(payload);
      emitRoomState(io, room);
      return ack(callback, { ok: true, settings });
    });

    // Host starts the game
    socket.on('game:start', (payload = {}, callback) => {
      const { player, room } = getContext();
      if (!player || !room) {
        return ack(callback, { ok: false, error: 'You are not in a room.' });
      }
      if (!player.isHost) {
        return ack(callback, { ok: false, error: 'Only the host can start the game.' });
      }
      if (room.players.size < room.settings.minPlayers) {
        return ack(callback, {
          ok: false,
          error: `At least ${room.settings.minPlayers} players are required to start.`,
        });
      }

      for (const p of room.getPlayersArray()) {
        p.resetForNewGame();
      }

      room.game = new Game({
        roomCode: room.code,
        totalRounds: room.settings.totalRounds,
        customPrompts: payload.customPrompts,
      });

      io.to(room.code).emit('game:started', {
        roomCode: room.code,
        totalRounds: room.settings.totalRounds,
      });

      startAnsweringRound(io, room);
      return ack(callback, { ok: true, room: room.toJSON() });
    });

    // Random chooser selects either the public figure or a player from the chat
    socket.on('game:selectTarget', (payload = {}, callback) => {
      try {
        const { player, room } = getContext();
        if (!player || !room || !room.game) {
          return ack(callback, { ok: false, error: 'No active game found.' });
        }
        if (room.game.phase !== 'choosing') {
          return ack(callback, { ok: false, error: 'Target selection is closed.' });
        }
        if (room.game.currentChooser && room.game.currentChooser.id !== player.id) {
          return ack(callback, { ok: false, error: 'Only the chosen player can pick the target this round.' });
        }

        const choiceType = payload.choiceType;
        const targetPlayerId = payload.targetPlayerId || null;
        startAnsweringPhaseForTarget(io, room, choiceType, targetPlayerId);
        return ack(callback, { ok: true, target: room.game.currentTarget });
      } catch (err) {
        return ack(callback, { ok: false, error: err.message });
      }
    });

    // Submit an answer during the answering phase
    socket.on('game:submitAnswer', (payload = {}, callback) => {
      try {
        const { player, room } = getContext();
        if (!player || !room || !room.game) {
          return ack(callback, { ok: false, error: 'No active game found.' });
        }

        const answerText = sanitizeText(payload.answer, 280);
        if (!answerText) {
          return ack(callback, { ok: false, error: 'Answer cannot be empty.' });
        }

        if (isPlayerTargetRestricted(room, player.id)) {
          return ack(callback, {
            ok: false,
            error: 'You are the roast target this round. You cannot submit a roast.',
          });
        }

        room.game.submitAnswer(player.id, answerText);

        const eligibleSubmitters = room.getConnectedPlayers().filter((p) => {
          return !isPlayerTargetRestricted(room, p.id);
        });
        const totalSubmitters = eligibleSubmitters.length || room.players.size;

        io.to(room.code).emit('game:answerProgress', {
          submittedCount: room.game.answers.size,
          totalPlayers: totalSubmitters,
          submittedPlayerIds: Array.from(room.game.answers.keys()),
        });

        const allConnectedSubmitted =
          eligibleSubmitters.length > 0 &&
          eligibleSubmitters.every((p) => room.game.answers.has(p.id));

        if (allConnectedSubmitted) {
          moveToVotingOrResults(io, room);
        } else {
          emitRoomState(io, room);
        }

        return ack(callback, { ok: true });
      } catch (err) {
        return ack(callback, { ok: false, error: err.message });
      }
    });

    // Cast a vote during the voting phase
    socket.on('game:submitVote', (payload = {}, callback) => {
      try {
        const { player, room } = getContext();
        if (!player || !room || !room.game) {
          return ack(callback, { ok: false, error: 'No active game found.' });
        }

        if (isPlayerTargetRestricted(room, player.id)) {
          return ack(callback, {
            ok: false,
            error: 'The roast target cannot vote this round.',
          });
        }

        room.game.submitVote(player.id, payload.targetPlayerId, room.players);

        const eligibleVoters = room.getConnectedPlayers().filter((p) => {
          if (isPlayerTargetRestricted(room, p.id)) {
            return false;
          }
          // If more than 1 answer exists, everyone eligible can vote for someone else
          return room.game.answers.size > 1 || room.game.answers.has(p.id);
        });

        io.to(room.code).emit('game:voteProgress', {
          voteCount: room.game.votes.size,
          totalVoters: eligibleVoters.length,
          votedPlayerIds: Array.from(room.game.votes.keys()),
        });

        const allVotesIn =
          eligibleVoters.length > 0 &&
          eligibleVoters.every((p) => room.game.votes.has(p.id));

        if (allVotesIn) {
          finalizeCurrentRound(io, room);
        } else {
          emitRoomState(io, room);
        }

        return ack(callback, { ok: true });
      } catch (err) {
        return ack(callback, { ok: false, error: err.message });
      }
    });

    // Host manually moves from answering to voting early
    socket.on('game:startVoting', (callback) => {
      const { player, room } = getContext();
      if (!player || !room || !room.game) {
        return ack(callback, { ok: false, error: 'No active game found.' });
      }
      if (!player.isHost) {
        return ack(callback, { ok: false, error: 'Only the host can start voting.' });
      }
      if (room.game.phase !== 'answering') {
        return ack(callback, { ok: false, error: 'Not currently in the roasting phase.' });
      }

      moveToVotingOrResults(io, room);
      return ack(callback, { ok: true });
    });

    // Host manually finishes the current round early
    // In random rooms, when the game finishes, let the host start a new game immediately
    socket.on('game:finishRound', (callback) => {
      const { player, room } = getContext();
      if (!player || !room || !room.game) {
        return ack(callback, { ok: false, error: 'No active game found.' });
      }
      if (!player.isHost) {
        return ack(callback, { ok: false, error: 'Only the host can finish the round.' });
      }
      if (!['answering', 'voting'].includes(room.game.phase)) {
        return ack(callback, { ok: false, error: 'Cannot finish round right now.' });
      }

      finalizeCurrentRound(io, room);
      return ack(callback, { ok: true });
    });

    // Host advances from round results to the next round
    socket.on('game:nextRound', (callback) => {
      const { player, room } = getContext();
      if (!player || !room || !room.game) {
        return ack(callback, { ok: false, error: 'No active game found.' });
      }
      if (!player.isHost) {
        return ack(callback, { ok: false, error: 'Only the host can start the next round.' });
      }
      if (room.game.phase !== 'results') {
        return ack(callback, { ok: false, error: 'Round results are not currently showing.' });
      }

      startAnsweringRound(io, room);
      return ack(callback, { ok: true });
    });

    // Host returns the room to lobby for a rematch (or starts fresh in random rooms)
    socket.on('game:restart', (callback) => {
      const { player, room } = getContext();
      if (!player || !room) {
        return ack(callback, { ok: false, error: 'You are not in a room.' });
      }
      if (!player.isHost) {
        return ack(callback, { ok: false, error: 'Only the host can restart the room.' });
      }

      clearRoomTimer(room.code);
      room.game = null;
      room.status = 'waiting';
      for (const p of room.getPlayersArray()) {
        p.resetForNewGame();
      }
      room.touch();

      if (room.isRandomRoom && room.players.size >= room.settings.minPlayers) {
        ensureRandomRoomAutoStarted(io, room);
        return ack(callback, { ok: true, room: room.toJSON(player.id) });
      }

      io.to(room.code).emit('game:restarted', { roomCode: room.code });
      emitRoomState(io, room);
      return ack(callback, { ok: true, room: room.toJSON(player.id) });
    });

    // In-room chat message
    socket.on('game:chat', (payload = {}, callback) => {
      const { player, room } = getContext();
      if (!player || !room) {
        return ack(callback, { ok: false, error: 'You are not in a room.' });
      }

      const message = sanitizeText(payload.message, 200);
      if (!message) {
        return ack(callback, { ok: false, error: 'Message cannot be empty.' });
      }

      const entry = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        playerId: player.id,
        playerName: player.name,
        message,
        sentAt: Date.now(),
      };

      io.to(room.code).emit('game:chatMessage', entry);
      return ack(callback, { ok: true, message: entry });
    });

    // Handle disconnect
    socket.on('disconnect', () => {
      const { player, room } = getContext();
      if (!player || player.socketId !== socket.id) return;

      player.isConnected = false;
      player.socketId = null;

      if (!room) return;

      // If the chooser disconnects mid-choice, auto-pick a target so the game never stalls
      if (room.game && room.game.phase === 'choosing' && room.game.currentChooser?.id === player.id) {
        const activeCode = room.code;
        setTimeout(() => {
          runBackgroundTask(() => {
            const activeRoom = Room.findByCode(activeCode);
            if (!activeRoom || !activeRoom.game || activeRoom.game.phase !== 'choosing') return;
            const chooser = activeRoom.getPlayer(player.id);
            if (chooser && !chooser.isConnected && activeRoom.game.currentChooser?.id === player.id) {
              autoPickTarget(io, activeRoom);
            }
          });
        }, 5000);
      }

      // Defer host reassignment briefly so multi-page transitions (lobby -> game -> results) keep the host
      if (room.hostId === player.id) {
        const disconnectedHostId = player.id;
        const roomCode = room.code;
        scheduleHostReassignTimer(disconnectedHostId, roomCode, 15 * 1000, () => {
          const activeRoom = Room.findByCode(roomCode);
          if (!activeRoom) return;
          const hostPlayer = activeRoom.getPlayer(disconnectedHostId);
          if (hostPlayer && !hostPlayer.isConnected && activeRoom.hostId === disconnectedHostId) {
            activeRoom.reassignHost();
            emitRoomState(io, activeRoom);
          }
        });
      }

      room.touch();

      const connectedCount = room.getConnectedPlayers().length;
      if (connectedCount === 0) {
        // Give disconnected players 60s to refresh/reconnect across pages (lobby.html -> game.html)
        scheduleCleanupTimer(room.code, 60 * 1000, () => {
          const activeRoom = Room.findByCode(room.code);
          if (!activeRoom) return;
          if (activeRoom.getConnectedPlayers().length === 0) {
            clearRoomTimer(activeRoom.code);
            for (const p of activeRoom.getPlayersArray()) {
              User.deleteById(p.id);
            }
            Room.deleteByCode(activeRoom.code);
          }
        });
        return;
      }

      emitRoomState(io, room);
    });
  });
}

module.exports = registerGameSocket;
module.exports.clearRoomTimer = clearRoomTimer;
module.exports.clearCleanupTimer = clearCleanupTimer;

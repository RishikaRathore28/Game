const express = require('express');
const User = require('../models/User');
const Room = require('../models/Room');
const { sanitizeText, getLeaderboard } = require('../utils/gameLogic');

const router = express.Router();

// GET /api/rooms - List active rooms (summary view)
router.get('/', (req, res) => {
  const { status } = req.query;
  let rooms = Room.list();

  if (status) {
    rooms = rooms.filter((room) => room.status === status);
  }

  return res.json({
    rooms: rooms.map((room) => room.toSummaryJSON()),
  });
});

// POST /api/rooms - Create a new game room
router.post('/', (req, res) => {
  const hostName = sanitizeText(req.body?.hostName, 24);
  if (!hostName) {
    return res.status(400).json({ error: 'Host name is required.' });
  }

  const host = User.create({
    name: hostName,
    emoji: sanitizeText(req.body?.emoji, 8) || '😎',
    isHost: true,
  });

  const room = Room.create({
    hostId: host.id,
    isPublic: Boolean(req.body?.isPublic),
    settings: {
      maxPlayers: req.body?.maxPlayers,
      totalRounds: req.body?.totalRounds,
      answerTimeSeconds: req.body?.answerTimeSeconds,
      votingTimeSeconds: req.body?.votingTimeSeconds,
      anonymousVoting: req.body?.anonymousVoting,
    },
  });

  room.updateSettings(req.body || {});
  room.addPlayer(host);

  return res.status(201).json({
    room: room.toJSON(),
    player: host.toJSON(),
  });
});

// POST /api/rooms/random/join - Join any available public room directly (or create a random room)
router.post('/random/join', (req, res) => {
  const playerName = sanitizeText(req.body?.playerName, 24);
  if (!playerName) {
    return res.status(400).json({ error: 'Player name is required.' });
  }
  const emoji = sanitizeText(req.body?.emoji, 8) || '😎';

  let room = Room.findRandomAvailableRoom(playerName);
  let isNewRoom = false;
  let player;

  if (!room) {
    player = User.create({
      name: playerName,
      emoji,
      isHost: true,
    });
    room = Room.create({
      hostId: player.id,
      isPublic: true,
      isRandomRoom: true,
      settings: {
        maxPlayers: 8,
        minPlayers: 2,
        totalRounds: 5,
        chooseTimeSeconds: 20,
        answerTimeSeconds: 60,
        votingTimeSeconds: 30,
        anonymousVoting: true,
      },
    });
    room.addPlayer(player);
    isNewRoom = true;
  } else {
    player = User.create({
      name: playerName,
      emoji,
      roomCode: room.code,
      isHost: false,
    });
    try {
      room.addPlayer(player);
    } catch (err) {
      User.deleteById(player.id);
      return res.status(409).json({ error: err.message });
    }
  }

  const io = req.app.get('io');
  if (io && !isNewRoom) {
    io.to(room.code).emit('room:updated', room.toJSON());
  }

  return res.status(isNewRoom ? 201 : 200).json({
    room: room.toJSON(player.id),
    player: player.toJSON(),
    isNewRoom,
    directToGame: true,
  });
});

// GET /api/rooms/:code - Fetch room details
router.get('/:code', (req, res) => {
  const room = Room.findByCode(req.params.code);
  if (!room) {
    return res.status(404).json({ error: 'Room not found.' });
  }

  return res.json({ room: room.toJSON() });
});

// POST /api/rooms/:code/join - Validate and reserve a player slot before socket join
router.post('/:code/join', (req, res) => {
  const room = Room.findByCode(req.params.code);
  if (!room) {
    return res.status(404).json({ error: 'Room not found.' });
  }

  const playerName = sanitizeText(req.body?.playerName, 24);
  if (!playerName) {
    return res.status(400).json({ error: 'Player name is required.' });
  }

  // Allow reconnect by existing playerId
  if (req.body?.playerId) {
    const existing = room.getPlayer(req.body.playerId);
    if (existing) {
      return res.json({
        room: room.toJSON(),
        player: existing.toJSON(),
        reconnected: true,
      });
    }
  }

  if (room.status !== 'waiting') {
    return res.status(409).json({ error: 'Game has already started in this room.' });
  }

  if (room.players.size >= room.settings.maxPlayers) {
    return res.status(409).json({ error: 'Room is full.' });
  }

  if (room.getPlayerByName(playerName)) {
    return res.status(409).json({ error: 'That name is already taken in this room.' });
  }

  const player = User.create({
    name: playerName,
    emoji: sanitizeText(req.body?.emoji, 8) || '😎',
    roomCode: room.code,
    isHost: false,
  });

  room.addPlayer(player);

  const io = req.app.get('io');
  if (io) {
    io.to(room.code).emit('room:updated', room.toJSON());
  }

  return res.status(201).json({
    room: room.toJSON(),
    player: player.toJSON(),
  });
});

// GET /api/rooms/:code/results - Leaderboard and round history for results.html
router.get('/:code/results', (req, res) => {
  const room = Room.findByCode(req.params.code);
  if (!room) {
    return res.status(404).json({ error: 'Room not found.' });
  }

  return res.json({
    roomCode: room.code,
    status: room.status,
    leaderboard: getLeaderboard(room.players),
    lastRoundResult: room.game ? room.game.lastRoundResult : null,
    currentRound: room.game ? room.game.currentRound : 1,
    totalRounds: room.game ? room.game.totalRounds : room.settings.totalRounds,
    history: room.game ? room.game.history : [],
    finishedAt: room.game ? room.game.finishedAt : null,
  });
});

// PATCH /api/rooms/:code/settings - Update room settings (host only)
router.patch('/:code/settings', (req, res) => {
  const room = Room.findByCode(req.params.code);
  if (!room) {
    return res.status(404).json({ error: 'Room not found.' });
  }

  if (req.body?.hostId !== room.hostId) {
    return res.status(403).json({ error: 'Only the host can update room settings.' });
  }

  if (room.status !== 'waiting') {
    return res.status(409).json({ error: 'Cannot change settings while a game is in progress.' });
  }

  const settings = room.updateSettings(req.body || {});
  const io = req.app.get('io');
  if (io) {
    io.to(room.code).emit('room:updated', room.toJSON());
  }

  return res.json({ settings, room: room.toJSON() });
});

// DELETE /api/rooms/:code - Close a room
router.delete('/:code', (req, res) => {
  const room = Room.findByCode(req.params.code);
  if (!room) {
    return res.status(404).json({ error: 'Room not found.' });
  }

  const hostId = req.body?.hostId || req.query?.hostId;
  if (hostId !== room.hostId) {
    return res.status(403).json({ error: 'Only the host can close this room.' });
  }

  const clearRoomTimer = req.app.get('clearRoomTimer');
  if (typeof clearRoomTimer === 'function') {
    clearRoomTimer(room.code);
  }
  const clearCleanupTimer = req.app.get('clearCleanupTimer');
  if (typeof clearCleanupTimer === 'function') {
    clearCleanupTimer(room.code);
  }

  for (const player of room.getPlayersArray()) {
    User.deleteById(player.id);
  }

  Room.deleteByCode(room.code);

  const io = req.app.get('io');
  if (io) {
    io.to(room.code).emit('room:closed', { roomCode: room.code });
  }

  return res.json({ deleted: true, roomCode: room.code });
});

module.exports = router;

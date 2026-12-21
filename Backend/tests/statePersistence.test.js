const assert = require('node:assert/strict');
const test = require('node:test');
const Game = require('../models/Game');
const Room = require('../models/Room');
const User = require('../models/User');

test('room snapshots restore linked players and mutable game state', () => {
  const host = User.create({ name: 'Host', socketId: 'socket-host' });
  const player = User.create({ name: 'Player', socketId: 'socket-player' });
  const room = Room.create({
    hostId: host.id,
    isPublic: true,
    isRandomRoom: true,
  });
  room.addPlayer(host);
  room.addPlayer(player);
  room.game = new Game({ roomCode: room.code, totalRounds: 3 });
  room.game.phase = 'voting';
  room.game.currentRound = 1;
  room.game.currentPrompt = 'A sample prompt';
  room.game.answers.set(host.id, {
    playerId: host.id,
    text: 'A sample answer',
    submittedAt: 123,
  });
  room.game.votes.set(player.id, host.id);

  const users = User.serializeAll();
  const rooms = Room.serializeAll();
  User.restoreAll(users);
  Room.restoreAll(rooms);

  const restored = Room.findByCode(room.code);
  assert.equal(restored.isRandomRoom, true);
  assert.equal(restored.players.get(host.id), User.findById(host.id));
  assert.equal(restored.players.get(host.id).socketId, 'socket-host');
  assert.equal(restored.game.phase, 'voting');
  assert.equal(restored.game.currentPrompt, 'A sample prompt');
  assert.deepEqual(restored.game.answers.get(host.id), {
    playerId: host.id,
    text: 'A sample answer',
    submittedAt: 123,
  });
  assert.equal(restored.game.votes.get(player.id), host.id);
});

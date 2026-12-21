const { generateRoomCode } = require('../utils/gameLogic');
const User = require('./User');
const Game = require('./Game');

const rooms = new Map();

const DEFAULT_SETTINGS = {
  maxPlayers: 8,
  minPlayers: 2,
  totalRounds: 5,
  chooseTimeSeconds: 20,
  answerTimeSeconds: 60,
  votingTimeSeconds: 30,
  anonymousVoting: true,
};

class Room {
  constructor({ code, hostId, settings = {}, isPublic = false, isRandomRoom = false }) {
    this.code = code || generateRoomCode(rooms);
    this.hostId = hostId;
    this.players = new Map(); // playerId -> User
    this.settings = { ...DEFAULT_SETTINGS, ...settings };
    this.isPublic = Boolean(isPublic);
    this.isRandomRoom = Boolean(isRandomRoom);
    this.status = 'waiting'; // waiting | choosing | answering | voting | results | finished
    this.game = null;
    this.createdAt = Date.now();
    this.updatedAt = Date.now();
  }

  touch() {
    this.updatedAt = Date.now();
  }

  addPlayer(user) {
    if (this.players.has(user.id)) {
      const existing = this.players.get(user.id);
      existing.socketId = user.socketId;
      existing.isConnected = true;
      this.touch();
      return existing;
    }

    if (this.players.size >= this.settings.maxPlayers) {
      throw new Error('Room is full.');
    }

    user.roomCode = this.code;
    user.isHost = this.hostId === user.id || this.players.size === 0;
    if (user.isHost) {
      this.hostId = user.id;
    }

    this.players.set(user.id, user);
    this.touch();
    return user;
  }

  removePlayer(playerId) {
    const removed = this.players.get(playerId) || null;
    if (!removed) return null;

    this.players.delete(playerId);
    removed.roomCode = null;
    removed.isHost = false;

    if (this.hostId === playerId) {
      this.reassignHost();
    }

    this.touch();
    return removed;
  }

  getPlayer(playerId) {
    return this.players.get(playerId) || null;
  }

  getPlayerByName(name) {
    const normalized = String(name || '').trim().toLowerCase();
    for (const player of this.players.values()) {
      if (player.name.toLowerCase() === normalized) return player;
    }
    return null;
  }

  getPlayersArray() {
    return Array.from(this.players.values());
  }

  getConnectedPlayers() {
    return this.getPlayersArray().filter((p) => p.isConnected);
  }

  reassignHost() {
    const candidates = this.getPlayersArray();
    const nextHost = candidates.find((p) => p.isConnected) || candidates[0] || null;
    for (const player of candidates) {
      player.isHost = false;
    }
    if (nextHost) {
      nextHost.isHost = true;
      this.hostId = nextHost.id;
    } else {
      this.hostId = null;
    }
    this.touch();
    return nextHost;
  }

  updateSettings(updates = {}) {
    const next = { ...this.settings };
    if (updates.maxPlayers !== undefined) {
      const val = Number(updates.maxPlayers);
      if (Number.isInteger(val) && val >= Math.max(2, this.players.size) && val <= 20) {
        next.maxPlayers = val;
      }
    }
    if (updates.totalRounds !== undefined) {
      const val = Number(updates.totalRounds);
      if (Number.isInteger(val) && val >= 1 && val <= 15) {
        next.totalRounds = val;
      }
    }
    if (updates.chooseTimeSeconds !== undefined) {
      const val = Number(updates.chooseTimeSeconds);
      if (Number.isInteger(val) && val >= 10 && val <= 60) {
        next.chooseTimeSeconds = val;
      }
    }
    if (updates.answerTimeSeconds !== undefined) {
      const val = Number(updates.answerTimeSeconds);
      if (Number.isInteger(val) && val >= 15 && val <= 180) {
        next.answerTimeSeconds = val;
      }
    }
    if (updates.votingTimeSeconds !== undefined) {
      const val = Number(updates.votingTimeSeconds);
      if (Number.isInteger(val) && val >= 10 && val <= 120) {
        next.votingTimeSeconds = val;
      }
    }
    if (updates.anonymousVoting !== undefined) {
      next.anonymousVoting = Boolean(updates.anonymousVoting);
    }
    if (updates.isPublic !== undefined) {
      this.isPublic = Boolean(updates.isPublic);
    }
    this.settings = next;
    this.touch();
    return this.settings;
  }

  isEmpty() {
    return this.players.size === 0;
  }

  toSummaryJSON() {
    const host = this.getPlayer(this.hostId);
    return {
      code: this.code,
      hostName: host ? host.name : null,
      playerCount: this.players.size,
      maxPlayers: this.settings.maxPlayers,
      status: this.status,
      isPublic: this.isPublic,
      isRandomRoom: this.isRandomRoom,
      totalRounds: this.settings.totalRounds,
      createdAt: this.createdAt,
    };
  }

  toState() {
    return {
      code: this.code,
      hostId: this.hostId,
      status: this.status,
      isPublic: this.isPublic,
      isRandomRoom: this.isRandomRoom,
      settings: this.settings,
      playerIds: Array.from(this.players.keys()),
      game: this.game ? this.game.toState() : null,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
    };
  }

  toJSON(viewerPlayerId = null) {
    return {
      code: this.code,
      hostId: this.hostId,
      status: this.status,
      isPublic: this.isPublic,
      isRandomRoom: this.isRandomRoom,
      settings: { ...this.settings },
      players: this.getPlayersArray().map((p) => p.toJSON()),
      game: this.game ? this.game.toPublicJSON(this.players, viewerPlayerId) : null,
      createdAt: this.createdAt,
      updatedAt: this.updatedAt,
    };
  }

  static create(data) {
    const room = new Room(data);
    rooms.set(room.code, room);
    return room;
  }

  static serializeAll() {
    return Array.from(rooms.values(), (room) => room.toState());
  }

  static restoreAll(serializedRooms = []) {
    rooms.clear();
    for (const data of serializedRooms) {
      const room = new Room({
        code: data.code,
        hostId: data.hostId,
        settings: data.settings,
        isPublic: data.isPublic,
        isRandomRoom: data.isRandomRoom,
      });
      room.status = data.status;
      room.players = new Map(
        (data.playerIds || [])
          .map((playerId) => [playerId, User.findById(playerId)])
          .filter(([, player]) => player)
      );
      room.game = data.game ? Game.fromState(data.game) : null;
      room.createdAt = data.createdAt;
      room.updatedAt = data.updatedAt;
      rooms.set(room.code, room);
    }
  }

  static findByCode(code) {
    if (!code) return null;
    return rooms.get(String(code).trim().toUpperCase()) || null;
  }

  static deleteByCode(code) {
    if (!code) return false;
    return rooms.delete(String(code).trim().toUpperCase());
  }

  static list() {
    return Array.from(rooms.values());
  }

  static findRandomAvailableRoom(playerName) {
    const candidates = Array.from(rooms.values()).filter((room) => {
      if (!room.isPublic) return false;
      if (room.status === 'finished') return false;
      if (room.players.size >= room.settings.maxPlayers) return false;
      // Non-random public rooms only accept random joiners while in waiting
      if (!room.isRandomRoom && room.status !== 'waiting') return false;
      if (playerName && room.getPlayerByName(playerName)) return false;
      return true;
    });

    if (candidates.length === 0) return null;

    // Prefer random rooms that are waiting for a 2nd player so they fill up immediately,
    // then active rooms with space.
    candidates.sort((a, b) => {
      const aNeedsStart = a.isRandomRoom && a.status === 'waiting' ? 1 : 0;
      const bNeedsStart = b.isRandomRoom && b.status === 'waiting' ? 1 : 0;
      if (aNeedsStart !== bNeedsStart) return bNeedsStart - aNeedsStart;
      return b.players.size - a.players.size;
    });

    // Pick randomly among equally best rooms
    const bestTier = candidates.filter((c) => {
      const top = candidates[0];
      const cScore = c.isRandomRoom && c.status === 'waiting' ? 1 : 0;
      const topScore = top.isRandomRoom && top.status === 'waiting' ? 1 : 0;
      return cScore === topScore;
    });

    return bestTier[Math.floor(Math.random() * bestTier.length)];
  }

  static allCodes() {
    return rooms;
  }
}

module.exports = Room;

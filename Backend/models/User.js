const crypto = require('crypto');

const users = new Map();

class User {
  constructor({ id, name, emoji = '😎', socketId = null, roomCode = null, isHost = false }) {
    this.id = id || crypto.randomUUID();
    this.name = String(name || 'Player').trim().slice(0, 24);
    this.emoji = String(emoji || '😎').trim().slice(0, 8);
    this.socketId = socketId;
    this.roomCode = roomCode;
    this.score = 0;
    this.isHost = Boolean(isHost);
    this.isReady = false;
    this.isConnected = Boolean(socketId);
    this.joinedAt = Date.now();
  }

  resetForNewGame() {
    this.score = 0;
    this.isReady = false;
  }

  toJSON() {
    return {
      id: this.id,
      name: this.name,
      emoji: this.emoji,
      roomCode: this.roomCode,
      score: this.score,
      isHost: this.isHost,
      isReady: this.isReady,
      isConnected: this.isConnected,
      joinedAt: this.joinedAt,
    };
  }

  toState() {
    return {
      ...this.toJSON(),
      socketId: this.socketId,
    };
  }

  static create(data) {
    const user = new User(data);
    users.set(user.id, user);
    return user;
  }

  static fromState(data) {
    return Object.assign(new User(data), data);
  }

  static serializeAll() {
    return Array.from(users.values(), (user) => user.toState());
  }

  static restoreAll(serializedUsers = []) {
    users.clear();
    for (const data of serializedUsers) {
      const user = User.fromState(data);
      users.set(user.id, user);
    }
  }

  static findById(id) {
    return users.get(id) || null;
  }

  static findBySocketId(socketId) {
    for (const user of users.values()) {
      if (user.socketId === socketId) return user;
    }
    return null;
  }

  static deleteById(id) {
    return users.delete(id);
  }
}

module.exports = User;

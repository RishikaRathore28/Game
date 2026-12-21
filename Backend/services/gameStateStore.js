const crypto = require('crypto');
const Redis = require('ioredis');
const Room = require('../models/Room');
const User = require('../models/User');

const DEPLOYMENT_ENV = process.env.VERCEL_ENV || 'development';
const STATE_KEY = `just-saying-game:${DEPLOYMENT_ENV}:state:v1`;
const LOCK_KEY = `${STATE_KEY}:lock`;
const LOCK_TTL_MS = 30000;
const LOCK_WAIT_MS = 8000;
const RELEASE_LOCK_SCRIPT =
  "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";

let redisClient;

function getRedisClient() {
  const redisUrl = process.env.UPSTASH_REDIS_URL;
  if (!redisUrl) return null;

  if (!redisClient) {
    redisClient = new Redis(redisUrl, {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      enableOfflineQueue: false,
    });
  }
  return redisClient;
}

async function acquireLock(redis) {
  const token = crypto.randomUUID();
  const deadline = Date.now() + LOCK_WAIT_MS;

  while (Date.now() < deadline) {
    const result = await redis.set(LOCK_KEY, token, 'PX', LOCK_TTL_MS, 'NX');
    if (result === 'OK') return token;
    await new Promise((resolve) => setTimeout(resolve, 50 + Math.floor(Math.random() * 50)));
  }

  throw new Error('Timed out waiting for shared game state.');
}

async function releaseLock(redis, token) {
  await redis.eval(RELEASE_LOCK_SCRIPT, 1, LOCK_KEY, token);
}

async function loadState(redis) {
  const serialized = await redis.get(STATE_KEY);
  if (!serialized) {
    User.restoreAll();
    Room.restoreAll();
    return;
  }

  const state = JSON.parse(serialized);
  if (!Array.isArray(state.users) || !Array.isArray(state.rooms)) {
    throw new Error('Stored game state has an invalid format.');
  }

  User.restoreAll(state.users);
  Room.restoreAll(state.rooms);
}

async function saveState(redis) {
  await redis.set(
    STATE_KEY,
    JSON.stringify({
      users: User.serializeAll(),
      rooms: Room.serializeAll(),
    })
  );
}

async function withGameState(callback) {
  const redis = getRedisClient();
  if (!redis) {
    if (process.env.VERCEL) {
      throw new Error('Shared game state is unavailable because Redis is not configured.');
    }
    return callback();
  }

  const token = await acquireLock(redis);
  try {
    await loadState(redis);
    const result = await callback();
    await saveState(redis);
    return result;
  } finally {
    await releaseLock(redis, token);
  }
}

function sharedStateMiddleware(req, res, next) {
  const redis = getRedisClient();
  if (!redis && !process.env.VERCEL) return next();

  (async () => {
    if (!redis) {
      throw new Error('Shared game state is unavailable because Redis is not configured.');
    }

    const token = await acquireLock(redis);
    try {
      await loadState(redis);
    } catch (err) {
      await releaseLock(redis, token);
      throw err;
    }

    let commitPromise;
    let released = false;
    const release = async () => {
      if (released) return;
      released = true;
      await releaseLock(redis, token);
    };
    const commit = () => {
      if (!commitPromise) {
        commitPromise = (async () => {
          try {
            await saveState(redis);
          } finally {
            await release();
          }
        })();
      }
      return commitPromise;
    };

    const sendJson = res.json.bind(res);
    res.json = (body) => {
      if (res.headersSent) return res;
      commit()
        .then(() => sendJson(body))
        .catch((err) => {
          res.json = sendJson;
          if (res.headersSent) {
            console.error('[Game State Persistence Error]', err);
          } else {
            next(err);
          }
        });
      return res;
    };

    res.once('close', () => {
      if (!commitPromise) {
        commit().catch((err) => {
          console.error('[Game State Persistence Error]', err);
        });
      }
    });

    next();
  })().catch(next);
}

module.exports = {
  getRedisClient,
  sharedStateMiddleware,
  withGameState,
};

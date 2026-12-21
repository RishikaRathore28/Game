const ROOM_CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const ROOM_CODE_LENGTH = 6;

const DEFAULT_PROMPTS = [
  'Just saying... the most overrated food everyone pretends to love is ____.',
  'An unpopular opinion that would get me instantly kicked out of the group chat:',
  'The worst excuse to give for being 30 minutes late:',
  'Just saying... the real reason aliens haven\'t visited Earth yet is ____.',
  'A weird habit I refuse to stop doing even as an adult:',
  'What your phone\'s search history says about you in three words:',
  'The worst possible superpower for everyday life:',
  'Just saying... the first rule of my own country would be ____.',
  'Something that feels illegal to do even though it\'s completely legal:',
  'A terrible name for a luxury restaurant:',
  'The most dramatic way to quit a boring job:',
  'Just saying... if animals could talk, ____ would be the rudest.',
  'A red flag that is actually kind of funny:',
  'The weirdest thing you could whisper to a stranger in an elevator:',
  'An item that should definitely come with a warning label:',
  'Just saying... I could survive a zombie apocalypse mostly because of ____.',
  'The worst song to play during a super serious moment:',
  'What I would actually do with a million dollars in 24 hours:',
  'The most unnecessary invention that I would still buy:',
  'A plot twist that would ruin any romantic movie:',
];

const PUBLIC_FIGURES = [
  // Actors
  { name: 'Shah Rukh Khan', category: 'Actor', emoji: '🎬' },
  { name: 'Dwayne "The Rock" Johnson', category: 'Actor', emoji: '💪' },
  { name: 'Leonardo DiCaprio', category: 'Actor', emoji: '🎭' },
  { name: 'Salman Khan', category: 'Actor', emoji: '🕶️' },
  { name: 'Tom Holland', category: 'Actor', emoji: '🕷️' },
  { name: 'Ryan Reynolds', category: 'Actor', emoji: '😏' },
  { name: 'Alia Bhatt', category: 'Actor', emoji: '✨' },
  { name: 'Robert Downey Jr.', category: 'Actor', emoji: '🤖' },
  { name: 'Johnny Depp', category: 'Actor', emoji: '🏴‍☠️' },
  { name: 'Zendaya', category: 'Actor', emoji: '🌟' },
  // Singers & Musicians
  { name: 'Taylor Swift', category: 'Singer', emoji: '🎤' },
  { name: 'Justin Bieber', category: 'Singer', emoji: '🎶' },
  { name: 'Arijit Singh', category: 'Singer', emoji: '🎧' },
  { name: 'Kanye West', category: 'Musician', emoji: '🎹' },
  { name: 'Drake', category: 'Rapper', emoji: '🦉' },
  { name: 'Billie Eilish', category: 'Singer', emoji: '💚' },
  { name: 'Ed Sheeran', category: 'Singer', emoji: '🎸' },
  { name: 'Badshah', category: 'Rapper', emoji: '👑' },
  { name: 'BTS', category: 'Music Group', emoji: '💜' },
  { name: 'Rihanna', category: 'Singer', emoji: '💎' },
  // Politicians & Leaders
  { name: 'Donald Trump', category: 'Politician', emoji: '🏛️' },
  { name: 'Narendra Modi', category: 'Politician', emoji: '🇮🇳' },
  { name: 'Joe Biden', category: 'Politician', emoji: '🇺🇸' },
  { name: 'Barack Obama', category: 'Politician', emoji: '🎙️' },
  { name: 'Rahul Gandhi', category: 'Politician', emoji: '📜' },
  { name: 'Boris Johnson', category: 'Politician', emoji: '🇬🇧' },
  { name: 'Vladimir Putin', category: 'Politician', emoji: '🌍' },
  // Influencers & Creators
  { name: 'MrBeast', category: 'Influencer', emoji: '💸' },
  { name: 'PewDiePie', category: 'YouTuber', emoji: '🎮' },
  { name: 'CarryMinati', category: 'Creator', emoji: '🔥' },
  { name: 'Kim Kardashian', category: 'Influencer', emoji: '📸' },
  { name: 'Andrew Tate', category: 'Influencer', emoji: '🚗' },
  { name: 'Logan Paul', category: 'Influencer', emoji: '🥊' },
  { name: 'Kylie Jenner', category: 'Influencer', emoji: '💄' },
  { name: 'IShowSpeed', category: 'Streamer', emoji: '⚡' },
  { name: 'Orry', category: 'Influencer', emoji: '📱' },
  // Scientists & Tech Figures
  { name: 'Albert Einstein', category: 'Scientist', emoji: '🧠' },
  { name: 'Isaac Newton', category: 'Scientist', emoji: '🍎' },
  { name: 'Nikola Tesla', category: 'Scientist', emoji: '⚡' },
  { name: 'Stephen Hawking', category: 'Scientist', emoji: '🌌' },
  { name: 'Elon Musk', category: 'Tech CEO', emoji: '🚀' },
  { name: 'Mark Zuckerberg', category: 'Tech CEO', emoji: '🤖' },
  { name: 'Bill Gates', category: 'Tech Founder', emoji: '💻' },
  { name: 'Steve Jobs', category: 'Tech Founder', emoji: '🍏' },
  { name: 'Jeff Bezos', category: 'Tech CEO', emoji: '📦' },
  // Athletes
  { name: 'Cristiano Ronaldo', category: 'Footballer', emoji: '⚽' },
  { name: 'Lionel Messi', category: 'Footballer', emoji: '🐐' },
  { name: 'Virat Kohli', category: 'Cricketer', emoji: '🏏' },
  { name: 'LeBron James', category: 'Basketball', emoji: '🏀' },
  { name: 'MS Dhoni', category: 'Cricketer', emoji: '🧤' },
];

function pickRandomPublicFigure(usedFigureNames = []) {
  const usedSet = new Set(usedFigureNames);
  const available = PUBLIC_FIGURES.filter((fig) => !usedSet.has(fig.name));
  const source = available.length > 0 ? available : PUBLIC_FIGURES;
  const pick = source[Math.floor(Math.random() * source.length)];
  return {
    id: `fig-${pick.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`,
    type: 'public_figure',
    name: pick.name,
    category: pick.category,
    emoji: pick.emoji,
  };
}

function generateRoomCode(existingRooms = new Map()) {
  let attempts = 0;
  while (attempts < 1000) {
    let code = '';
    for (let i = 0; i < ROOM_CODE_LENGTH; i += 1) {
      const idx = Math.floor(Math.random() * ROOM_CODE_CHARS.length);
      code += ROOM_CODE_CHARS[idx];
    }
    if (!existingRooms.has(code)) return code;
    attempts += 1;
  }
  return `JS${Date.now().toString(36).slice(-4).toUpperCase()}`;
}

function sanitizeText(value, maxLength = 200) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function pickNextPrompt(usedPrompts = [], customPrompts = []) {
  const pool = customPrompts.length > 0 ? customPrompts : DEFAULT_PROMPTS;
  const usedSet = new Set(usedPrompts);
  const available = pool.filter((prompt) => !usedSet.has(prompt));
  const source = available.length > 0 ? available : pool;
  const randomIndex = Math.floor(Math.random() * source.length);
  return source[randomIndex];
}

function tallyVotes(votesMap, answersMap, playersMap) {
  const voteCounts = new Map();
  const votersByTarget = new Map();

  for (const targetId of answersMap.keys()) {
    voteCounts.set(targetId, 0);
    votersByTarget.set(targetId, []);
  }

  for (const [voterId, targetId] of votesMap.entries()) {
    if (!voteCounts.has(targetId)) continue;
    voteCounts.set(targetId, voteCounts.get(targetId) + 1);
    const voter = playersMap.get(voterId);
    votersByTarget.get(targetId).push({
      id: voterId,
      name: voter ? voter.name : 'Unknown',
    });
  }

  let maxVotes = 0;
  const results = [];

  for (const [playerId, answer] of answersMap.entries()) {
    const count = voteCounts.get(playerId) || 0;
    if (count > maxVotes) maxVotes = count;
    const player = playersMap.get(playerId);

    results.push({
      playerId,
      playerName: player ? player.name : 'Unknown',
      playerEmoji: player ? player.emoji : '😎',
      answer: answer.text,
      votes: count,
      voters: votersByTarget.get(playerId) || [],
    });
  }

  results.sort((a, b) => b.votes - a.votes || a.playerName.localeCompare(b.playerName));

  // Competition ranking (ties share rank)
  let previousVotes = null;
  let currentRank = 0;
  results.forEach((entry, index) => {
    if (entry.votes !== previousVotes) {
      currentRank = index + 1;
      previousVotes = entry.votes;
    }
    entry.rank = currentRank;
  });

  const winners =
    maxVotes > 0
      ? results.filter((entry) => entry.votes === maxVotes).map((entry) => entry.playerId)
      : [];

  return { results, winners, maxVotes };
}

function calculateRoundScores(tally, playersMap) {
  const RANK_POINTS = { 1: 100, 2: 50, 3: 25 };
  const scoreUpdates = [];

  for (const entry of tally.results) {
    const player = playersMap.get(entry.playerId);
    const earned = entry.votes > 0 ? RANK_POINTS[entry.rank] || 0 : 0;
    entry.points = earned;

    if (!player) continue;

    player.score += earned;

    scoreUpdates.push({
      playerId: player.id,
      playerName: player.name,
      playerEmoji: player.emoji,
      rank: entry.rank,
      votes: entry.votes,
      earned,
      totalScore: player.score,
    });
  }

  return scoreUpdates;
}

function getLeaderboard(playersMap) {
  const list = Array.from(playersMap.values()).map((player) => ({
    playerId: player.id,
    name: player.name,
    emoji: player.emoji || '😎',
    score: player.score,
    isHost: player.isHost,
    isConnected: player.isConnected,
  }));

  list.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));

  let lastScore = null;
  let rank = 0;

  return list.map((entry, index) => {
    if (entry.score !== lastScore) {
      rank = index + 1;
      lastScore = entry.score;
    }
    return { ...entry, rank };
  });
}

module.exports = {
  DEFAULT_PROMPTS,
  PUBLIC_FIGURES,
  generateRoomCode,
  sanitizeText,
  pickNextPrompt,
  pickRandomPublicFigure,
  tallyVotes,
  calculateRoundScores,
  getLeaderboard,
};

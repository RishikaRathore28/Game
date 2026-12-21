const {
  pickNextPrompt,
  pickRandomPublicFigure,
  tallyVotes,
  calculateRoundScores,
  getLeaderboard,
} = require('../utils/gameLogic');

class Game {
  constructor({ roomCode, totalRounds = 5, customPrompts = [] }) {
    this.roomCode = roomCode;
    this.currentRound = 0;
    this.totalRounds = totalRounds;
    this.phase = 'idle'; // idle | choosing | answering | voting | results | finished
    this.currentPrompt = null;
    this.currentTarget = null; // { type: 'public_figure' | 'player', id, name, emoji, category? }
    this.currentChooser = null; // { id, name, emoji }
    this.chooserOptions = null; // { publicFigure: {...} }
    this.lastChooserId = null;
    this.usedFigures = [];
    this.usedPrompts = [];
    this.customPrompts = Array.isArray(customPrompts)
      ? customPrompts.map((p) => String(p).trim()).filter(Boolean)
      : [];
    this.answers = new Map(); // playerId -> { playerId, text, submittedAt }
    this.votes = new Map(); // voterId -> targetPlayerId
    this.votingSubmissions = [];
    this.phaseEndsAt = null;
    this.lastRoundResult = null;
    this.history = [];
    this.startedAt = Date.now();
    this.finishedAt = null;
  }

  startChoosingPhase(chooseTimeSeconds = 20, playersMap = null) {
    if (this.currentRound >= this.totalRounds) {
      this.finishGame();
      return { finished: true };
    }

    this.currentRound += 1;
    this.phase = 'choosing';
    this.currentPrompt = pickNextPrompt(this.usedPrompts, this.customPrompts);
    this.usedPrompts.push(this.currentPrompt);
    this.currentTarget = null;
    this.answers.clear();
    this.votes.clear();
    this.votingSubmissions = [];
    this.lastRoundResult = null;

    // Pick a random chooser (prefer someone different from the previous round)
    const playersList = playersMap ? Array.from(playersMap.values()) : [];
    const connected = playersList.filter((p) => p.isConnected);
    const poolBase = connected.length > 0 ? connected : playersList;
    const withoutLast =
      poolBase.length > 1
        ? poolBase.filter((p) => p.id !== this.lastChooserId)
        : poolBase;
    const chooserPlayer =
      withoutLast.length > 0
        ? withoutLast[Math.floor(Math.random() * withoutLast.length)]
        : null;

    this.currentChooser = chooserPlayer
      ? {
          id: chooserPlayer.id,
          name: chooserPlayer.name,
          emoji: chooserPlayer.emoji || '😎',
        }
      : null;
    this.lastChooserId = chooserPlayer ? chooserPlayer.id : null;

    const publicFigure = pickRandomPublicFigure(this.usedFigures);
    this.usedFigures.push(publicFigure.name);

    this.chooserOptions = { publicFigure };
    this.phaseEndsAt = Date.now() + chooseTimeSeconds * 1000;

    return {
      finished: false,
      round: this.currentRound,
      prompt: this.currentPrompt,
      chooser: this.currentChooser,
      publicFigure,
      phaseEndsAt: this.phaseEndsAt,
    };
  }

  selectTarget(choiceType, targetPlayerId, answerTimeSeconds = 60, playersMap = null) {
    if (this.phase !== 'choosing') {
      throw new Error('Not currently in the target selection phase.');
    }

    if (choiceType === 'public_figure') {
      const fig = this.chooserOptions?.publicFigure || pickRandomPublicFigure(this.usedFigures);
      this.currentTarget = { ...fig, type: 'public_figure' };
    } else if (choiceType === 'player') {
      const targetPlayer = playersMap ? playersMap.get(targetPlayerId) : null;
      if (!targetPlayer) {
        throw new Error('Selected player was not found in this room.');
      }
      this.currentTarget = {
        type: 'player',
        id: targetPlayer.id,
        name: targetPlayer.name,
        emoji: targetPlayer.emoji || '😎',
      };
    } else {
      throw new Error('Invalid target option.');
    }

    this.phase = 'answering';
    this.chooserOptions = null;
    this.phaseEndsAt = Date.now() + answerTimeSeconds * 1000;

    return {
      round: this.currentRound,
      prompt: this.currentPrompt,
      target: this.currentTarget,
      phaseEndsAt: this.phaseEndsAt,
    };
  }

  startNextRound(answerTimeSeconds = 60, playersMap = null) {
    if (this.currentRound >= this.totalRounds) {
      this.finishGame();
      return { finished: true };
    }

    this.currentRound += 1;
    this.phase = 'answering';
    this.currentPrompt = pickNextPrompt(this.usedPrompts, this.customPrompts);
    this.usedPrompts.push(this.currentPrompt);

    if (playersMap && playersMap.size > 0) {
      const playersList = Array.from(playersMap.values());
      const targetPlayer = playersList[(this.currentRound - 1) % playersList.length];
      this.currentTarget = targetPlayer
        ? {
            type: 'player',
            id: targetPlayer.id,
            name: targetPlayer.name,
            emoji: targetPlayer.emoji || '😎',
          }
        : null;
    } else {
      this.currentTarget = null;
    }

    this.answers.clear();
    this.votes.clear();
    this.votingSubmissions = [];
    this.lastRoundResult = null;
    this.phaseEndsAt = Date.now() + answerTimeSeconds * 1000;

    return {
      finished: false,
      round: this.currentRound,
      prompt: this.currentPrompt,
      target: this.currentTarget,
      phaseEndsAt: this.phaseEndsAt,
    };
  }

  submitAnswer(playerId, text) {
    if (this.phase !== 'answering') {
      throw new Error('Answers are not being accepted right now.');
    }

    const entry = {
      playerId,
      text,
      submittedAt: Date.now(),
    };
    this.answers.set(playerId, entry);
    return entry;
  }

  startVotingPhase(votingTimeSeconds = 30, playersMap = null, anonymousVoting = true) {
    this.phase = 'voting';
    this.votes.clear();
    this.votingSubmissions = this.getAnonymousSubmissions(playersMap, anonymousVoting);
    this.phaseEndsAt = Date.now() + votingTimeSeconds * 1000;
    return {
      phaseEndsAt: this.phaseEndsAt,
      submissions: this.votingSubmissions,
    };
  }

  getAnonymousSubmissions(playersMap = null, anonymousVoting = true) {
    // Shuffle so author identity/order stays hidden during anonymous voting
    const items = Array.from(this.answers.values()).map((entry) => {
      const submission = {
        targetPlayerId: entry.playerId,
        text: entry.text,
      };
      if (!anonymousVoting && playersMap) {
        const author = playersMap.get(entry.playerId);
        if (author) {
          submission.authorName = author.name;
          submission.authorEmoji = author.emoji || '😎';
        }
      }
      return submission;
    });

    for (let i = items.length - 1; i > 0; i -= 1) {
      const j = Math.floor(Math.random() * (i + 1));
      [items[i], items[j]] = [items[j], items[i]];
    }
    return items;
  }

  submitVote(voterId, targetPlayerId, playersMap) {
    if (this.phase !== 'voting') {
      throw new Error('Voting is not open right now.');
    }
    if (!this.answers.has(targetPlayerId)) {
      throw new Error('That player did not submit an answer this round.');
    }
    if (voterId === targetPlayerId && this.answers.size > 1) {
      throw new Error('You cannot vote for your own answer.');
    }
    if (!playersMap.has(voterId)) {
      throw new Error('Player is not in this room.');
    }

    this.votes.set(voterId, targetPlayerId);
    return { voterId, targetPlayerId };
  }

  finalizeRound(playersMap) {
    const tally = tallyVotes(this.votes, this.answers, playersMap);
    const scoreUpdates = calculateRoundScores(tally, playersMap);

    const roundResult = {
      round: this.currentRound,
      totalRounds: this.totalRounds,
      prompt: this.currentPrompt,
      target: this.currentTarget,
      results: tally.results,
      winners: tally.winners,
      scoreUpdates,
      leaderboard: getLeaderboard(playersMap),
      completedAt: Date.now(),
    };

    this.lastRoundResult = roundResult;
    this.history.push(roundResult);
    this.phaseEndsAt = null;

    if (this.currentRound >= this.totalRounds) {
      this.finishGame();
    } else {
      this.phase = 'results';
    }

    return roundResult;
  }

  finishGame() {
    this.phase = 'finished';
    this.phaseEndsAt = null;
    this.finishedAt = Date.now();
  }

  toState() {
    return {
      ...this,
      answers: Array.from(this.answers.entries()),
      votes: Array.from(this.votes.entries()),
    };
  }

  static fromState(data) {
    const game = new Game({
      roomCode: data.roomCode,
      totalRounds: data.totalRounds,
      customPrompts: data.customPrompts,
    });
    Object.assign(game, data, {
      answers: new Map(data.answers || []),
      votes: new Map(data.votes || []),
    });
    return game;
  }

  toPublicJSON(playersMap, viewerPlayerId = null) {
    const base = {
      roomCode: this.roomCode,
      currentRound: this.currentRound,
      totalRounds: this.totalRounds,
      phase: this.phase,
      currentPrompt: this.currentPrompt,
      currentTarget: this.currentTarget,
      currentChooser: this.currentChooser,
      phaseEndsAt: this.phaseEndsAt,
      answerCount: this.answers.size,
      voteCount: this.votes.size,
      submittedPlayerIds: Array.from(this.answers.keys()),
      votedPlayerIds: Array.from(this.votes.keys()),
      lastRoundResult: this.lastRoundResult,
      leaderboard: playersMap ? getLeaderboard(playersMap) : [],
      startedAt: this.startedAt,
      finishedAt: this.finishedAt,
    };

    if (this.phase === 'voting') {
      base.submissions = this.votingSubmissions;
    }

    // Only expose the random public figure option to the chooser (like Skribbl!)
    if (
      this.phase === 'choosing' &&
      this.chooserOptions &&
      this.currentChooser &&
      viewerPlayerId === this.currentChooser.id
    ) {
      base.chooserOptions = {
        publicFigure: this.chooserOptions.publicFigure,
      };
    }

    return base;
  }
}

module.exports = Game;

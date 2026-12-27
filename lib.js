// Pure rules: no I/O, easy to unit test.
export const BUCKETS = ['0-5', '6-10', '11+'];
export const bucketOf = runs => runs <= 5 ? '0-5' : runs <= 10 ? '6-10' : '11+';
export const points = (guess, runs) => {
  const gap = Math.abs(BUCKETS.indexOf(guess) - BUCKETS.indexOf(bucketOf(runs)));
  return gap === 0 ? 10 : gap === 1 ? 3 : 0;
};
export const overs = legal => `${Math.floor(legal / 6)}.${legal % 6}`;
export const runRate = (runs, legal) => legal ? +(runs * 6 / legal).toFixed(2) : 0;

// The only over open for prediction: the one after the latest over to start.
export const upcoming = (innings, over) => over < 20 ? { innings, over: over + 1 } : innings === 1 ? { innings: 2, over: 1 } : null;

export function stats(balls) {
  const bat = {}, bowl = {};
  for (const b of balls) {
    const p = bat[b.batter] ??= { runs: 0, balls: 0, fours: 0, sixes: 0 };
    p.runs += b.runs; if (b.extraType !== 'wide') p.balls++;
    if (b.runs === 4) p.fours++; if (b.runs === 6) p.sixes++;
    const q = bowl[b.bowler] ??= { wickets: 0, conceded: 0 };
    q.conceded += b.runs + b.extras; if (b.wicket) q.wickets++;
  }
  return { bat, bowl };
}

export const REFUSAL = "I can't answer that from this match's data.";
const has = (q, word) => new RegExp(`\\b${word.toLowerCase()}\\b`).test(q);
const mentioned = (q, names) => names.filter(n => has(q.toLowerCase(), n.split(' ').pop()));
// Questions about one over, a phase or another innings: the answers below can't slice the data that way.
const PARTIAL = /\b(last|previous|first|next|this|that) (\d+ )?(overs?|balls?|deliver\w*)\b|\b(after|in|at|of|during|by) (the )?\d+(st|nd|rd|th)? ?overs?\b|\bover (number )?\d+\b|\b\d+(st|nd|rd|th) over\b|power ?play|(death|middle) overs|\b(first|second|1st|2nd|previous|last|other) innings\b/;

export function guessIntent(q, roster = []) {
  q = q.toLowerCase();
  if (/\b(will|predict|should|yesterday|last (year|match|season)|career|weather)\b/.test(q)) return 'unsupported';
  if (/(top|highest|most).*(wicket)|best bowler/.test(q)) return 'top_bowler';
  if (/top.?scorer|most runs|highest scor|best batter/.test(q)) return 'top_scorer';
  if (/run.?rate/.test(q)) return 'run_rate';
  if (/target|need/.test(q)) return 'target';
  if (/last wicket|who (got|is) out/.test(q)) return 'last_wicket';
  if (mentioned(q, roster).length) return 'player';
  if (/\bfours?\b|\bsix(es)?\b|boundar/.test(q)) return 'boundaries';
  // Strict on purpose: "how many runs has <unknown name> scored" must not get the team score.
  if (/the score\b|\bscore\??$|current score|how many (runs|wickets|overs)( (have|do) (they|we)\b.*| (so far|now|are down|have fallen|have been bowled))?\??$/.test(q)) return 'score';
  return 'unsupported';
}

// Every number in an answer is computed here, never by the model.
export function answer(intent, question, balls, score, { roster = [], teams = [] } = {}) {
  const q = question.toLowerCase();
  if (intent === 'unsupported' || PARTIAL.test(q)) return REFUSAL;
  const team = teams.filter(t => t.toLowerCase().split(' ').some(w => has(q, w)));
  // A team may only be named for figures of the side batting now.
  if (team.length && !(['score', 'run_rate', 'target'].includes(intent) && team.length === 1 && team[0] === score.team)) return REFUSAL;
  if (/\b(this|current) innings\b/.test(q)) balls = balls.filter(b => b.innings === score.innings);
  if (!balls.length) return 'No balls have been bowled yet.';
  const { bat, bowl } = stats(balls);
  const names = mentioned(q, [...new Set([...roster, ...Object.keys(bat), ...Object.keys(bowl)])]);
  if (names.length > 1) return REFUSAL;
  const named = names[0];
  if (named && ['score', 'boundaries'].includes(intent)) intent = 'player';
  if (named && ['run_rate', 'target'].includes(intent)) return REFUSAL;
  if (intent === 'player') {
    if (!named) return REFUSAL;
    const a = bat[named], b = bowl[named];
    if (!a && !b) return `${named} has not batted or bowled yet in this match.`;
    return [a && `${named} has ${a.runs} runs off ${a.balls} balls (fours: ${a.fours}, sixes: ${a.sixes}).`,
      b && `${named} has ${b.wickets} wickets for ${b.conceded} runs.`].filter(Boolean).join(' ');
  }
  if (intent === 'top_scorer') {
    const max = Math.max(...Object.values(bat).map(p => p.runs));
    return `Top scorer: ${Object.keys(bat).filter(n => bat[n].runs === max).join(', ')} with ${max} runs.`;
  }
  if (intent === 'top_bowler') {
    const max = Math.max(...Object.values(bowl).map(p => p.wickets));
    if (!max) return 'No wickets have fallen yet.';
    return `Most wickets: ${Object.keys(bowl).filter(n => bowl[n].wickets === max).join(', ')} with ${max}.`;
  }
  if (intent === 'score') return `${score.team} are ${score.runs}/${score.wickets} after ${score.overs} overs.`;
  if (intent === 'run_rate') return `${score.team}'s run rate is ${score.runRate}.`;
  if (intent === 'target') return score.target
    ? `${score.team} need ${Math.max(0, score.target - score.runs)} more to reach ${score.target}.`
    : 'There is no target yet: this is the first innings.';
  if (intent === 'last_wicket') {
    const w = balls.findLast(b => b.wicket);
    return w ? `Last wicket: ${w.batter}, bowled by ${w.bowler}.` : 'No wickets have fallen yet.';
  }
  if (intent === 'boundaries') {
    const n = r => balls.filter(b => b.runs === r).length;
    return `This match so far has ${n(4)} fours and ${n(6)} sixes.`;
  }
  return REFUSAL;
}

export const onlyKnownNumbers = (text, facts) => {
  const known = new Set(JSON.stringify(facts).match(/\d+(\.\d+)?/g));
  return (text.match(/\d+(\.\d+)?/g) ?? []).every(n => known.has(n));
};

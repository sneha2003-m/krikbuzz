import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';
import { points, overs, upcoming, answer, guessIntent, REFUSAL, onlyKnownNumbers } from '../lib.js';

test('scoring and overs', () => {
  assert.equal(points('0-5', 4), 10);
  assert.equal(points('6-10', 12), 3);
  assert.equal(points('0-5', 11), 0);
  assert.equal(overs(13), '2.1');
});
test('grounding', () => {
  const balls = [{ batter: 'A Sharma', bowler: 'K Asif', runs: 4, extras: 0 }];
  assert.match(answer('top_scorer', 'top scorer?', balls, {}), /A Sharma with 4/);
  assert.equal(answer('unsupported', 'who will win?', balls, {}), REFUSAL);
  assert.equal(onlyKnownNumbers('A massive 100!', { runs: 4 }), false);
});
test('only the next over is open', () => {
  assert.deepEqual(upcoming(1, 0), { innings: 1, over: 1 });
  assert.deepEqual(upcoming(1, 20), { innings: 2, over: 1 });
  assert.equal(upcoming(2, 20), null);
});
test('Ask answers the question asked or refuses', () => {
  const opts = { roster: ['S Samson', 'J Bumrah', 'A Nazar', 'T David'], teams: ['Mumbai Mavericks', 'Kochi Kings'] };
  const balls = [{ innings: 2, batter: 'S Samson', bowler: 'J Bumrah', runs: 6, extras: 0 }];
  const score = { innings: 2, team: 'Kochi Kings', runs: 6, wickets: 0, overs: '0.1' };
  const ask = q => answer(guessIntent(q, opts.roster), q, balls, score, opts);
  assert.match(ask('How many runs has Samson scored?'), /S Samson has 6 runs/);
  assert.match(ask('How many sixes did Samson hit?'), /sixes: 1/);
  assert.match(ask('How many runs has Nazar scored?'), /not batted/);
  assert.match(ask("What's the score?"), /6\/0/);
  for (const q of ['How many runs came in the last over?', 'What was the score after 5 overs?',
    'Who is the top scorer for Mumbai?', 'How many runs has Kohli scored?', 'Top scorer in the first innings?'])
    assert.equal(ask(q), REFUSAL, q);
});
test('every ball gets its own AI line', async t => {
  const llmStub = http.createServer(async (req, res) => {
    let s = ''; for await (const c of req) s += c;
    const facts = JSON.parse(JSON.parse(s).messages[1].content);
    res.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify(facts.map(f => `AI: ${f.batter}`)) } }] }));
  }).listen(4125);
  const child = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT: 4124, DB_PATH: ':memory:', TICK_MS: '100', GROQ_API_KEY: 'test', LLM_URL: 'http://localhost:4125' } });
  t.after(() => { child.kill(); llmStub.close(); });
  await new Promise(r => child.stdout.once('data', r));
  const ws = new WebSocket('ws://localhost:4124/ws?matchId=demo&since=0');
  const balls = [], lines = new Set();
  await new Promise(r => ws.on('message', d => {
    const m = JSON.parse(d);
    if (m.type === 'ball') balls.push(m.seq);
    if (m.type === 'commentary') lines.add(m.seq);
    if (lines.size >= 12) r();
  }));
  ws.close();
  assert.deepEqual([...lines].slice(0, 12), balls.slice(0, 12));
});
test('API and WebSocket contract', async t => {
  const port = 4123, base = `http://localhost:${port}`;
  const child = spawn(process.execPath, ['server.js'], { env: { ...process.env, PORT: port, DB_PATH: ':memory:', TICK_MS: '300', GROQ_API_KEY: '' } });
  t.after(() => child.kill());
  await new Promise(r => child.stdout.once('data', r));
  const post = (path, body, token) => fetch(base + path, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body) });
  assert.deepEqual(await (await fetch(base + '/api/health')).json(), { status: 'ok' });
  const { token, user } = await (await post('/api/auth/signup', { email: 'a@b.co', password: 'secret1', name: 'Asha' })).json();
  assert.equal(user.role, 'fan');
  assert.equal((await post('/api/matches/demo/simulate', {}, token)).status, 403);
  const { score } = await (await fetch(base + '/api/matches/demo')).json();
  const guess = { ...score.next, bucket: '6-10' };
  assert.equal((await post('/api/matches/demo/predictions', { innings: 2, over: 20, bucket: '6-10' }, token)).status, 409);
  assert.equal((await post('/api/matches/demo/predictions', guess, token)).status, 200);
  assert.equal((await post('/api/matches/demo/predictions', guess, token)).status, 409);
  assert.equal((await post('/api/matches/demo/chat', { text: 'you idiot' }, token)).status, 422);
  for (let i = 0; i < 4; i++) assert.equal((await post('/api/matches/demo/chat', { text: 'go!' }, token)).status, 200);
  assert.equal((await post('/api/matches/demo/chat', { text: 'go!' }, token)).status, 429);
  await new Promise(r => setTimeout(r, 1000));
  const ws = new WebSocket(`ws://localhost:${port}/ws?matchId=demo&since=1`);
  const seqs = [];
  await new Promise(r => ws.on('message', d => { const m = JSON.parse(d); if (m.type === 'ball' && seqs.push(m.seq) === 5) r(); }));
  ws.close();
  assert.deepEqual(seqs, [2, 3, 4, 5, 6]);
});

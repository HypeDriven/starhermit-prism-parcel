'use strict';

import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { initialState, applyCommand, makeReplay } from '../src/rules.js';
import { CONTENT_VERSION, dailyRuleset, dailySeed, utcDateStr } from '../src/content.js';

// Isolate durable stores so test submissions never touch the repo's data/.
process.env.PRISM_PARCEL_DATA_DIR = mkdtempSync(join(tmpdir(), 'prism-parcel-data-'));
const { server } = await import('../server.js');

let port, base;

before(async () => {
  await new Promise(resolve => server.listen(0, resolve));
  port = server.address().port;
  base = `http://127.0.0.1:${port}`;
});

after(() => server.close());

async function api(path, opts) {
  const res = await fetch(base + path, opts && {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(opts)
  });
  return { status: res.status, body: await res.json() };
}

test('GET /api/v1/time returns platform time', async () => {
  const { status, body } = await api('/api/v1/time');
  assert.equal(status, 200);
  assert.ok(Math.abs(body.now - Date.now()) < 5000);
});

test('GET / serves index.html', async () => {
  const res = await fetch(base + '/');
  assert.equal(res.status, 200);
  const text = await res.text();
  assert.match(text, /Prism Parcel/);
});

test('static server refuses dotfiles and data dir', async () => {
  const res = await fetch(base + '/data/daily-boards.json');
  assert.equal(res.status, 403);
});

test('daily ruleset endpoint matches immutable seed', async () => {
  const date = utcDateStr(Date.now());
  const { status, body } = await api('/api/v1/daily?date=' + date);
  assert.equal(status, 200);
  assert.equal(body.seed, dailySeed(date));
});

function finishDailyGame(date) {
  const { options, solution } = dailyRuleset(date);
  let s = initialState(options);
  const commands = [];
  for (const move of solution) {
    if (s.over) break;
    commands.push(move);
    s = applyCommand(s, move);
  }
  return { state: s, commands, options };
}

test('daily score submission requires valid replay and correct seed', async () => {
  const date = utcDateStr(Date.now());
  const seed = dailySeed(date);
  const { state, commands, options } = finishDailyGame(date);
  assert.ok(state.over && state.won, 'the authored line clears the daily');

  const replay = makeReplay(options, commands, state);

  // Wrong seed rejected.
  const bad = await api('/api/v1/daily/score', { date, seed: seed + 1, contentVersion: CONTENT_VERSION, replay, elapsedMs: 1000 });
  assert.equal(bad.status, 422);
  assert.equal(bad.body.error, 'seed-mismatch');

  // Valid submission accepted with rank.
  const good = await api('/api/v1/daily/score', {
    id: 'test-' + seed, date, seed, contentVersion: CONTENT_VERSION, replay, elapsedMs: 60000, name: 'Tester'
  });
  assert.equal(good.status, 200);
  assert.equal(good.body.ok, true);
  assert.equal(good.body.score, state.score.total);
  assert.ok(good.body.rank >= 1);

  // Duplicate id is idempotent.
  const dup = await api('/api/v1/daily/score', {
    id: 'test-' + seed, date, seed, contentVersion: CONTENT_VERSION, replay, elapsedMs: 60000, name: 'Tester'
  });
  assert.equal(dup.status, 200);

  // Leaderboard includes the entry.
  const board = await api('/api/v1/daily/leaderboard?date=' + date);
  assert.equal(board.status, 200);
  assert.ok(board.body.entries.some(e => e.name === 'Tester'));

  // Tampered replay rejected.
  const tampered = { ...replay, finalHash: replay.finalHash ^ 0xffff };
  const bad2 = await api('/api/v1/daily/score', { date, seed, contentVersion: CONTENT_VERSION, replay: tampered, elapsedMs: 1000 });
  assert.equal(bad2.status, 422);

  // Malformed commands rejected.
  const bad3 = await api('/api/v1/daily/score', {
    date, seed, contentVersion: CONTENT_VERSION, elapsedMs: 1000,
    replay: { ...replay, commands: [{ slot: 99, row: -1, col: 0 }] }
  });
  assert.equal(bad3.status, 400);
});

test('achievement unlock is idempotent', async () => {
  const a = await api('/api/v1/achievements', { key: 'first_completion', player: 'p1' });
  assert.equal(a.status, 200);
  const b = await api('/api/v1/achievements', { key: 'first_completion', player: 'p1' });
  assert.equal(b.body.unlockedAt, a.body.unlockedAt);
  const bad = await api('/api/v1/achievements', { key: 'BAD KEY!', player: 'p1' });
  assert.equal(bad.status, 400);
});

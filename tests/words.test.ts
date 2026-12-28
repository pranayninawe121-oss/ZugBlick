import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { DE, say } from '../src/words.ts';
import { HUBS } from '../src/disruptions.ts';

const code = readdirSync('src').filter((f) => f.endsWith('.ts') && f !== 'words.ts').map((f) => readFileSync(`src/${f}`, 'utf8')).join('\n');
const gaps = (s: string) => [...new Set(s.match(/\{\w+\}/g) ?? [])].sort().join();

test('every text on screen has a German version', () => {
  const used = [...code.matchAll(/\b(?:say|plural)\(((?:[^()]|\([^()]*\))*)\)/g)]
    .flatMap(([, inside]) => [...inside.matchAll(/'((?:[^'\\]|\\.)+)'|"([^"]+)"/g)].map((m) => m[1] ?? m[2]))
    .filter((s) => /[A-Za-z]{3}/.test(s) && /[ A-Z{]/.test(s) && s !== 'S-Bahn');
  assert.ok(used.length > 150);
  assert.deepEqual([...new Set(used)].filter((s) => !(s in DE)), []);
  assert.deepEqual(HUBS.map((h) => h.region).filter((s) => !(s in DE)), []);
});
test('both languages fill in the same gaps', () => {
  for (const [en, de] of Object.entries(DE)) assert.equal(gaps(de), gaps(en), en);
});
test('fills gaps, and leaves unknown ones alone', () => {
  assert.equal(say('to {place}', { place: 'Köln' }), 'to Köln');
  assert.equal(say('to {place}'), 'to {place}');
});

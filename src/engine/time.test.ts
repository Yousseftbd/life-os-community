import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setTimezone, dayStart, dayEnd } from './time.ts';

test('DST Europe/Paris : 23 h le 28/03/2027, 25 h le 31/10/2027, 24 h sinon', () => {
  setTimezone('Europe/Paris');
  const len = (d: string) => dayEnd(d) - dayStart(d);
  assert.equal(len('2027-03-28'), 23 * 60);
  assert.equal(len('2027-10-31'), 25 * 60);
  assert.equal(len('2027-06-15'), 24 * 60);
});

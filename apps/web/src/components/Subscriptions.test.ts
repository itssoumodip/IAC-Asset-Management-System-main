import { describe, expect, it } from 'vitest';
import { peopleToShow } from './Subscriptions';

const people = (count: number, left: number[] = []) =>
  Array.from({ length: count }, (_, i) => ({ name: `Person ${i + 1}`, left: left.includes(i + 1) }));

describe('people with access to a subscription', () => {
  it('shows someone who has left even when they sort after the first eight', () => {
    const list = people(12, [11]);
    const shown = peopleToShow(list, false);
    expect(shown).toHaveLength(8);
    expect(shown[0]!.name).toBe('Person 11');
    expect(shown[1]!.name).toBe('Person 1');
    expect(list[0]!.name).toBe('Person 1');
  });

  it('shows everyone who has left when they are more than eight', () => {
    const shown = peopleToShow(people(14, [2, 3, 4, 5, 6, 7, 8, 9, 10, 14]), false);
    expect(shown).toHaveLength(10);
    expect(shown.every((p) => p.left)).toBe(true);
  });

  it('shows everyone on request', () => {
    expect(peopleToShow(people(12, [11]), true)).toHaveLength(12);
  });
});

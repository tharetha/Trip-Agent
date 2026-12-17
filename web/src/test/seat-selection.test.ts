import { describe, expect, it } from 'vitest';
import { toggleSeat } from '../lib/seat-selection';

describe('exact seat selection', () => {
  it('does not select an occupied seat', () => {
    expect(toggleSeat([2], 3, [3])).toEqual([2]);
  });
  it('deselects instead of duplicating a selected seat', () => {
    expect(toggleSeat([2, 3], 3, [])).toEqual([2]);
  });
});
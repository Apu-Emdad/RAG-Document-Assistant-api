import { formatDuration } from './format-duration.util.js';

describe('formatDuration', () => {
  it('shows seconds with one decimal under a minute', () => {
    expect(formatDuration(0)).toBe('0.0s');
    expect(formatDuration(17_340)).toBe('17.3s');
  });

  it('shows minutes and seconds from one minute up', () => {
    expect(formatDuration(60_000)).toBe('1m 0s');
    expect(formatDuration(182_400)).toBe('3m 2s');
  });
});

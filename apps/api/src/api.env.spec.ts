import { validateApiEnv } from './api.env.js';

const validEnv = {
  DATABASE_URL: 'postgresql://starter:starter@localhost:5434/starter_db',
  MAX_DISTANCE: '0.5',
  CACHE_MAX_DISTANCE: '0.1',
};

describe('validateApiEnv', () => {
  it('parses valid variables and applies defaults', () => {
    expect(validateApiEnv(validEnv)).toEqual({
      NODE_ENV: 'development',
      PORT: 5000,
      DATABASE_URL: validEnv.DATABASE_URL,
      WEB_ORIGIN: 'http://localhost:5001',
      OLLAMA_URL: 'http://localhost:11434',
      MAX_DISTANCE: 0.5,
      CACHE_MAX_DISTANCE: 0.1,
    });
  });

  it('rejects an invalid WEB_ORIGIN', () => {
    expect(() =>
      validateApiEnv({ ...validEnv, WEB_ORIGIN: 'not a url' }),
    ).toThrow(/WEB_ORIGIN/);
  });

  it.each(['abc', '-1', '3'])('rejects MAX_DISTANCE %s', (value) => {
    expect(() => validateApiEnv({ ...validEnv, MAX_DISTANCE: value })).toThrow(
      /MAX_DISTANCE/,
    );
  });

  it('throws when MAX_DISTANCE is missing', () => {
    expect(() =>
      validateApiEnv({
        DATABASE_URL: validEnv.DATABASE_URL,
        CACHE_MAX_DISTANCE: '0.1',
      }),
    ).toThrow(/- MAX_DISTANCE:/);
  });

  it.each(['abc', '-1', '3'])('rejects CACHE_MAX_DISTANCE %s', (value) => {
    expect(() =>
      validateApiEnv({ ...validEnv, CACHE_MAX_DISTANCE: value }),
    ).toThrow(/CACHE_MAX_DISTANCE/);
  });

  it('throws when CACHE_MAX_DISTANCE is missing', () => {
    expect(() =>
      validateApiEnv({
        DATABASE_URL: validEnv.DATABASE_URL,
        MAX_DISTANCE: '0.5',
      }),
    ).toThrow(/CACHE_MAX_DISTANCE/);
  });

  it('throws when DATABASE_URL is missing', () => {
    expect(() => validateApiEnv({})).toThrow(/DATABASE_URL/);
  });

  it('rejects a non-postgres DATABASE_URL', () => {
    expect(() =>
      validateApiEnv({ ...validEnv, DATABASE_URL: 'mysql://localhost/db' }),
    ).toThrow(/DATABASE_URL/);
  });

  it('rejects a non-numeric port', () => {
    expect(() => validateApiEnv({ ...validEnv, PORT: 'abc' })).toThrow(/PORT/);
  });
});

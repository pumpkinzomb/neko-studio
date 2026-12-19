import {describe, expect, it} from 'vitest';
import {isSignedOut} from './session';

describe('session guard', () => {
  const origin = 'https://studio.example.test';
  it('treats only same-origin API 401s as signed out', () => {
    expect(isSignedOut('/api/sessions', 401, origin)).toBe(true);
    expect(isSignedOut(origin + '/api/artifact?x=1', 401, origin)).toBe(true);
    expect(isSignedOut('/api/sessions', 403, origin)).toBe(false);
    expect(isSignedOut('/api/sessions', 200, origin)).toBe(false);
    expect(isSignedOut('/site/index.html', 401, origin)).toBe(false);
    expect(isSignedOut('https://openrouter.ai/api/v1/models', 401, origin)).toBe(false);
    expect(isSignedOut('https://media.example.test/api/media', 401, origin)).toBe(false);
  });
});

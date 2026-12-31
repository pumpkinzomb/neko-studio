import {describe, expect, it} from 'vitest';
import {visibilityName} from './ReleaseFields';
import {
  cleanTitle,
  DESTINATIONS,
  errorMessage,
  fileIssue,
  formatBytes,
  publishTranslator,
  reasonMessage,
  titleIssue,
  trustedAuthorizeUrl,
  uploadHeader,
  youtubeStudioUrl,
} from './publishCore';

describe('publish core', () => {
  it('cleans and checks titles', () => {
    expect(cleanTitle('  A <cat>\nstory  ')).toBe('A cat story');
    expect([...cleanTitle('가'.repeat(150))]).toHaveLength(100);
    expect(titleIssue('')).toBe(true);
    expect(titleIssue('a>b')).toBe(true);
    expect(titleIssue('고양이 외전')).toBe(false);
  });

  it('checks the selected file', () => {
    expect(fileIssue({name: 'a.mov', type: 'video/quicktime', size: 5000}, 10_000)).toBe('notMp4');
    expect(fileIssue({name: 'a.mp4', type: '', size: 5000}, 10_000)).toBe('');
    expect(fileIssue({name: 'a.mp4', type: 'video/mp4', size: 10}, 10_000)).toBe('tooSmall');
    expect(fileIssue({name: 'a.mp4', type: 'video/mp4', size: 10_001}, 10_000)).toBe('tooLarge');
    expect(formatBytes(64 * 1024 * 1024)).toBe('64.0 MB');
  });

  it('follows sign-in links only to the channel host', () => {
    expect(trustedAuthorizeUrl('youtube', 'https://accounts.google.com/o/oauth2/v2/auth?x=1')).toBe('https://accounts.google.com/o/oauth2/v2/auth?x=1');
    expect(trustedAuthorizeUrl('youtube', 'https://www.tiktok.com/v2/auth/authorize/')).toBe('');
    expect(trustedAuthorizeUrl('tiktok', 'javascript:alert(1)')).toBe('');
    expect(trustedAuthorizeUrl('tiktok', 42)).toBe('');
  });

  it('builds the confirmation header and studio link', () => {
    expect(JSON.parse(decodeURIComponent(uploadHeader('youtube', ' Title ')))).toEqual({
      channel: 'youtube', title: 'Title', confirmed: true, destination: DESTINATIONS.youtube,
    });
    expect(DESTINATIONS).toEqual({youtube: 'youtube:private', tiktok: 'tiktok:inbox',instagram:'instagram:publish-reel'});
    expect(youtubeStudioUrl('dQw4w9WgXcQ')).toBe('https://studio.youtube.com/video/dQw4w9WgXcQ/edit');
    expect(youtubeStudioUrl('../x')).toBe('');
  });

  it('localizes messages and maps unknown codes', () => {
    const en = publishTranslator('en');
    const ko = publishTranslator('ko');
    expect(ko('panel.title')).toBe('채널에 업로드');
    expect(errorMessage(en, 'expired')).toBe(en('error.expired'));
    expect(errorMessage(en, 'weird')).toBe('The upload failed (weird).');
    expect(reasonMessage(ko, {available: false, connected: false, maxBytes: 1, reason: 'originMismatch', openAt: 'http://127.0.0.1:4173'}))
      .toContain('http://127.0.0.1:4173');
    expect(reasonMessage(en, {available: false, connected: false, maxBytes: 1, reason: 'other'})).toBe(en('reason.notConfigured'));
  });
});

describe('visibility names', () => {
  it('names every visibility in both languages instead of showing the API value', () => {
    expect((['private','unlisted','public'] as const).map(v=>visibilityName(v,false))).toEqual(['Private','Unlisted','Public']);
    expect((['private','unlisted','public'] as const).map(v=>visibilityName(v,true))).toEqual(['비공개','일부 공개','전체 공개']);
  });
});

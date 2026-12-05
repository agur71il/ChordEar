import { describe, expect, it } from 'vitest';
import { createVideoService } from '../../videoService';

// Live checks against YouTube (results page scrape, or the Data API when YOUTUBE_API_KEY is set).
// Run with `npm run test:smoke`.
describe('youtube (live smoke)', () => {
  const find = createVideoService({
    http: { timeoutMs: 15_000 },
    ...(process.env.YOUTUBE_API_KEY ? { apiKey: process.env.YOUTUBE_API_KEY } : {}),
  });

  it('finds the official video of an English song', async () => {
    const video = await find({ title: 'Yellow', artist: 'Coldplay', durationMs: 269_000 });
    expect(video).toMatchObject({ provider: 'youtube', id: expect.stringMatching(/^[A-Za-z0-9_-]{11}$/) });
    expect(video!.title).toMatch(/yellow/i);
    expect(Math.abs(video!.durationMs! - 269_000)).toBeLessThanOrEqual(21_000);
  });

  it('finds a Hebrew song', async () => {
    const video = await find({ title: 'ירח', artist: 'שלמה ארצי' });
    expect(video).toMatchObject({ provider: 'youtube', id: expect.stringMatching(/^[A-Za-z0-9_-]{11}$/) });
  });
});

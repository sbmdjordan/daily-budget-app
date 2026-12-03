import { describe, expect, it } from 'vitest';
import { createReviewToken, verifyReviewToken } from './token';
import { rankGuesses } from './rank';

const KEY = 'test-secret';
const NOW = Date.UTC(2026, 10, 11, 12, 0, 0);
const USER = '11111111-1111-4111-8111-111111111111';
const TXN = '22222222-2222-4222-8222-222222222222';

describe('review token', () => {
  it('round-trips the user and transaction it was made for', () => {
    const t = createReviewToken(USER, TXN, NOW, KEY);
    expect(verifyReviewToken(t, NOW, KEY)).toEqual({ userId: USER, transactionId: TXN });
  });

  it('refuses a token signed with a different secret', () => {
    const t = createReviewToken(USER, TXN, NOW, KEY);
    expect(verifyReviewToken(t, NOW, 'other-secret')).toBeNull();
  });

  it('refuses a token whose payload was swapped for another transaction', () => {
    const t = createReviewToken(USER, TXN, NOW, KEY);
    const [, mac] = t.split('.');
    const forged = Buffer.from(
      JSON.stringify({ t: '33333333-3333-4333-8333-333333333333', u: USER, e: NOW + 1e9 }),
    ).toString('base64url');
    expect(verifyReviewToken(`${forged}.${mac}`, NOW, KEY)).toBeNull();
  });

  it('refuses an expired token', () => {
    const t = createReviewToken(USER, TXN, NOW, KEY);
    expect(verifyReviewToken(t, NOW + 15 * 24 * 60 * 60 * 1000, KEY)).toBeNull();
  });

  it('refuses junk', () => {
    for (const junk of [undefined, null, 42, '', 'abc', 'a.b.c', '.', 'x.']) {
      expect(verifyReviewToken(junk, NOW, KEY)).toBeNull();
    }
  });
});

describe('rankGuesses', () => {
  const valid = new Set(['meals', 'groceries', 'toiletries', 'other-food', 'cafe']);

  it('puts payee history first, then AI, then popular, without duplicates', () => {
    expect(
      rankGuesses({
        history: ['groceries'],
        ai: ['meals', 'groceries'],
        popular: ['other-food', 'meals', 'cafe', 'toiletries'],
        valid,
      }),
    ).toEqual(['groceries', 'meals', 'other-food', 'cafe', 'toiletries']);
  });

  it('drops categories that are not valid for this user', () => {
    expect(
      rankGuesses({ history: [], ai: ['archived', 'meals'], popular: ['someone-else'], valid }),
    ).toEqual(['meals']);
  });

  it('respects the limit', () => {
    expect(
      rankGuesses({ history: [], ai: [], popular: [...valid], valid, limit: 2 }),
    ).toEqual(['meals', 'groceries']);
  });
});

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  extractRetryAfterHint,
  formatGeminiError,
  isRetryableQuotaOrDemandError,
  runGeminiWithFallback,
} from './geminiHelpers';

test('isRetryableQuotaOrDemandError detects Gemini 429/503 errors only', () => {
  assert.equal(isRetryableQuotaOrDemandError(Object.assign(new Error('rate limit'), { status: 429 })), true);
  assert.equal(isRetryableQuotaOrDemandError(Object.assign(new Error('busy'), { status: 503 })), true);
  assert.equal(isRetryableQuotaOrDemandError(new Error('RESOURCE_EXHAUSTED')), true);
  assert.equal(isRetryableQuotaOrDemandError(Object.assign(new Error('bad key'), { status: 401 })), false);
  assert.equal(isRetryableQuotaOrDemandError(Object.assign(new Error('bad request'), { status: 400 })), false);
});

test('extractRetryAfterHint parses Gemini retry messages and retry-after headers', () => {
  assert.equal(
    extractRetryAfterHint(new Error('Please retry in 14h52m48s or upgrade')),
    '14 h 52 min'
  );
  assert.equal(
    extractRetryAfterHint({ message: 'Too many requests', headers: { 'retry-after': '95' } }),
    '1 min'
  );
  assert.equal(extractRetryAfterHint(new Error('Random failure')), null);
});

test('formatGeminiError surfaces real Gemini model, limit, and retry delay on 429', () => {
  const err = Object.assign(
    new Error(
      '429 Rate limit exceeded for model gemini-helium (limit: 20 requests per day on Free Tier). Please retry in 14h52m48s.'
    ),
    { status: 429 }
  );
  const formatted = formatGeminiError(err, 'gemini-helium');
  assert.equal(formatted.status, 429);
  assert.equal(formatted.code, 'GEMINI_QUOTA_EXCEEDED');
  assert.equal(formatted.model, 'gemini-helium');
  assert.equal(formatted.retryAfter, '14 h 52 min');
  assert.ok(formatted.message.includes('gemini-helium'));
  assert.ok(formatted.message.includes('20 requests per day on Free Tier'));
  assert.ok(formatted.message.includes('14 h 52 min'));
});

test('runGeminiWithFallback switches to gemini-3.5-flash-lite on 429 but does not swallow 400', async () => {
  const calls: string[] = [];
  const res = await runGeminiWithFallback(async (model) => {
    calls.push(model);
    if (model === 'gemini-helium') {
      throw Object.assign(new Error('429 Rate limit exceeded'), { status: 429 });
    }
    return 'ok-fallback';
  });
  assert.deepEqual(calls, ['gemini-helium', 'gemini-3.5-flash-lite']);
  assert.equal(res.model, 'gemini-3.5-flash-lite');
  assert.equal(res.value, 'ok-fallback');

  const badCalls: string[] = [];
  await assert.rejects(() =>
    runGeminiWithFallback(async (model) => {
      badCalls.push(model);
      throw Object.assign(new Error('400 Invalid argument'), { status: 400 });
    })
  );
  assert.deepEqual(badCalls, ['gemini-helium']);
});

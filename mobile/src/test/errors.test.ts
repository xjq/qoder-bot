import { toUiError, unknownOutcome } from '../business/errors';

describe('error payload mapping (contract v15 fixture)', () => {
  test('memory store unknown codes keep their own sanitized messages and stay non-retryable', () => {
    for (const code of ['MEMORY_STORE_CREATE_UNKNOWN', 'MEMORY_STORE_BIND_UNKNOWN']) {
      const ui = toUiError({ code, retryable: true });
      expect(ui.code).toBe(code);
      expect(ui.message).toContain('Memory Store');
      expect(ui.retryable).toBe(false);
    }
  });

  test('unknown codes still fall back to CLOUD_ERROR', () => {
    expect(toUiError({ code: 'NOT_A_CONTRACT_CODE' }).code).toBe('CLOUD_ERROR');
  });

  test('memory store unknown codes are not send/cancel OUTCOME_UNKNOWN observations', () => {
    expect(unknownOutcome('MEMORY_STORE_CREATE_UNKNOWN')).toBe(false);
    expect(unknownOutcome('MEMORY_STORE_BIND_UNKNOWN')).toBe(false);
    expect(unknownOutcome('SEND_OUTCOME_UNKNOWN')).toBe(true);
  });
});
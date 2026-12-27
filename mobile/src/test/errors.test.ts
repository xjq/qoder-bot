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

// Issue #122: the model errors now describe the chosen model, matching server/errors.mjs and web/src/api.js.
describe('model error messages for a chosen model', () => {
  test.each([
    ['MODEL_UNAVAILABLE', '所选模型不可用'],
    ['CONTEXT_WINDOW_UNSUPPORTED', '所选模型不支持所需的上下文窗口'],
  ])('%s keeps its code and reports the selected-model wording', (code, message) => {
    const ui = toUiError({ code, retryable: false });
    expect(ui).toEqual({ code, message, retryable: false });
  });

  test('both are definite rejections, not unknown outcomes', () => {
    expect(unknownOutcome('MODEL_UNAVAILABLE')).toBe(false);
    expect(unknownOutcome('CONTEXT_WINDOW_UNSUPPORTED')).toBe(false);
  });
});

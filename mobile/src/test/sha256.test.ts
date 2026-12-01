import { createHash } from 'node:crypto';
import { sha256Hex } from '../business/sha256';

const expected = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');

describe('sync SHA-256 for cache namespaces', () => {
  test.each(['', 'abc', '你好，QoderBot', 'emoji 🐳🚀', 'a'.repeat(1000), '$& $$ 字面'])('matches node:crypto for %p', (value) => {
    expect(sha256Hex(value)).toBe(expected(value));
  });

  test('lone surrogates are replaced like UTF-8 encoding', () => {
    expect(sha256Hex('\ud800')).toBe(expected('\ufffd'));
  });

  test('different PATs never share a namespace hash', () => {
    expect(sha256Hex('pat-one')).not.toBe(sha256Hex('pat-two'));
  });
});
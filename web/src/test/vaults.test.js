import { describe, expect, it } from 'vitest';
import { VAULT_IDS_MAX, validVaultSelection } from '../vaults.js';

describe('C181 Vault 绑定本地校验（镜像 v19 输入上限，不 import server 代码）', () => {
  it('空数组合法（清空绑定），0–20 个不重复标识合法', () => {
    expect(VAULT_IDS_MAX).toBe(20);
    expect(validVaultSelection([])).toBe(true);
    expect(validVaultSelection(['v1'])).toBe(true);
    expect(validVaultSelection(Array.from({ length: 20 }, (_, index) => `v${index}`))).toBe(true);
  });

  it('超限、重复、非字符串与空标识拒绝', () => {
    expect(validVaultSelection(Array.from({ length: 21 }, (_, index) => `v${index}`))).toBe(false);
    expect(validVaultSelection(['v1', 'v1'])).toBe(false);
    expect(validVaultSelection(['v1', 42])).toBe(false);
    expect(validVaultSelection(['v1', ''])).toBe(false);
    expect(validVaultSelection(null)).toBe(false);
    expect(validVaultSelection('v1')).toBe(false);
  });
});
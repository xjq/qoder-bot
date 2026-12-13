# C001 QCA Multiagent 能力取证探针（2026-12-13，Issue #58）

一次性独立取证脚本，不进入 `server/` 运行时、不 import 业务层。
取证结论与脱敏证据见 `docs/features/2026-12-13-qca-multiagent-group-capability.md`。

## 运行前提

- 已获用户授权的测试 PAT：默认从 `~/.qoderbot/cache/pats/config.sqlite`（`credentials id=1`）读取；
  也可用环境变量 `QODER_PAT` 直接提供，或 `QODERBOT_PAT_DB` 指定其他凭据库路径。
- PAT 原文不回显、不写入证据文件；证据只记录 sha256 前 12 位指纹。
- 证据目录：`C001_EVIDENCE_DIR`（默认 `~/.qoderbot/c001-probe-evidence/`），
  产出 `evidence.jsonl`（原始 HTTP/SSE 记录）与 `state.json`（阶段间资源 ID）。证据目录不入库。
- 复用测试账号既有 `qoder-bot-env` 环境；不创建、不归档用户环境。

## 执行顺序（仓库根目录）

```bash
node scripts/probes/2026-12-13-c001-multiagent/p1-create-update.mjs      # 创建/校验错误/OCC
node scripts/probes/2026-12-13-c001-multiagent/p2-delegation.mjs         # @点名/自动择员/互相@ + 双路径事件
node scripts/probes/2026-12-13-c001-multiagent/p3-membership-cancel.mjs  # 成员变更/cancel/归档容错
node scripts/probes/2026-12-13-c001-multiagent/p4-cleanup.mjs            # 归档清理 + 回读验证
```

探针资源统一 `qoderbot_c001probe_` 前缀；P4 归档全部临时 Agent/Session 并回读确认无残留。
真实云行为随上游演进可能变化；复跑结论以当次证据为准。
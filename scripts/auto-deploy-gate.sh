#!/usr/bin/env bash
# T3 定时任务「门控脚本」：在每次计划运行前执行，仅当以 0 退出时才启动智能体。
# 退出码 0 = origin/master 相对 /opt/qoder-bot 有新 commit，需要部署；
# 退出码 1 = 已是最新，跳过本次唤醒（不消耗模型轮次）。
# 注意：fetch 失败（网络等）同样非零退出，本次静默跳过，下个周期自动重试。
# 填入门控脚本输入框的内容：/home/xjq/projects/qoder-bot/scripts/auto-deploy-gate.sh
set -Eeuo pipefail
export PATH=/usr/local/bin:/usr/bin:/bin

DEPLOY_DIR=/opt/qoder-bot
REMOTE=origin
BRANCH=master

cd "$DEPLOY_DIR"
git fetch --quiet "$REMOTE" "$BRANCH"

before=$(git rev-parse HEAD)
target=$(git rev-parse "refs/remotes/$REMOTE/$BRANCH")

if [[ "$before" == "$target" ]]; then
  echo "已是最新（$(git rev-parse --short "$before")），跳过本次部署检查" >&2
  exit 1
fi

echo "$REMOTE/$BRANCH 有 $(git rev-list --count "$before..$target") 个新 commit 待部署（$(git rev-parse --short "$before") -> $(git rev-parse --short "$target")）"
exit 0

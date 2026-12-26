#!/usr/bin/env bash
# 本机自动部署：检查 qoder-bot 的 origin/master 是否有新 commit；有则在 /opt/qoder-bot
# 用 docker compose 重新构建镜像并重建容器。
#
# 用法：scripts/auto-deploy-local.sh
# 退出码：0 表示已是最新或部署成功；非 0 表示失败（下次运行会重新尝试）。
# 不写日志文件，也不保存状态；输出只打到标准输出。
set -Eeuo pipefail
export PATH=/usr/local/bin:/usr/bin:/bin

DEPLOY_DIR=/opt/qoder-bot
REMOTE=origin
BRANCH=master
HEALTH_URL=http://127.0.0.1:8090/api/health
HEALTH_TIMEOUT=120

short() { git rev-parse --short "$1"; }

deploy() {
  docker compose up -d --build || return 1

  # 健康检查：/api/health 返回 200，且两个容器都在运行
  local deadline=$((SECONDS + HEALTH_TIMEOUT))
  until curl --noproxy '*' --fail --silent --max-time 5 "$HEALTH_URL" >/dev/null; do
    ((SECONDS < deadline)) || return 1
    sleep 3
  done
  [[ "$(docker compose ps --status running -q | wc -l)" -eq 2 ]] || return 1

  # 清理本项目被新镜像替代后悬空的旧镜像，避免磁盘被反复构建占满（不动卷与其他项目）
  docker image prune --force --filter "label=com.docker.compose.project=qoder-bot" || true
}

cd "$DEPLOY_DIR"
before=$(git rev-parse HEAD)

git fetch --quiet "$REMOTE" "$BRANCH"
target=$(git rev-parse "refs/remotes/$REMOTE/$BRANCH")

if [[ "$before" == "$target" ]]; then
  echo "已是最新（$(short "$before")），无需部署"
  exit 0
fi

if [[ -n "$(git status --porcelain --untracked-files=no)" ]]; then
  echo "ERROR: $DEPLOY_DIR 有未提交的改动，无法快进到 $(short "$target")" >&2
  exit 1
fi

if ! git merge-base --is-ancestor HEAD "$target"; then
  echo "ERROR: 本地 HEAD 与 $REMOTE/$BRANCH 已分叉，无法快进" >&2
  exit 1
fi

echo "发现新 commit（$(short "$before") -> $(short "$target")，共 $(git rev-list --count "$before..$target") 个），开始部署"
git merge --ff-only --quiet "$target"

# 部署失败时把 HEAD 退回原 commit，这样下次运行仍会看到新 commit 并重新尝试
if ! deploy; then
  git reset --hard --quiet "$before"
  echo "ERROR: 部署失败，$DEPLOY_DIR 已退回 $(short "$before")，下次运行时重试" >&2
  exit 1
fi

echo "部署成功：$(short "$target")，健康检查通过"

# What a secure card's session runs in: git, Python, Node and Claude Code, as a user with your ids and no rights
# to become root. The kanban command builds it. A project that needs more has a .kanban/Dockerfile of its own,
# which starts with these two lines:
#   ARG BASE
#   FROM $BASE
# and ends with `USER $BOX_UID` when it changed to root to install something.
FROM node:22-bookworm-slim
ARG BOX_UID=1000
ARG BOX_GID=1000
ARG CLAUDE_VERSION=latest
ENV BOX_UID=$BOX_UID LANG=C.UTF-8 DISABLE_AUTOUPDATER=1 PIP_BREAK_SYSTEM_PACKAGES=1
RUN apt-get update \
 && apt-get install -y --no-install-recommends git python3 python3-pip python3-venv ca-certificates curl \
      ripgrep jq less procps file patch unzip xz-utils make gcc g++ libc6-dev python3-dev \
 && rm -rf /var/lib/apt/lists/*
# The image has a user `node` with id 1000.
RUN userdel -r node 2>/dev/null; \
    (getent group "$BOX_GID" >/dev/null || groupadd -g "$BOX_GID" box) \
 && useradd -u "$BOX_UID" -g "$BOX_GID" -M -d /home/box -s /bin/bash box
RUN npm install -g --no-fund --no-audit "@anthropic-ai/claude-code@$CLAUDE_VERSION"
COPY kanban-in-box /usr/local/bin/kanban
RUN chmod 755 /usr/local/bin/kanban
USER $BOX_UID

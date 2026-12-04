#!/bin/sh
# Puts the site online. The logic is in `coffer deploy setup`, so that a new release of coffer changes it.
CDPATH= cd -- "$(dirname -- "$0")" || exit 1

missing=
if ! command -v node >/dev/null 2>&1; then
  echo 'Node.js is missing. Get it from https://nodejs.org.' >&2
  missing=yes
fi
if ! command -v git >/dev/null 2>&1; then
  echo 'git is missing. Get it from https://git-scm.com.' >&2
  missing=yes
fi
[ -z "$missing" ] || exit 1

# coffer cannot decide this before it is installed.
if [ ! -d node_modules/coffer ]; then
  npm install || exit
fi

exec node node_modules/coffer/bin/coffer.js deploy setup "$@"

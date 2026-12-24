#!/usr/bin/env sh
# Validates a git release tag against package.json version and classifies it.
# Usage: release-kind.sh <tag> <manifest-version>
set -eu

TAG="${1:-}"
MANIFEST="${2:-}"

if [ -z "$TAG" ] || [ -z "$MANIFEST" ]; then
  echo "Usage: release-kind.sh <tag> <manifest-version>" >&2
  exit 1
fi

case "$TAG" in
  v[0-9]*.[0-9]*.[0-9]*-rc[1-9]*)
    BASE="${TAG#v}"
    BASE="${BASE%-rc*}"
    if [ "$BASE" != "$MANIFEST" ]; then
      echo "Tag $TAG base ($BASE) does not match package.json version ($MANIFEST)" >&2
      exit 1
    fi
    echo "version=$MANIFEST"
    echo "kind=rc"
    echo "prerelease=true"
    echo "npm_publish=false"
    ;;
  v[0-9]*.[0-9]*.[0-9]*-beta.[0-9]*)
    VER="${TAG#v}"
    if [ "$VER" != "$MANIFEST" ]; then
      echo "Tag $TAG ($VER) does not match package.json version ($MANIFEST)" >&2
      exit 1
    fi
    echo "version=$VER"
    echo "kind=beta"
    echo "prerelease=true"
    echo "npm_publish=true"
    ;;
  v[0-9]*.[0-9]*.[0-9]*)
    VER="${TAG#v}"
    if [ "$VER" != "$MANIFEST" ]; then
      echo "Tag $TAG ($VER) does not match package.json version ($MANIFEST)" >&2
      exit 1
    fi
    echo "version=$VER"
    echo "kind=full"
    echo "prerelease=false"
    echo "npm_publish=true"
    ;;
  *)
    echo "Invalid tag format: $TAG (expected vX.Y.Z, vX.Y.Z-rcN, or vX.Y.Z-beta.N)" >&2
    exit 1
    ;;
esac

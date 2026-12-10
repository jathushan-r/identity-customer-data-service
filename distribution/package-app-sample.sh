#!/usr/bin/env bash
# Copyright (c) 2026, Choreo Labs LLC. (https://choreolabs.com).
#
# Choreo Labs licenses this file to you under the Apache License,
# Version 2.0 (the "License"); you may not use this file except
# in compliance with the License.
# You may obtain a copy of the License at
#
# http://www.apache.org/licenses/LICENSE-2.0
#
# Unless required by applicable law or agreed to in writing,
# software distributed under the License is distributed on an
# "AS IS" BASIS, WITHOUT WARRANTIES OR CONDITIONS OF ANY
# KIND, either express or implied.  See the License for the
# specific language governing permissions and limitations
# under the License.

# Run from the repository root. Prints the path to the ZIP of the committed sample.

set -euo pipefail

usage="usage: package-app-sample.sh <sample> <dist-dir> <repository> <link-ref>"
SAMPLE="${1:?$usage}"
DIST_DIR="${2:?$usage}"
REPOSITORY="${3:?$usage}"
LINK_REF="${4:?$usage}"

SAMPLE_DIR="samples/apps/$SAMPLE"
[ -f "$SAMPLE_DIR/package.json" ] || { echo "package-app-sample: $SAMPLE_DIR/package.json not found" >&2; exit 1; }

VERSION=$(git show "HEAD:$SAMPLE_DIR/package.json" | node -p "JSON.parse(require('fs').readFileSync(0, 'utf8')).version")
version_component='(0|[1-9][0-9]*)'
if ! [[ $VERSION =~ ^$version_component\.$version_component\.$version_component$ ]]; then
  echo "package-app-sample: expected X.Y.Z without leading zeros in $SAMPLE_DIR/package.json, got '$VERSION'" >&2
  exit 1
fi
NAME="sample-app-${SAMPLE%-sample}-$VERSION"

mkdir -p "$DIST_DIR"
DIST_DIR=$(cd "$DIST_DIR" && pwd)
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT

mkdir "$stage/$NAME"
git archive --format=tar "HEAD:$SAMPLE_DIR" | tar -x -C "$stage/$NAME"
git show HEAD:LICENSE > "$stage/$NAME/LICENSE"

# Repository-relative links break when the sample is extracted on its own.
sed -i.bak "s#](\.\./\.\./\.\./#](https://github.com/$REPOSITORY/blob/$LINK_REF/#g" "$stage/$NAME/README.md"
rm "$stage/$NAME/README.md.bak"

rm -f "$DIST_DIR/$NAME.zip"
(cd "$stage" && COPYFILE_DISABLE=1 zip -rqX "$DIST_DIR/$NAME.zip" "$NAME")
(
  cd "$DIST_DIR"
  shasum -a 256 "$NAME.zip" > "$NAME.zip.sha256"
  if command -v md5sum >/dev/null 2>&1; then
    md5sum "$NAME.zip" > "$NAME.zip.md5"
  else
    md5 -r "$NAME.zip" > "$NAME.zip.md5"
  fi
)

fail() { echo "package-app-sample: $NAME.zip $1" >&2; exit 1; }
entries=$(unzip -Z1 "$DIST_DIR/$NAME.zip")
for required in README.md LICENSE package.json package-lock.json; do
  grep -Fqx "$NAME/$required" <<<"$entries" || fail "is missing $required"
done
grep -E '(^|/)(\.env|node_modules/|dist/)' <<<"$entries" | grep -v '\.env\.example$' && fail "has local files"
readme=$(unzip -p "$DIST_DIR/$NAME.zip" "$NAME/README.md")
grep -Fq '](../' <<<"$readme" && fail "has README links outside the sample"

echo "$DIST_DIR/$NAME.zip"

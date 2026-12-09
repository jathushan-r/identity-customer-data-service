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

#
# Packages a sample app as a source zip, with its checksums, and checks it.
#
# The zip holds the sample's committed files, so a local .env, node_modules or
# build output never ships. The version is the one in the sample's package.json.
# The sample README links into the repository docs with relative paths, which
# break outside the repository, so they are pointed at <link-ref> on GitHub.
#
#   package-sample.sh <sample> <dist-dir> <repository> <link-ref>
#
# For example: package-sample.sh wayfinder-sample target/dist wso2/identity-customer-data-service main
# Run it from the repository root. It prints the path of the zip.

set -euo pipefail

SAMPLE="${1:?usage: package-sample.sh <sample> <dist-dir> <repository> <link-ref>}"
DIST_DIR="${2:?usage: package-sample.sh <sample> <dist-dir> <repository> <link-ref>}"
REPOSITORY="${3:?usage: package-sample.sh <sample> <dist-dir> <repository> <link-ref>}"
LINK_REF="${4:?usage: package-sample.sh <sample> <dist-dir> <repository> <link-ref>}"

SAMPLE_DIR="samples/apps/$SAMPLE"
[ -f "$SAMPLE_DIR/package.json" ] || { echo "package-sample: $SAMPLE_DIR/package.json not found" >&2; exit 1; }

VERSION=$(git show "HEAD:$SAMPLE_DIR/package.json" | node -p "JSON.parse(require('fs').readFileSync(0, 'utf8')).version")
NAME="sample-app-${SAMPLE%-sample}-$VERSION"

mkdir -p "$DIST_DIR"
DIST_DIR=$(cd "$DIST_DIR" && pwd)
stage=$(mktemp -d)
trap 'rm -rf "$stage"' EXIT

# Only committed files: what a clone of the release tag would give.
mkdir "$stage/$NAME"
git archive --format=tar "HEAD:$SAMPLE_DIR" | tar -x -C "$stage/$NAME"
cp LICENSE.txt "$stage/$NAME/LICENSE.txt"
sed -i.bak "s#](\.\./\.\./\.\./#](https://github.com/$REPOSITORY/blob/$LINK_REF/#g" "$stage/$NAME/README.md"
rm "$stage/$NAME/README.md.bak"

rm -f "$DIST_DIR/$NAME.zip"
(cd "$stage" && COPYFILE_DISABLE=1 zip -rqX "$DIST_DIR/$NAME.zip" "$NAME")
(
  cd "$DIST_DIR"
  shasum -a 256 "$NAME.zip" > "$NAME.zip.sha256"
  if command -v md5sum >/dev/null 2>&1; then md5sum "$NAME.zip" > "$NAME.zip.md5"; else md5 -r "$NAME.zip" > "$NAME.zip.md5"; fi
)

# Check what was zipped, not what was staged.
fail() { echo "package-sample: $NAME.zip $1" >&2; exit 1; }
entries=$(unzip -Z1 "$DIST_DIR/$NAME.zip")
for required in README.md LICENSE.txt package.json package-lock.json; do
  grep -qx "$NAME/$required" <<<"$entries" || fail "is missing $required"
done
grep -v "^$NAME/" <<<"$entries" && fail "has entries outside $NAME/"
grep -E '(^|/)(\.env|node_modules/|dist/)' <<<"$entries" | grep -v '\.env\.example$' && fail "has local files"
unzip -p "$DIST_DIR/$NAME.zip" "$NAME/README.md" | grep -q '](\.\./' && fail "has README links outside the sample"

echo "$DIST_DIR/$NAME.zip"

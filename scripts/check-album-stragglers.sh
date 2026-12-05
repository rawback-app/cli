#!/usr/bin/env bash
# A journey is what Rawback used to call an album. This fails when the old
# word comes back outside the places that keep it on purpose:
#
#   - src/journey-api.ts, the one module that spells the pinned SDK's names
#   - src/journey-names.ts, the wire kind and the alias's JSON keys
#   - the hidden `rawback album` alias and the old option values it accepts
#   - Google Photos' own albums (`--album-title`, `--no-album`, `albumUrl`)
#   - tests, which pin wire names and the alias; the agent guide, which states
#     this rule; and the changelog
#
# Run it from anywhere: scripts/check-album-stragglers.sh
set -euo pipefail

cd "$(dirname "$0")/.."

# Files that may say album anywhere.
allowed_files='^(AGENTS\.md|CLAUDE\.md|CHANGELOG\.md|scripts/check-album-stragglers\.sh|src/journey-api\.ts|src/journey-names\.ts|test/[^/]+\.test\.ts):'

# Google Photos vocabulary, removed from a line before it is looked at.
kept_words='--album-title|--no-album|album-title|albumTitle|albumUrl|album_failed|GOOGLE_ALBUM_TITLE|Google( Photos)? album|Album link|an album title|into an album named|album "\$\{'

# The alias and the old names it accepts, one "path:line" pattern each.
allowed_lines=(
  # src/cli.ts: the hidden command, `shares list --type album`, `export google --album`
  "^src/cli\.ts:[0-9]+: +'album',$"
  "^src/cli\.ts:[0-9]+:/\*\* \`shares list --type album\` still works"
  "^src/cli\.ts:[0-9]+: +return value === 'album' \? 'journey' : value$"
  "^src/cli\.ts:[0-9]+: \* \`export google --album\` meant two things"
  "^src/cli\.ts:[0-9]+: +album: ReadonlyArray<"
  "^src/cli\.ts:[0-9]+: +for \(const value of album \?\? \[\]\) \{$"
  "^src/cli\.ts:[0-9]+: \* The \`rawback journey\` command tree\. A journey used to be called an album,$"
  "^src/cli\.ts:[0-9]+: \* so \`rawback album\` registers the tree a second time"
  "^src/cli\.ts:[0-9]+: \* with \`legacyJson\`, which keeps the album-named"
  "^src/cli\.ts:[0-9]+: +\.option\('album', \{$"
  "^src/cli\.ts:[0-9]+: +args\.album as ReadonlyArray<"
  "^src/cli\.ts:[0-9]+: +journeyFlag: '--journey' \| '--album'$"
  "^src/cli\.ts:[0-9]+: +const journeyFlag = journey === undefined && oldNameIds > 0 \? '--album' : '--journey'$"
  # src/google-photos.ts: the old name of --journey, when a message names the flag that was typed
  "^src/google-photos\.ts:[0-9]+: +journeyFlag\?: '--journey' \| '--album'$"
  # src/shares.ts: the old value of --type
  "^src/shares\.ts:[0-9]+:/\*\* \`album\` is what a journey used to be called"
  "^src/shares\.ts:[0-9]+:export type ShareTypeFilter = 'photo' \| 'journey' \| 'album' \| 'dream'$"
  "^src/shares\.ts:[0-9]+: +case 'album':$"
  # Docs: the one mention of the alias and of each old option value
  "^docs/commands\.md:[0-9]+:A journey is what Rawback used to call an album\."
  "^docs/commands\.md:[0-9]+:out of the help, and its \`--json\` output keeps the old key names \(\`albums\`,$"
  "^docs/commands\.md:[0-9]+:\`album\`, \`albumId\`\) where \`rawback journey\` prints"
  "^docs/commands\.md:[0-9]+:\`--type album\` is accepted as the old name of \`--type journey\`"
  "^docs/commands\.md:[0-9]+:reports, which is still \`album\`\.$"
  "^docs/commands\.md:[0-9]+:\`--album <id>\` is accepted as the old name of \`--journey <id>\`"
  "^docs/commands\.md:[0-9]+:the \`input\` object still names the selection \`scope: \"albums\"\` and \`albumIds\`\.$"
  # package.json: this script's own name
  "^package\.json:[0-9]+: +\"lint:names\": \"bash scripts/check-album-stragglers\.sh\",$"
)

status=0

# Tracked and new files that exist (a rename not yet staged still lists the old path).
files() {
  git ls-files -co --exclude-standard | while IFS= read -r path; do
    if [ -e "$path" ]; then printf '%s\n' "$path"; fi
  done
}

named=$(files | grep -i 'album' | grep -v '^scripts/check-album-stragglers\.sh$' || true)
if [ -n "$named" ]; then
  echo 'These paths are still named after albums:' >&2
  echo "$named" >&2
  status=1
fi

patterns=$(printf '%s\n' "${allowed_lines[@]}")
found=$(
  files | tr '\n' '\0' |
    xargs -0 grep -HnIi 'album' -- |
    grep -Ev "$allowed_files" |
    grep -Ev -e "$patterns" |
    sed -E "s/($kept_words)//g" |
    grep -i 'album' || true
)
if [ -n "$found" ]; then
  echo 'These lines say album. Say journey, or add the line to the allowlist in' >&2
  echo 'scripts/check-album-stragglers.sh if the old name is kept on purpose:' >&2
  echo "$found" >&2
  status=1
fi

exit "$status"

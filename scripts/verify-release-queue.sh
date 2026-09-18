#!/usr/bin/env bash
#
# Guard for the scheduled-release queue (DEPLOY.md §8b, DECISIONS.md ADR-78).
#
#   Usage: scripts/verify-release-queue.sh
#
# Two workflows split one contract between them: release_schedule.yml WRITES a
# `pending-release-<UTC stamp>` tag and release_tick.yml READS it. Nothing in
# YAML makes them agree, and the failure is silent and destructive — the tick
# treats a stamp it cannot read as corruption and DELETES it, so a change to
# the producer's format would quietly turn every queued release into a
# destroyed one.
#
# So this file does two jobs:
#
#   1. Runs the real shell/python out of the workflow files against a fake
#      `gh`, covering the branches of the queue and the tick — including
#      round-tripping the stamp the queue PRODUCES through the parser the tick
#      USES, so the two halves are proven to agree rather than assumed to.
#   2. Asserts the constants that are duplicated across files and docs still
#      match. Same technique, and the same reason, as deploy_prod.yml's
#      "Guard — this file's origins still match deploy.yml" step: an automated
#      guard rather than a "remember to update both" comment (ADR-63).
#
# Runs in CI (.github/workflows/workflows_check.yml) and takes no arguments.
# Needs only bash and python3, and is kept bash-3.2 clean so it also runs on a
# macOS laptop before the change is pushed.
#
# EVERY lookup in here must fail CLOSED. Blocks are found by a marker string
# they contain, never by position — an ordinal index would silently test the
# wrong script the first time someone inserts a step, and report ok. Doc
# assertions grep for a whole phrase built from the constant, never for the
# bare number: `6 hours` is a substring of `16 hours`, and DECISIONS.md
# already contains unrelated "6h" mentions that would satisfy a loose match.
#
# What this canNOT check, so you know where the edge is: it executes `run:`
# blocks and greps constants, it does not model the job graph. Removing a job's
# `if:`, its `needs:`, or its `permissions:` is invisible here — actionlint and
# a real run cover that ground.
set -euo pipefail

cd "$(dirname "$0")/.."
WF=".github/workflows"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

pass=0
fail=0
ok()  { printf '  ok    %s\n' "$1"; pass=$((pass + 1)); }
bad() { printf '  FAIL  %s\n        %s\n' "$1" "$2"; fail=$((fail + 1)); }

# --------------------------------------------------------------------------
# Pull every `run: |` block out of a workflow so the SHIPPED script — not a
# copy of it — can be syntax-checked and executed.
# --------------------------------------------------------------------------
extract() {
  python3 - "$1" "$2" <<'PY'
import pathlib, sys
path, outdir = sys.argv[1], pathlib.Path(sys.argv[2])
outdir.mkdir(parents=True, exist_ok=True)
lines = pathlib.Path(path).read_text().splitlines()
n = 0
seen_run = 0
for i, line in enumerate(lines):
    s = line.strip()
    # Only the `run: |` form is understood. Any other spelling would be
    # skipped silently, so count them and let the caller fail on a mismatch.
    if s.startswith("run:"):
        seen_run += 1
    if s != "run: |":
        continue
    # From the first NON-BLANK body line: a body starting with a blank line
    # would otherwise compute indent 0 and swallow the rest of the file.
    body_lines = [l for l in lines[i + 1:] if l.strip()]
    if not body_lines:
        continue
    indent = len(body_lines[0]) - len(body_lines[0].lstrip())
    body = []
    for l in lines[i + 1:]:
        if l.strip() and (len(l) - len(l.lstrip())) < indent:
            break
        body.append(l[indent:] if len(l) >= indent else "")
    n += 1
    (outdir / f"block{n:02d}.sh").write_text("\n".join(body).rstrip() + "\n")
(outdir / "counts").write_text(f"{n} {seen_run}\n")
PY
}

# Find the ONE extracted block containing a marker. Zero matches or more than
# one is an error, never a silent fallback — that is the whole point.
#
# This prints ONLY the path and reports nothing itself. Calling `bad` in here
# would be useless and actively harmful: the caller reads this through `$( )`,
# which runs a SUBSHELL, so the `fail` counter would be incremented in a child
# process and thrown away, and the error text would be captured into the
# variable instead of printed. The guard would then go green while silently
# testing nothing. Reproduced, not theorised — it is why find_block exists.
block_with() {
  local dir="$1" marker="$2" hits n
  hits="$(grep -lF "$marker" "$dir"/*.sh 2>/dev/null || true)"
  n="$(printf '%s\n' "$hits" | grep -c . || true)"
  [ "$n" = "1" ] || return 1
  printf '%s' "$hits"
}

# Assign a located block to a variable, in THIS shell, so a miss is counted.
find_block() { # varname | dir | marker
  local found
  if found="$(block_with "$2" "$3")"; then
    eval "$1=\$found"
  else
    eval "$1=''"
    bad "locate the block containing \"$3\"" \
        "matched 0 or more than 1 block under $(basename "$2") — a step was added, removed or reworded, so its tests would silently not run"
  fi
}

# A stand-in for the gh CLI. Canned state in, DELETE calls recorded out.
mkdir -p "$TMP/bin"
cat > "$TMP/bin/gh" <<'FAKE'
#!/usr/bin/env bash
args="$*"
case "$args" in
  *"-X DELETE"*)
    echo "$args" >> "$DELETES"
    # A FILE, not an env var: this runs as a child process, so an exported
    # variable could never reach the next invocation. Getting this wrong made
    # two tests pass for the wrong reason.
    : > "$DELETES.flag"
    if [ -n "${DELETE_FAIL_MATCH:-}" ]; then
      case "$args" in *"$DELETE_FAIL_MATCH"*) exit 1 ;; esac
      exit 0
    fi
    [ "${DELETE_FAIL:-0}" = "1" ] && exit 1
    exit 0 ;;
  *matching-refs*)
    # Used two ways: listing the queue, and the tick re-reading one ref after
    # a failed delete. RE_READ controls the second: "gone" (empty, HTTP 200),
    # "there" (still listed), or "error" (the call itself fails).
    if [ -n "${RE_READ:-}" ] && [ -f "$DELETES.flag" ]; then
      case "$RE_READ" in
        gone)  exit 0 ;;
        there) printf '%s\n' "$REFS"; exit 0 ;;
        error) exit 1 ;;
      esac
    fi
    printf '%s' "$REFS"; [ -n "$REFS" ] && echo
    exit 0 ;;
  *"git/ref/tags/"*)
    # Once the ref has been deleted this endpoint 404s, and real `gh api`
    # exits non-zero. Modelling that is what makes the ordering in the tick
    # testable: reading the target AFTER the delete must fail, not quietly
    # return a stale value.
    if [ -f "$DELETES.flag" ]; then exit 1; fi
    case "$args" in
      *".object.type"*) echo "${OBJ_TYPE:-commit}"; exit 0 ;;
      *".object.sha"*)  echo "${OBJ_SHA:-1111111111111111111111111111111111111111}"; exit 0 ;;
      *) echo '{}'; exit 0 ;;
    esac ;;
  *"-X POST"*)
    [ "${POST_FAIL:-0}" = "1" ] && exit 1
    echo '{}'; exit 0 ;;
esac
echo "fake gh: unhandled call: $args" >&2
exit 1
FAKE
chmod +x "$TMP/bin/gh"
PATH="$TMP/bin:$PATH"
export PATH REPO=owner/repo GH_TOKEN=x
export RUNNER_TEMP="$TMP"

for w in release_tick release_schedule deploy_prod; do
  extract "$WF/$w.yml" "$TMP/$w"
  set -- $(cat "$TMP/$w/counts")
  if [ "$1" != "$2" ]; then
    bad "$w.yml: every run: step was extracted" \
        "$2 run: steps present but only $1 use the 'run: |' form this guard understands"
  fi
done

stamp_at() { # hours from now -> UTC stamp
  python3 -c "
from datetime import datetime,timedelta,timezone
print((datetime.now(timezone.utc)+timedelta(hours=$1)).strftime('%Y%m%dT%H%MZ'))"
}

reset_state() {
  export GITHUB_OUTPUT="$TMP/out";        : > "$GITHUB_OUTPUT"
  export GITHUB_STEP_SUMMARY="$TMP/summary"; : > "$GITHUB_STEP_SUMMARY"
  export DELETES="$TMP/deletes";          : > "$DELETES"
  rm -f "$TMP/deletes.flag"
  unset OBJ_TYPE OBJ_SHA DELETE_FAIL DELETE_FAIL_MATCH POST_FAIL RE_READ \
        REFS RAW WINDOW DATE ACTION SHA STAMP LOCAL REMOVED QUEUED CLEARED || true
}

run_block() { # script -> sets rc, out
  # GitHub's default `run` shell is `bash --noprofile --norc -eo pipefail`.
  # Match it, so a pipeline added to a step later is tested under the same
  # rules production uses.
  set +e
  out="$(bash --noprofile --norc -eo pipefail "$1" 2>&1)"
  rc=$?
  set -e
}

# Locate every block this guard drives, by content. A miss is reported by
# block_with itself and leaves the variable empty, which skips its tests and
# keeps the overall run red.
find_block SHA_SCHED "$TMP/release_schedule" 'must be a full 40-character'
find_block SHA_PROD  "$TMP/deploy_prod"      'is not a full 40-character'
find_block RESOLVE   "$TMP/release_schedule" 'ZoneInfo("Asia/Hong_Kong")'
find_block CLEAR     "$TMP/release_schedule" 'could not remove'
find_block QUEUE     "$TMP/release_schedule" 'ref=refs/tags/pending-release-'
find_block SUMMARY   "$TMP/release_schedule" 'GITHUB_STEP_SUMMARY'
find_block TICK      "$TMP/release_tick"     'GRACE_HOURS'


echo "== every run: block parses =="
for d in "$TMP/release_tick" "$TMP/release_schedule" "$TMP/deploy_prod"; do
  for b in "$d"/*.sh; do
    bash -n "$b" 2>"$TMP/err" || bad "$(basename "$d")/$(basename "$b") parses" "$(cat "$TMP/err")"
  done
done
ok "all run: blocks in 3 workflows parse"

# --------------------------------------------------------------------------
# The SHA validator. Two copies exist (deploy_prod.yml, release_schedule.yml);
# each is tiny and stable, which is why they are duplicated rather than
# abstracted — but the `grep -Eq` trap their comments describe was REPRODUCED,
# not theorised, so both copies get pinned here.
# --------------------------------------------------------------------------
echo ""
echo "== SHA validation (both copies) =="
GOOD=6e7466f8a1b2c3d4e5f60718293a4b5c6d7e8f90
for pair in "release_schedule:$SHA_SCHED" "deploy_prod:$SHA_PROD"; do
  who="${pair%%:*}"; script="${pair#*:}"
  [ -n "$script" ] || continue
  for case in "$GOOD:0:full 40-char hex" "6e7466f:1:short" "${GOOD}0:1:41 chars" \
              "6E7466F8A1B2C3D4E5F60718293A4B5C6D7E8F90:1:uppercase" \
              "6e7466f8a1b2c3d4e5f60718293a4b5c6d7e8fzz:1:non-hex" ":1:empty"; do
    raw="${case%%:*}"; rest="${case#*:}"; want="${rest%%:*}"; label="${rest#*:}"
    reset_state; export RAW="$raw"
    run_block "$script"
    [ "$rc" = "$want" ] && ok "$who: $label" || bad "$who: $label" "rc=$rc want=$want"
  done
  # The multi-line case is the reproduced one: a two-line value whose first
  # line is valid hex must NOT pass, because $GITHUB_OUTPUT would then get two
  # well-formed lines and the last would win.
  reset_state; RAW="$(printf '%s\n%s' "$GOOD" "$GOOD")"; export RAW
  run_block "$script"
  [ "$rc" = 1 ] && ok "$who: two-line input" || bad "$who: two-line input" "rc=$rc want=1"
done

# --------------------------------------------------------------------------
# THE contract: what the queue writes, the tick must read.
# --------------------------------------------------------------------------
echo ""
echo "== queue -> tick stamp round-trip =="
if [ -n "$RESOLVE" ] && [ -n "$TICK" ]; then
  for h in 11:00 16:00 21:00 23:30; do
    reset_state; export WINDOW="$h" DATE=""
    run_block "$RESOLVE"
    st="$(sed -n 's/^stamp=//p' "$GITHUB_OUTPUT")"
    if [ "$rc" != 0 ] || [ -z "$st" ]; then
      bad "window $h resolves" "rc=$rc stamp='$st'"; continue
    fi
    # Does the stamp actually mean the hour the operator asked for? The
    # round-trip below proves the two halves agree on the FORMAT; it would
    # happily agree on a wrong instant. This is the thing the operator cares
    # about, so convert the UTC stamp back to UTC+8 and check the hour.
    back="$(python3 -c "
from datetime import datetime, timezone
from zoneinfo import ZoneInfo
print(datetime.strptime('$st', '%Y%m%dT%H%MZ')
      .replace(tzinfo=timezone.utc)
      .astimezone(ZoneInfo('Asia/Hong_Kong')).strftime('%H:%M'))")"
    if [ "$back" = "$h" ]; then
      ok "window $h -> $st really is $h in UTC+8"
    else
      bad "window $h -> $st really is $h in UTC+8" "it is $back in UTC+8"
    fi

    # Feed the queue's own output to the TICK's classifier. A freshly queued
    # release must always come back "future"; anything else means the two
    # halves have drifted apart.
    reset_state; export REFS="refs/tags/pending-release-$st"
    run_block "$TICK"
    del="$(grep -c . "$DELETES" || true)"
    if [ "$rc" = 0 ] && [ "$del" = 0 ] && printf '%s' "$out" | grep -q "not due yet"; then
      ok "window $h -> $st -> tick says not due yet"
    else
      bad "window $h -> $st round-trip" "rc=$rc deletes=$del out=$out"
    fi
  done
fi

echo ""
echo "== time resolution rejects bad input =="
if [ -n "$RESOLVE" ]; then
  # Fields are separated by "|" because a window now contains a colon.
  for case in "24:00||hour 24" "7:00||unpadded hour" "16||no minutes" \
              "16:60||minute 60" "16:00|2020-01-05|past date" \
              "16:00|2027/01/05|wrong date format" "16:00|not-a-date|garbage date"; do
    w="${case%%|*}"; rest="${case#*|}"; d="${rest%%|*}"; label="${rest#*|}"
    reset_state; export WINDOW="$w" DATE="$d"
    run_block "$RESOLVE"
    [ "$rc" != 0 ] && ok "rejected: $label" || bad "rejected: $label" "rc=0, should have failed"
  done
fi

# --------------------------------------------------------------------------
# The tick's branches. The destructive ones matter most.
# --------------------------------------------------------------------------
echo ""
echo "== tick behaviour =="
RELSHA=abcdef0123456789abcdef0123456789abcdef01  # fixture; NOT the $SHA the blocks read
tick() { # label | REFS | extra env | want rc | want sha | want deletes
  [ -n "$TICK" ] || return 0
  reset_state
  export REFS="$2"
  [ -n "$3" ] && eval "export $3"
  run_block "$TICK"
  got="$(sed -n 's/^sha=//p' "$GITHUB_OUTPUT")"
  del="$(grep -c . "$DELETES" || true)"
  if [ "$rc" = "$4" ] && [ "$got" = "$5" ] && [ "$del" = "$6" ]; then
    ok "$1"
  else
    bad "$1" "rc=$rc(want $4) sha='$got'(want '$5') deletes=$del(want $6)"
    printf '%s\n' "$out" | sed 's/^/        | /'
  fi
}
tick "empty queue does nothing"        ""                                       ""                    0 ""     0
tick "not due yet"                     "refs/tags/pending-release-$(stamp_at 5)" ""                    0 ""     0
tick "due -> consumes and releases"    "refs/tags/pending-release-$(stamp_at -0.2)" "OBJ_SHA=$RELSHA"     0 "$RELSHA" 1
tick "5h late is still within grace"   "refs/tags/pending-release-$(stamp_at -5)"   "OBJ_SHA=$RELSHA"     0 "$RELSHA" 1
tick "7h late expires, does NOT fire"  "refs/tags/pending-release-$(stamp_at -7)"   ""                 1 ""     1
tick "malformed stamp expires"         "refs/tags/pending-release-NOT-A-TIME"       ""                 1 ""     1
tick "truncated stamp is malformed"    "refs/tags/pending-release-2026091T0800Z"    ""                 1 ""     1
tick "annotated tag refused, not consumed" "refs/tags/pending-release-$(stamp_at -0.2)" "OBJ_TYPE=tag" 1 ""     0
tick "two queued -> clear both, deploy nothing" "refs/tags/pending-release-$(stamp_at -1)
refs/tags/pending-release-$(stamp_at -2)"                                          ""                 1 ""     2
tick "two queued, deletes failing -> still tries both" "refs/tags/pending-release-$(stamp_at -1)
refs/tags/pending-release-$(stamp_at -2)"                                          "DELETE_FAIL=1"    1 ""     2
# The three faces of a failed delete MUST report differently. Reporting a real
# error as the benign race gives a green run that deploys nothing, forever;
# reporting "cannot tell" as "gone" does the same for an API outage.
tick "delete failed, ref GONE -> quiet stop" "refs/tags/pending-release-$(stamp_at -0.2)" \
     "DELETE_FAIL=1 RE_READ=gone"                                                  0 ""     1
tick "delete failed, ref STILL THERE -> loud" "refs/tags/pending-release-$(stamp_at -0.2)" \
     "DELETE_FAIL=1 RE_READ=there"                                                 1 ""     1
tick "delete failed, cannot tell -> loud" "refs/tags/pending-release-$(stamp_at -0.2)" \
     "DELETE_FAIL=1 RE_READ=error"                                                 1 ""     1

# --------------------------------------------------------------------------
# The queue side: clearing, creating, and what the run summary CLAIMS.
# --------------------------------------------------------------------------
echo ""
echo "== queue: clear / create =="
clear_case() { # label | REFS | extra env | want rc | want deletes | want removed
  [ -n "$CLEAR" ] || return 0
  reset_state; export REFS="$2"
  [ -n "$3" ] && eval "export $3"
  run_block "$CLEAR"
  del="$(grep -c . "$DELETES" || true)"
  rem="$(sed -n 's/^removed=//p' "$GITHUB_OUTPUT")"
  if [ "$rc" = "$4" ] && [ "$del" = "$5" ] && [ "$rem" = "$6" ]; then ok "$1"
  else bad "$1" "rc=$rc(want $4) deletes=$del(want $5) removed='$rem'(want '$6')"; fi
}
A=pending-release-20260917T0800Z
B=pending-release-20260918T0800Z
clear_case "nothing queued is not an error" ""                  ""  0 0 ""
clear_case "one queued is removed"          "refs/tags/$A"      ""  0 1 "$A"
clear_case "two queued are both removed"    "refs/tags/$A
refs/tags/$B"                                                   ""  0 2 "$A $B"
# The partial failure: what was already removed must still be REPORTED, or the
# summary cannot warn that the queue was destroyed and not replaced.
clear_case "partial failure still reports what went" "refs/tags/$A
refs/tags/$B"                                      "DELETE_FAIL_MATCH=$B"  1 2 "$A"

if [ -n "$QUEUE" ]; then
  reset_state; export SHA="$GOOD" STAMP=20260917T0800Z
  run_block "$QUEUE"
  [ "$rc" = 0 ] && ok "queue: creates the tag" || bad "queue: creates the tag" "rc=$rc $out"
  reset_state; export SHA="$GOOD" STAMP=20260917T0800Z POST_FAIL=1
  run_block "$QUEUE"
  [ "$rc" != 0 ] && ok "queue: a failed create fails the step" \
                 || bad "queue: a failed create fails the step" "rc=0"
fi

echo ""
echo "== queue: the summary reports OUTCOME, not intent =="
sum_case() { # label | env | must contain | must NOT contain
  [ -n "$SUMMARY" ] || return 0
  reset_state
  eval "export $2"
  run_block "$SUMMARY"
  body="$(cat "$GITHUB_STEP_SUMMARY")"
  if [ "$rc" != 0 ]; then bad "$1" "summary step failed: $out"; return; fi
  if ! printf '%s' "$body" | grep -qF "$3"; then
    bad "$1" "expected to find \"$3\" in the summary"; return
  fi
  if [ -n "$4" ] && printf '%s' "$body" | grep -qF "$4"; then
    bad "$1" "summary wrongly claims \"$4\""; return
  fi
  ok "$1"
}
sum_case "queued ok -> says queued" \
  "ACTION=queue QUEUED=success SHA=$GOOD STAMP=20260917T0800Z LOCAL='2026-09-17 16:00 (UTC+8)' REMOVED=" \
  "Release queued" ""
# The case the first review caught: clear succeeded, create failed, so there
# is NOTHING queued. Claiming "Release queued" there is the dangerous lie.
sum_case "create failed after clear -> does NOT claim queued" \
  "ACTION=queue QUEUED=failure STAMP=20260917T0800Z REMOVED=$A" \
  "Nothing is queued" "Release queued"
sum_case "create failed after clear -> warns the old queue is gone" \
  "ACTION=queue QUEUED=failure STAMP=20260917T0800Z REMOVED=$A" \
  "removed the release that WAS queued" ""
sum_case "cancel that removed something" \
  "ACTION=cancel CLEARED=success QUEUED=skipped REMOVED=$A" \
  "Queue cleared" ""
sum_case "cancel with nothing queued is honest" \
  "ACTION=cancel CLEARED=success QUEUED=skipped REMOVED=" \
  "Nothing was queued" "Queue cleared"
sum_case "a failed cancel does not claim success" \
  "ACTION=cancel CLEARED=failure QUEUED=skipped REMOVED=" \
  "Cancel failed" "Queue cleared"

# --------------------------------------------------------------------------
# Constants that live in more than one file. Each assertion greps for a whole
# PHRASE built from the constant, never the bare number.
# --------------------------------------------------------------------------
echo ""
echo "== duplicated constants still agree =="

sched_prefix="$(sed -n 's|.*ref=refs/tags/\(pending-release-\).*|\1|p' "$WF/release_schedule.yml" | head -1)"
tick_prefix="$(sed -n 's|.*matching-refs/tags/\(pending-release-\).*|\1|p' "$WF/release_tick.yml" | head -1)"
if [ -n "$sched_prefix" ] && [ "$sched_prefix" = "$tick_prefix" ]; then
  ok "tag prefix matches in both workflows ($sched_prefix)"
else
  bad "tag prefix matches in both workflows" "schedule='$sched_prefix' tick='$tick_prefix'"
fi

# Every window the operator can pick must have a cron shortly AFTER it, and
# every cron must serve a window. A window with no cron behind it is the worst
# possible bug here: the queue is accepted, and then nothing ever wakes up to
# fire it — it just sits until it expires. A cron serving no window is wasted
# billed minutes. Neither is visible in either file on its own.
windows_check="$(python3 - <<'PY'
import pathlib, re

sched = pathlib.Path(".github/workflows/release_schedule.yml").read_text()
tick = pathlib.Path(".github/workflows/release_tick.yml").read_text()
deploy = pathlib.Path("DEPLOY.md").read_text()
OFFSET_MAX = 15  # minutes a cron may sit after its window

def out(good, label, detail=""):
    print(("PASS " + label) if good else f"FAIL {label} :: {detail}")

block = re.search(r"window:.*?options:\s*\[([^\]]*)\]", sched, re.S)
windows = re.findall(r'"(\d{2}:\d{2})"', block.group(1)) if block else []
# cron is "MINUTE HOUR * * *"
crons = [int(h) * 60 + int(mi)
         for mi, h in re.findall(r'-\s*cron:\s*"(\d{1,2}) (\d{1,2}) \* \* \*"', tick)]

if not windows:
    out(False, "the window dropdown is readable", "no options list found in release_schedule.yml")
elif not crons:
    out(False, "the tick's crons are readable", "no daily cron lines found in release_tick.yml")
else:
    out(len(windows) == len(crons), f"{len(windows)} windows and {len(crons)} crons",
        f"{len(windows)} windows but {len(crons)} crons — one of them serves nothing")
    unmatched = list(crons)
    for w in windows:
        hh, mm = (int(x) for x in w.split(":"))
        utc = (hh * 60 + mm - 8 * 60) % 1440           # UTC+8 -> UTC
        hit = next((c for c in unmatched
                    if 0 < (c - utc) % 1440 <= OFFSET_MAX), None)
        if hit is None:
            out(False, f"window {w} has a cron just after it",
                f"nothing in release_tick.yml wakes up within {OFFSET_MAX} min after "
                f"{utc // 60:02d}:{utc % 60:02d} UTC — a release queued for {w} would never fire")
        else:
            unmatched.remove(hit)
            out(True, f"window {w} is served by cron {hit // 60:02d}:{hit % 60:02d} UTC "
                      f"(+{(hit - utc) % 1440} min)")
    for c in unmatched:
        out(False, f"cron {c // 60:02d}:{c % 60:02d} UTC serves a window",
            "this cron matches no window in the dropdown — it burns billed minutes for nothing")
    for w in windows:
        out(w in deploy, f"DEPLOY.md lists the {w} window",
            f"{w} is offered in the dropdown but DEPLOY.md never mentions it")
PY
)"
while IFS= read -r line; do
  case "$line" in
    "PASS "*) ok "${line#PASS }" ;;
    "FAIL "*) rest="${line#FAIL }"; bad "${rest%% :: *}" "${rest#* :: }" ;;
  esac
done <<< "$windows_check"

grace="$(sed -n 's/^ *GRACE_HOURS = \([0-9]\{1,\}\).*/\1/p' "$WF/release_tick.yml" | head -1)"
if [ -z "$grace" ]; then
  bad "grace window readable" "GRACE_HOURS not found in release_tick.yml"
else
  grep -qF "More than ${grace} hours late" DEPLOY.md \
    && ok "DEPLOY.md's table states the ${grace}h grace window" \
    || bad "DEPLOY.md's table states the ${grace}h grace window" "code says ${grace}h"
  # Scoped to ADR-78: DECISIONS.md carries unrelated "6h" mentions elsewhere
  # (ADR-29, and the rejected sleeping-job's 6-hour job cap), which a bare
  # number search would happily match.
  sed -n '/^## ADR-78/,/^## ADR-79/p' DECISIONS.md > "$TMP/adr78"
  grep -qF "more than **${grace} hours** past due" "$TMP/adr78" \
    && ok "ADR-78 states the ${grace}h grace window" \
    || bad "ADR-78 states the ${grace}h grace window" "code says ${grace}h"
fi

# release_tick.yml is the clock. If it can be dispatched from a branch, its
# first act (deleting the queued tag) happens on that branch's terms, and the
# deploy it then calls is that branch's copy.
for f in release_tick release_schedule deploy_prod; do
  grep -qF 'REF" = "refs/heads/main"' "$WF/$f.yml" \
    && ok "$f.yml refuses to run from a non-main ref" \
    || bad "$f.yml refuses to run from a non-main ref" "the main guard is missing"
done

echo ""
if [ "$fail" != 0 ]; then
  echo "verify-release-queue: $pass passed, $fail FAILED"
  exit 1
fi
echo "verify-release-queue: $pass checks passed"

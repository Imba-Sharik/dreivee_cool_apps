#!/usr/bin/env bash
set -euo pipefail
umask 077

release=${1:?release directory required}
export IMAGE_TAG=${2:?commit SHA required}
run=${3:?workflow run number required}
[[ $IMAGE_TAG =~ ^[0-9a-f]{40}$ && $run =~ ^[1-9][0-9]*$ ]]

root="$HOME/drivee-copilot"
export VOICE_SECRETS_FILE="$root/config/voice.env"
export WAKE_SECRETS_FILE="$root/config/wake.env"
compose=(docker compose --project-name drivee-copilot --env-file "$root/config/production.env"
  -f "$release/compose.yaml" -f "$release/compose.production.yaml")

exec 9>"$root/deploy.lock"
flock 9
if [[ -f "$root/latest-run" ]] && ((run < $(<"$root/latest-run"))); then
  echo "Skipping deploy from an older workflow run ($run)."
  exit 0
fi

staged_secrets=$(mktemp "$root/config/voice.env.XXXXXX")
staged_wake=
trap 'rm -f -- "$staged_secrets" "${staged_wake:-}"' EXIT
staged_wake=$(mktemp "$root/config/wake.env.XXXXXX")
IFS= read -r wake_secret
if [[ ${#wake_secret} -lt 32 || $wake_secret != *[![:space:]]* || $wake_secret == *$'\r'* ]]; then
  echo "Invalid WAKE_JWT_SECRET." >&2
  exit 1
fi
printf 'WAKE_JWT_SECRET=%s\n' "$wake_secret" > "$staged_wake"
unset wake_secret
chmod 0600 "$staged_wake"
bash "$release/infra/write-voice-env.sh" "$staged_secrets"

VOICE_SECRETS_FILE="$staged_secrets" WAKE_SECRETS_FILE="$staged_wake" "${compose[@]}" config --quiet
VOICE_SECRETS_FILE="$staged_secrets" WAKE_SECRETS_FILE="$staged_wake" "${compose[@]}" pull
mv -fT "$staged_secrets" "$VOICE_SECRETS_FILE"
mv -fT "$staged_wake" "$WAKE_SECRETS_FILE"
printf '%s\n' "$run" > "$root/latest-run.tmp"
mv -f "$root/latest-run.tmp" "$root/latest-run"

if ! "${compose[@]}" up -d --no-build --pull never --wait --wait-timeout 180; then
  "${compose[@]}" ps
  exit 1
fi

for attempt in {1..6}; do
  if "${compose[@]}" exec -T backend python - < "$release/infra/smoke.py"; then
    ln -sfn "$release" "$root/current"
    printf 'Deployed %s\n' "$IMAGE_TAG"
    exit 0
  fi
  if ((attempt < 6)); then
    sleep 10
  fi
done

echo "Public smoke checks failed after deploying $IMAGE_TAG." >&2
exit 1

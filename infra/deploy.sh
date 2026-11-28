#!/usr/bin/env bash
set -euo pipefail
umask 077

release=${1:?release directory required}
export IMAGE_TAG=${2:?commit SHA required}
run=${3:?workflow run number required}
[[ $IMAGE_TAG =~ ^[0-9a-f]{40}$ && $run =~ ^[1-9][0-9]*$ ]]

root="$HOME/drivee-copilot"
compose=(docker compose --project-name drivee-copilot --env-file "$root/config/production.env"
  -f "$release/compose.yaml" -f "$release/compose.production.yaml")

exec 9>"$root/deploy.lock"
flock 9
if [[ -f "$root/latest-run" ]] && ((run < $(<"$root/latest-run"))); then
  echo "Skipping deploy from an older workflow run ($run)."
  exit 0
fi

"${compose[@]}" config --quiet
"${compose[@]}" pull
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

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

check_disk_space() {
  local path=$1 label=$2 space available usage
  # POSIX df outputs one row per filesystem and reports space in KiB with -k.
  space=$(df -Pk -- "$path" | awk 'NR == 2 { print $4, $5 }') || return 1
  read -r available usage <<< "$space"
  usage=${usage%%%}
  if [[ ! $available =~ ^[0-9]+$ || ! $usage =~ ^[0-9]+$ ]]; then
    printf 'Could not read disk usage for %s.\n' "$label" >&2
    return 1
  fi
  if ((usage >= 80)); then
    printf '::warning::Production VPS disk for %s is %s%% full.\n' "$label" "$usage"
  fi
  if ((available < 5 * 1024 * 1024)); then
    printf 'Production VPS needs at least 5 GiB free for %s before pulling images (available: %s KiB).\n' \
      "$label" "$available" >&2
    return 1
  fi
}

prune_old_release_images() {
  local previous_tag=$1 images containers ref repository tags candidate tag
  images=$("${compose[@]}" config --images frontend backend) || return 1
  containers=$(docker ps -a --format '{{.Image}}') || return 1
  while IFS= read -r ref; do
    [[ $ref == *":$IMAGE_TAG" ]] || continue
    repository=${ref%:*}
    if [[ -n $previous_tag ]] && ! docker image inspect "$repository:$previous_tag" >/dev/null 2>&1; then
      printf '::warning::Rollback image %s:%s is not local. Pull it before rolling back.\n' \
        "$repository" "$previous_tag"
    fi
    tags=$(docker image ls --format '{{.Repository}}:{{.Tag}}' "$repository") || return 1
    while IFS= read -r candidate; do
      tag=${candidate##*:}
      [[ ${candidate%:*} == "$repository" && $tag =~ ^[0-9a-f]{40}$ ]] || continue
      [[ $tag == "$IMAGE_TAG" || $tag == "$previous_tag" ]] && continue
      grep -Fxq -- "$candidate" <<< "$containers" && continue
      if ! docker image rm "$candidate"; then
        printf '::warning::Could not remove old deployment image %s.\n' "$candidate"
      fi
    done <<< "$tags"
  done <<< "$images"
}

docker_root=$(docker info --format '{{.DockerRootDir}}')
check_disk_space "${docker_root:?Docker data directory is required}" Docker
check_disk_space "$root" deployment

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
    current_release=$(readlink "$root/current" || true)
    current_tag=${current_release##*/}
    current_tag=${current_tag%%.*}
    if [[ $current_tag =~ ^[0-9a-f]{40}$ && $current_tag != "$IMAGE_TAG" ]]; then
      ln -sfn "$current_release" "$root/previous"
    fi
    ln -sfn "$release" "$root/current"
    previous_release=$(readlink "$root/previous" || true)
    previous_tag=${previous_release##*/}
    previous_tag=${previous_tag%%.*}
    if ! prune_old_release_images "$previous_tag"; then
      echo '::warning::Could not finish cleaning up old deployment images.'
    fi
    printf 'Deployed %s\n' "$IMAGE_TAG"
    exit 0
  fi
  if ((attempt < 6)); then
    sleep 10
  fi
done

echo "Public smoke checks failed after deploying $IMAGE_TAG." >&2
exit 1

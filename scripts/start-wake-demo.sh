#!/usr/bin/env bash
set -euo pipefail

cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.."
state=.local-logs/wake-demo
model_dir="$state/model-v1"
asset_url="https://api.github.com/repos/NocarDvanSiegfried/dreivee_cool_apps/releases/assets/817242466"
asset_sha=f6681cac3a1518ef781c5f679b2f022b0fe14fd40616397517c0606ef25a7c6b

for tool in curl git openssl sha256sum tar docker; do
  command -v "$tool" >/dev/null || { printf 'Missing command: %s\n' "$tool" >&2; exit 1; }
done
docker compose version >/dev/null
docker info >/dev/null

umask 077
mkdir -p "$state"
if ! mkdir "$state/.start-lock" 2>/dev/null; then
  printf 'Another wake demo launcher is active.\n' >&2
  exit 1
fi
scratch=
cleanup() {
  if [[ -n "$scratch" && "$scratch" == "$state"/download.* && -d "$scratch" ]]; then
    rm -rf -- "$scratch"
  fi
  rmdir "$state/.start-lock"
}
trap cleanup EXIT

if [[ ! -d "$model_dir" ]]; then
  scratch=$(mktemp -d "$state/download.XXXXXXXX")
  archive="$scratch/drivee-ru-v1.tar.gz"
  printf 'Downloading the Drivee Vosk model (120 MB)…\n'
  # Credentials travel through stdin, so they do not appear in command arguments.
  set +x
  token=${GH_TOKEN:-${GITHUB_TOKEN:-}}
  if [[ -z "$token" ]]; then
    credentials=$(printf 'protocol=https\nhost=github.com\npath=NocarDvanSiegfried/dreivee_cool_apps.git\n\n' | git credential fill) || {
      printf 'Sign in to GitHub with your Git credential helper, or set GH_TOKEN with repository Contents read access.\n' >&2
      exit 1
    }
    while IFS= read -r line; do
      case "$line" in password=*) token=${line#password=} ;; esac
    done <<< "$credentials"
    unset credentials line
  fi
  [[ "$token" =~ ^[A-Za-z0-9_]+$ ]] || { printf 'GitHub token unavailable.\n' >&2; exit 1; }
  printf 'header = "Authorization: Bearer %s"\n' "$token" |
    curl --config - --fail --silent --show-error --location --retry 2 --connect-timeout 15 --max-time 300 \
      --proto '=https' --proto-redir '=https' --header 'Accept: application/octet-stream' \
      --output "$archive" "$asset_url"
  unset token
  if ! printf '%s  %s\n' "$asset_sha" "$archive" | sha256sum --check --status; then
    printf 'The model archive did not match its SHA-256 checksum.\n' >&2
    exit 1
  fi
  mkdir "$scratch/unpacked"
  tar --no-same-owner --same-permissions -xzf "$archive" -C "$scratch/unpacked"
  mv -- "$scratch/unpacked" "$model_dir"
fi

if [[ ! -s "$model_dir/drivee-ru/am/final.mdl" || ! -s "$model_dir/drivee-ru/graph/HCLG.fst" ]]; then
  printf 'Model files are incomplete in %s. Move that directory aside and retry.\n' "$model_dir" >&2
  exit 1
fi

if [[ ! -s "$state/jwt-secret" ]]; then
  openssl rand -hex 32 > "$state/jwt-secret"
fi
export WAKE_JWT_SECRET
WAKE_JWT_SECRET=$(<"$state/jwt-secret")
export WAKE_LOCAL_DEMO=1 SITE_ADDRESS=http://localhost BIND_ADDRESS=127.0.0.1 HTTP_PORT=80
docker compose -f compose.yaml -f compose.wake-demo.yaml up -d --build --wait --wait-timeout 120
printf 'Drive Assistant: http://localhost/\n'

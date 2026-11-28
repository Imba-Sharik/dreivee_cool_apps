#!/usr/bin/env bash
set -euo pipefail
umask 077

destination=${1:?Voice environment file required}

if ! IFS= read -r groq_key || ! IFS= read -r fish_audio_key ||
  [[ $groq_key != *[![:space:]]* || $fish_audio_key != *[![:space:]]* ||
    $groq_key == *$'\r'* || $fish_audio_key == *$'\r'* ]]; then
  echo 'Expected two non-empty, single-line voice credentials.' >&2
  exit 1
fi

printf 'GROQ_API_KEY=%s\nFISH_AUDIO_API_KEY=%s\n' "$groq_key" "$fish_audio_key" > "$destination"

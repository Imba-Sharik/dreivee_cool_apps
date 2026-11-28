#!/usr/bin/env bash
set -euo pipefail
umask 077

destination=${1:?Voice environment file required}

settings=()
for name in GROQ_API_KEY FISH_AUDIO_API_KEY OPENAI_API_KEY OPENAI_MODEL; do
  if ! IFS= read -r value || [[ $value != *[![:space:]]* || $value == *$'\r'* ]]; then
    printf 'Expected a non-empty, single-line value for %s.\n' "$name" >&2
    exit 1
  fi
  settings+=("$name=$value")
done

printf '%s\n' "${settings[@]}" > "$destination"

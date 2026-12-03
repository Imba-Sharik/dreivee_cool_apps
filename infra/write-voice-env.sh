#!/usr/bin/env bash
set -euo pipefail
umask 077

destination=${1:?Voice environment file required}

declare -A values=()
names=(GROQ_API_KEY FISH_AUDIO_API_KEY OPENAI_API_KEY OPENAI_MODEL DEEPSEEK_API_KEY DEEPSEEK_MODEL STT_PROVIDER YANDEX_SPEECHKIT_API_KEY VOICE_LLM_PROVIDER YANDEX_FOLDER_ID)
for name in "${names[@]}"; do
  if ! IFS= read -r value || [[ $value == *$'\r'* ]]; then
    printf 'Expected a single-line value for %s.\n' "$name" >&2
    exit 1
  fi
  values[$name]=$value
done

case ${values[STT_PROVIDER]} in
  groq) stt_key=GROQ_API_KEY ;;
  speechkit) stt_key=YANDEX_SPEECHKIT_API_KEY ;;
  *) echo 'Choose groq or speechkit for production STT_PROVIDER.' >&2; exit 1 ;;
esac
for name in "$stt_key" FISH_AUDIO_API_KEY; do
  if [[ ${values[$name]} != *[![:space:]]* ]]; then
    printf 'Expected a non-empty value for %s.\n' "$name" >&2
    exit 1
  fi
done

case ${values[VOICE_LLM_PROVIDER]} in
  alice) required=(YANDEX_SPEECHKIT_API_KEY YANDEX_FOLDER_ID) ;;
  openai|"") required=(OPENAI_API_KEY OPENAI_MODEL) ;;
  *) echo "Unsupported production VOICE_LLM_PROVIDER." >&2; exit 1 ;;
esac
for name in "${required[@]}"; do
  [[ ${values[$name]} == *[![:space:]]* ]] || { echo "Configure $name." >&2; exit 1; }
done

settings=()
for name in "${names[@]}"; do
  settings+=("$name=${values[$name]}")
done
printf '%s\n' "${settings[@]}" > "$destination"

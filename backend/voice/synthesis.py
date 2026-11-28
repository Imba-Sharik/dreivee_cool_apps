import os

import requests


class SpeechSynthesisError(Exception):
    pass


class SpeechSynthesisUnavailable(SpeechSynthesisError):
    pass


def synthesize(text):
    key = os.environ.get("FISH_AUDIO_API_KEY", "").strip()
    if not key:
        raise SpeechSynthesisUnavailable("Fish Audio is not configured.")
    url = os.environ.get("FISH_AUDIO_API_URL", "https://api.fish.audio/v1/tts")
    model = os.environ.get("FISH_AUDIO_MODEL", "s2.1-pro-free")
    reference_id = os.environ.get("FISH_AUDIO_REFERENCE_ID", "31774829874b4205ba61ea38d6e7f965")
    try:
        response = requests.post(
            url,
            headers={"Authorization": f"Bearer {key}", "model": model},
            json={"text": text, "reference_id": reference_id, "format": "mp3"},
            timeout=(5, 20),
            allow_redirects=False,
        )
    except requests.RequestException as exc:
        raise SpeechSynthesisError("Could not reach Fish Audio.") from exc
    content_type = response.headers.get("Content-Type", "").split(";", 1)[0].lower()
    if response.status_code != 200 or not response.content:
        raise SpeechSynthesisError("Fish Audio did not return audio.")
    if not (content_type.startswith("audio/") or content_type == "application/octet-stream"):
        raise SpeechSynthesisError("Fish Audio returned an unexpected content type.")
    return response.content

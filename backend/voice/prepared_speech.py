"""Match only complete spoken replies, after the tool has produced its result."""
import json
import hashlib
import os
from pathlib import Path


CATALOG = json.loads(Path(__file__).with_name("clip_phrases.json").read_text(encoding="utf-8"))
CLIPS = {variants[0]: variants for variants in CATALOG["groups"]}
CLIPS.update({text: [text] for text in CATALOG["mode_replies"].values()})


def voice_matches():
    return (os.getenv("FISH_AUDIO_MODEL", "s2.1-pro-free") == CATALOG["model"] and
            os.getenv("FISH_AUDIO_REFERENCE_ID", "31774829874b4205ba61ea38d6e7f965") == CATALOG["reference_id"])


def clip_url(text):
    signature = f'{CATALOG["model"]}\n{CATALOG["reference_id"]}\n{text}'
    key = hashlib.sha256(signature.encode()).hexdigest()[:24]
    return f"/voice/{key}.mp3"


def select_clip(text, state):
    variants = CLIPS.get(text)
    if not variants or not voice_matches():
        return None, None
    positions = state.setdefault("clip_positions", {})
    index = positions.get(text, 0) % len(variants)
    positions[text] = (index + 1) % len(variants)
    spoken = variants[index]
    return spoken, clip_url(spoken)

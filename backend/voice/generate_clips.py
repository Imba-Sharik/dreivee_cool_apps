"""Build the public phrase library offline, using only the reviewed script in clip_phrases.json."""
import json
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from .prepared_speech import CATALOG, CLIPS, clip_url, voice_matches
from .synthesis import audio_cache_key, cache_audio, synthesis_config, synthesize


def generate(directory, seed_cache=False):
    if not voice_matches():
        raise ValueError("Set the catalog model and reference_id to the voice used for this build.")
    directory.mkdir(parents=True, exist_ok=True)

    def record(text):
        path = directory / Path(clip_url(text)).name
        if path.exists():
            return
        for attempt in range(3):
            try:
                stream = synthesize(text)
                try:
                    data = stream.first + b"".join(stream.chunks)
                finally:
                    stream.close()
                if len(data) < 512 or not (data.startswith(b"ID3") or data[0] == 0xff):
                    raise ValueError("Invalid MP3")
                temporary = path.with_suffix(".tmp")
                temporary.write_bytes(data)
                temporary.replace(path)
                return
            except Exception:
                if attempt == 2:
                    raise
                time.sleep(2 ** (attempt + 1))

    texts = dict.fromkeys(text for variants in CLIPS.values() for text in variants)
    with ThreadPoolExecutor(max_workers=2) as pool:
        list(pool.map(record, texts))
    mode_replies = {key: {"text": text, "url": clip_url(text)} for key, text in CATALOG["mode_replies"].items()}
    (directory / "mode-replies.json").write_text(
        json.dumps(mode_replies, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )
    preload = [clip_url(text) for text in [*CATALOG["preload"], *CATALOG["mode_replies"].values()]]
    (directory / "preload.json").write_text(json.dumps(preload, indent=2) + "\n", encoding="utf-8")
    print(f"{len(CLIPS)} replies, {len(texts)} clips", flush=True)
    if seed_cache:
        config = synthesis_config()
        cached = sum(cache_audio(audio_cache_key(text, config), (directory / Path(clip_url(text)).name).read_bytes())
                     for text in texts)
        if cached != len(texts):
            raise RuntimeError(f"Redis cached {cached} of {len(texts)} clips.")
        print(f"Redis cached {cached} clips", flush=True)


if __name__ == "__main__":
    generate(Path(sys.argv[1]), seed_cache="--seed-cache" in sys.argv[2:])

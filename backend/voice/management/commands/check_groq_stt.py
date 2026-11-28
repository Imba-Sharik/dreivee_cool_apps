import json
import os
from pathlib import Path
from time import perf_counter

import requests
from django.core.management.base import BaseCommand, CommandError


STT_URL = "https://api.groq.com/openai/v1/audio/transcriptions"
MODEL = "whisper-large-v3-turbo"


class Command(BaseCommand):
    help = "Send a Russian audio recording to Groq and save its transcript and request latency."

    def add_arguments(self, parser):
        parser.add_argument("audio", type=Path)
        parser.add_argument("--output", type=Path, default=Path("groq-stt-result.json"))

    def handle(self, *args, **options):
        api_key = os.getenv("GROQ_API_KEY", "").strip()
        if not api_key:
            raise CommandError("Set GROQ_API_KEY in the Django process environment.")

        audio_path = options["audio"]
        output_path = options["output"]
        if audio_path.resolve() == output_path.resolve():
            raise CommandError("Choose an output path different from the audio file.")

        try:
            with audio_path.open("rb") as audio:
                started = perf_counter()
                response = requests.post(
                    STT_URL,
                    headers={"Authorization": f"Bearer {api_key}"},
                    files={"file": (audio_path.name, audio)},
                    data={"model": MODEL, "language": "ru", "response_format": "json"},
                    timeout=(5, 30),
                    allow_redirects=False,
                )
                latency_ms = round((perf_counter() - started) * 1000, 1)
            if response.status_code != 200:
                raise CommandError(f"Groq transcription failed (HTTP {response.status_code}).")
            transcript = response.json()["text"].strip()
            if not transcript:
                raise CommandError("Groq returned an empty transcript.")
            result = {"model": MODEL, "transcript": transcript, "stt_latency_ms": latency_ms}
            output_path.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        except (OSError, ValueError, KeyError, AttributeError) as exc:
            raise CommandError(f"STT check failed ({type(exc).__name__}).") from None

        self.stdout.write(f"Saved {output_path} (STT latency: {latency_ms} ms)")

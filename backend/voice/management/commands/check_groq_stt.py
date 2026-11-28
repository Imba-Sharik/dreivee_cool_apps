import json
from pathlib import Path

from django.core.management.base import BaseCommand, CommandError


from voice.transcription import TranscriptionError, transcribe


class Command(BaseCommand):
    help = "Send a Russian audio recording to Groq and save its transcript and request latency."

    def add_arguments(self, parser):
        parser.add_argument("audio", type=Path)
        parser.add_argument("--output", type=Path, default=Path("groq-stt-result.json"))

    def handle(self, *args, **options):
        audio_path = options["audio"]
        output_path = options["output"]
        if audio_path.resolve() == output_path.resolve():
            raise CommandError("Choose an output path different from the audio file.")

        try:
            with audio_path.open("rb") as audio:
                result = transcribe(audio, audio_path.name)
            output_path.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        except (OSError, TranscriptionError) as exc:
            raise CommandError(str(exc)) from None

        self.stdout.write(f"Saved {output_path} (STT latency: {result['stt_latency_ms']} ms)")

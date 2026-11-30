from django.apps import AppConfig


class VoiceConfig(AppConfig):
    name = "voice"

    def ready(self):
        # Import registers the feed thread's shutdown hook.
        from . import history  # noqa: F401

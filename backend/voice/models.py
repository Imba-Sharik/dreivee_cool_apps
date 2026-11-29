from django.db import models


class DemoRide(models.Model):
    id = models.UUIDField(primary_key=True)
    revision = models.PositiveIntegerField(default=0)
    state = models.JSONField(default=dict)
    last_request = models.UUIDField(null=True)
    last_reply = models.TextField(blank=True)

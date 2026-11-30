"""Persistent RAG storage. Existing Event and DemoRide remain authoritative."""
from django.db import models


class RagSource(models.Model):
    id = models.BigAutoField(primary_key=True)
    name = models.CharField(max_length=80, unique=True)
    base_url = models.URLField(max_length=500)
    enabled = models.BooleanField(default=True)
    etag = models.CharField(max_length=255, blank=True)
    last_modified = models.DateTimeField(null=True, blank=True)
    last_success_at = models.DateTimeField(null=True, blank=True)
    freshness_seconds = models.PositiveIntegerField(default=21600)
    revision = models.PositiveBigIntegerField(default=0)


class RagSourceVersion(models.Model):
    id = models.BigAutoField(primary_key=True)
    source = models.ForeignKey(RagSource, on_delete=models.CASCADE, related_name="versions")
    revision = models.PositiveBigIntegerField()
    content_hash = models.CharField(max_length=64)
    fetched_at = models.DateTimeField()

    class Meta:
        constraints = [models.UniqueConstraint(fields=["source", "revision"], name="rag_source_revision_unique")]


class RagSourceRun(models.Model):
    id = models.BigAutoField(primary_key=True)
    class Status(models.TextChoices):
        OK = "ok", "OK"
        NOT_MODIFIED = "not_modified", "Not modified"
        FAILED = "failed", "Failed"
        LOCKED = "locked", "Locked"

    source = models.ForeignKey(RagSource, on_delete=models.CASCADE, related_name="runs")
    started_at = models.DateTimeField(auto_now_add=True)
    finished_at = models.DateTimeField(null=True, blank=True)
    status = models.CharField(max_length=16, choices=Status.choices)
    fetched = models.PositiveIntegerField(default=0)
    created = models.PositiveIntegerField(default=0)
    changed = models.PositiveIntegerField(default=0)
    skipped = models.PositiveIntegerField(default=0)
    detail = models.CharField(max_length=500, blank=True)


class RagDocument(models.Model):
    id = models.BigAutoField(primary_key=True)
    class Status(models.TextChoices):
        ACTIVE = "active", "Active"
        CANCELLED = "cancelled", "Cancelled"
        ARCHIVED = "archived", "Archived"

    source = models.ForeignKey(RagSource, on_delete=models.PROTECT, related_name="documents")
    event = models.OneToOneField("voice.Event", on_delete=models.CASCADE, null=True, blank=True, related_name="rag_document")
    source_document_id = models.CharField(max_length=160)
    source_url = models.URLField(max_length=500)
    title = models.CharField(max_length=255)
    body = models.TextField(blank=True)
    venue = models.CharField(max_length=255, blank=True)
    district = models.CharField(max_length=100, blank=True)
    category = models.CharField(max_length=80, blank=True)
    starts_at = models.DateTimeField(null=True, blank=True)
    ends_at = models.DateTimeField(null=True, blank=True)
    status = models.CharField(max_length=12, choices=Status.choices, default=Status.ACTIVE)
    content_hash = models.CharField(max_length=64)
    version = models.PositiveBigIntegerField(default=1)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["source", "source_document_id"], name="rag_document_source_unique")]
        indexes = [models.Index(fields=["status", "starts_at", "ends_at"], name="rag_doc_status_time_idx"),
                   models.Index(fields=["district", "status"], name="rag_doc_district_idx")]


class RagEmbedding(models.Model):
    id = models.BigAutoField(primary_key=True)
    class Format(models.TextChoices):
        FLOAT16_LE = "f16le", "Float16 little endian"

    document = models.ForeignKey(RagDocument, on_delete=models.CASCADE, related_name="embeddings")
    model = models.CharField(max_length=80)
    dimensions = models.PositiveSmallIntegerField()
    serialization_format = models.CharField(max_length=12, choices=Format.choices, default=Format.FLOAT16_LE)
    content_hash = models.CharField(max_length=64)
    vector = models.BinaryField()
    version = models.PositiveBigIntegerField(default=1)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["document", "model", "dimensions", "content_hash"], name="rag_embedding_unique_hash")]
        indexes = [models.Index(fields=["document", "model", "dimensions"], name="rag_embedding_lookup_idx")]


class DriverShiftContext(models.Model):
    id = models.BigAutoField(primary_key=True)
    """RAG context only; DemoRide.state owns existing ride transitions."""
    driver_id = models.CharField(max_length=128)
    session_id = models.UUIDField()
    revision = models.PositiveBigIntegerField(default=0)
    active_topic = models.CharField(max_length=80, blank=True)
    selected_district = models.CharField(max_length=100, blank=True)
    selected_event = models.ForeignKey("voice.Event", on_delete=models.SET_NULL, null=True, blank=True)
    selected_order_id = models.CharField(max_length=160, blank=True)
    constraints = models.JSONField(default=dict)
    shift_goal = models.CharField(max_length=255, blank=True)
    preferences = models.JSONField(default=dict)
    messages = models.JSONField(default=list)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["driver_id", "session_id"], name="rag_driver_session_unique")]
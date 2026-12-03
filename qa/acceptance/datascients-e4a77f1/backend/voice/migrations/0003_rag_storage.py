from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):
    dependencies = [("voice", "0002_event")]

    operations = [
        migrations.CreateModel(
            name="RagSource",
            fields=[
                ("id", models.BigAutoField(primary_key=True, serialize=False)),
                ("name", models.CharField(max_length=80, unique=True)), ("base_url", models.URLField(max_length=500)),
                ("enabled", models.BooleanField(default=True)), ("etag", models.CharField(blank=True, max_length=255)),
                ("last_modified", models.DateTimeField(blank=True, null=True)), ("last_success_at", models.DateTimeField(blank=True, null=True)),
                ("freshness_seconds", models.PositiveIntegerField(default=21600)), ("revision", models.PositiveBigIntegerField(default=0)),
            ],
        ),
        migrations.CreateModel(
            name="DriverShiftContext",
            fields=[
                ("id", models.BigAutoField(primary_key=True, serialize=False)),
                ("driver_id", models.CharField(max_length=128)), ("session_id", models.UUIDField()), ("revision", models.PositiveBigIntegerField(default=0)),
                ("active_topic", models.CharField(blank=True, max_length=80)), ("selected_district", models.CharField(blank=True, max_length=100)),
                ("selected_order_id", models.CharField(blank=True, max_length=160)), ("constraints", models.JSONField(default=dict)),
                ("shift_goal", models.CharField(blank=True, max_length=255)), ("preferences", models.JSONField(default=dict)), ("messages", models.JSONField(default=list)),
                ("updated_at", models.DateTimeField(auto_now=True)),
                ("selected_event", models.ForeignKey(blank=True, null=True, on_delete=django.db.models.deletion.SET_NULL, to="voice.event")),
            ],
            options={"constraints": [models.UniqueConstraint(fields=("driver_id", "session_id"), name="rag_driver_session_unique")]},
        ),
        migrations.CreateModel(
            name="RagSourceRun",
            fields=[
                ("id", models.BigAutoField(primary_key=True, serialize=False)),
                ("started_at", models.DateTimeField(auto_now_add=True)), ("finished_at", models.DateTimeField(blank=True, null=True)),
                ("status", models.CharField(choices=[("ok", "OK"), ("not_modified", "Not modified"), ("failed", "Failed"), ("locked", "Locked")], max_length=16)),
                ("fetched", models.PositiveIntegerField(default=0)), ("created", models.PositiveIntegerField(default=0)),
                ("changed", models.PositiveIntegerField(default=0)), ("skipped", models.PositiveIntegerField(default=0)), ("detail", models.CharField(blank=True, max_length=500)),
                ("source", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="runs", to="voice.ragsource")),
            ],
        ),
        migrations.CreateModel(
            name="RagSourceVersion",
            fields=[
                ("id", models.BigAutoField(primary_key=True, serialize=False)), ("revision", models.PositiveBigIntegerField()),
                ("content_hash", models.CharField(max_length=64)), ("fetched_at", models.DateTimeField()),
                ("source", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="versions", to="voice.ragsource")),
            ],
            options={"constraints": [models.UniqueConstraint(fields=("source", "revision"), name="rag_source_revision_unique")]},
        ),
        migrations.CreateModel(
            name="RagDocument",
            fields=[
                ("id", models.BigAutoField(primary_key=True, serialize=False)),
                ("source_document_id", models.CharField(max_length=160)), ("source_url", models.URLField(max_length=500)),
                ("title", models.CharField(max_length=255)), ("body", models.TextField(blank=True)), ("venue", models.CharField(blank=True, max_length=255)),
                ("district", models.CharField(blank=True, max_length=100)), ("category", models.CharField(blank=True, max_length=80)),
                ("starts_at", models.DateTimeField(blank=True, null=True)), ("ends_at", models.DateTimeField(blank=True, null=True)),
                ("status", models.CharField(choices=[("active", "Active"), ("cancelled", "Cancelled"), ("archived", "Archived")], default="active", max_length=12)),
                ("content_hash", models.CharField(max_length=64)), ("version", models.PositiveBigIntegerField(default=1)), ("updated_at", models.DateTimeField(auto_now=True)),
                ("event", models.OneToOneField(blank=True, null=True, on_delete=django.db.models.deletion.CASCADE, related_name="rag_document", to="voice.event")),
                ("source", models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, related_name="documents", to="voice.ragsource")),
            ],
            options={"indexes": [models.Index(fields=("status", "starts_at", "ends_at"), name="rag_doc_status_time_idx"), models.Index(fields=("district", "status"), name="rag_doc_district_idx")], "constraints": [models.UniqueConstraint(fields=("source", "source_document_id"), name="rag_document_source_unique")]},
        ),
        migrations.CreateModel(
            name="RagEmbedding",
            fields=[
                ("id", models.BigAutoField(primary_key=True, serialize=False)), ("model", models.CharField(max_length=80)),
                ("dimensions", models.PositiveSmallIntegerField()), ("serialization_format", models.CharField(choices=[("f16le", "Float16 little endian")], default="f16le", max_length=12)),
                ("content_hash", models.CharField(max_length=64)), ("vector", models.BinaryField()), ("version", models.PositiveBigIntegerField(default=1)), ("created_at", models.DateTimeField(auto_now_add=True)),
                ("document", models.ForeignKey(on_delete=django.db.models.deletion.CASCADE, related_name="embeddings", to="voice.ragdocument")),
            ],
            options={"indexes": [models.Index(fields=("document", "model", "dimensions"), name="rag_embedding_lookup_idx")], "constraints": [models.UniqueConstraint(fields=("document", "model", "dimensions", "content_hash"), name="rag_embedding_unique_hash")]},
        ),
    ]
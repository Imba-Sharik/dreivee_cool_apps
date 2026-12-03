from django.db import migrations, models


class Migration(migrations.Migration):
    initial = True
    dependencies = []
    operations = [
        migrations.CreateModel(
            name="DemoRide",
            fields=[
                ("id", models.UUIDField(primary_key=True, serialize=False)),
                ("revision", models.PositiveIntegerField(default=0)),
                ("state", models.JSONField(default=dict)),
                ("last_request", models.UUIDField(null=True)),
                ("last_reply", models.TextField(blank=True)),
            ],
        ),
    ]

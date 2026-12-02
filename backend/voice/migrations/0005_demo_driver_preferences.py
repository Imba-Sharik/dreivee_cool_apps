from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("voice", "0004_final_replay")]

    operations = [
        migrations.CreateModel(
            name="DemoDriverPreferences",
            fields=[
                ("id", models.UUIDField(primary_key=True, serialize=False)),
                ("conditions", models.JSONField(default=dict)),
            ],
        ),
    ]

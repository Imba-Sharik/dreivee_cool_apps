from django.db import migrations, models
import django.db.models.deletion


class Migration(migrations.Migration):
    dependencies = [("voice", "0003_rag_storage")]

    operations = [
        migrations.CreateModel(
            name="FinalReplay",
            fields=[
                ("ride", models.OneToOneField(
                    on_delete=django.db.models.deletion.CASCADE, primary_key=True,
                    serialize=False, to="voice.demoride",
                )),
                ("timeline", models.JSONField()),
            ],
        ),
    ]

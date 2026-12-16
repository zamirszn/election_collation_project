from django.db import migrations


class Migration(migrations.Migration):
    """Give the UUID primary keys a database default.

    The offline incident queue and the review/edit paths rely on the database
    generating the id when the insert does not name one.
    """

    dependencies = [("incidents", "0001_initial")]

    operations = [
        migrations.RunSQL(
            "alter table incidents alter column id set default gen_random_uuid()",
            reverse_sql="alter table incidents alter column id drop default",
        ),
        migrations.RunSQL(
            "alter table incident_images alter column id set default gen_random_uuid()",
            reverse_sql="alter table incident_images alter column id drop default",
        ),
    ]

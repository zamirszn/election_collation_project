from django.db import migrations


class Migration(migrations.Migration):
    """Give the UUID primary keys a database default.

    Django supplies uuid4 from the application, but the SQL functions
    (submit_result, import_ward_results, admin_submit_result) insert rows
    without naming `id`. The original schema had gen_random_uuid() on these
    columns; without it, every SQL insert fails on the not-null constraint.
    """

    dependencies = [("results", "0001_initial")]

    operations = [
        migrations.RunSQL(
            "alter table results alter column id set default gen_random_uuid()",
            reverse_sql="alter table results alter column id drop default",
        ),
        migrations.RunSQL(
            "alter table result_images alter column id set default gen_random_uuid()",
            reverse_sql="alter table result_images alter column id drop default",
        ),
    ]

import uuid

from django.db import models
from django.db.models.functions import Now
from django.utils import timezone


class Incident(models.Model):
    class Category(models.TextChoices):
        VIOLENCE = "violence", "Violence, thuggery, armed attack"
        INTIMIDATION = "intimidation", "Voter intimidation or harassment"
        BALLOT_SNATCHING = "ballot_snatching", "Ballot snatching or destruction"
        VOTE_BUYING = "vote_buying", "Vote buying"
        BVAS_FAILURE = "bvas_failure", "Accreditation machine failure"
        LATE_MATERIALS = "late_materials", "Late officials or materials"
        MATERIAL_SHORTAGE = "material_shortage", "Missing or insufficient materials"
        RESULT_MANIPULATION = "result_manipulation", "Figures falsified or altered"
        OBSERVER_OBSTRUCTION = "observer_obstruction", "Agents or observers obstructed"
        ACCREDITATION_IRREGULARITY = "accreditation_irregularity", "Accreditation irregularity"
        SECURITY_INTERFERENCE = "security_interference", "Security agents acting outside duty"
        OTHER = "other", "Other"

    class Severity(models.TextChoices):
        MINOR = "minor", "Minor"
        SERIOUS = "serious", "Serious"
        CRITICAL = "critical", "Critical"

    class Status(models.TextChoices):
        REPORTED = "reported", "Reported"
        CONFIRMED = "confirmed", "Confirmed"
        DISMISSED = "dismissed", "Dismissed"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    election = models.ForeignKey(
        "elections.Election", on_delete=models.PROTECT, db_column="election_id", related_name="incidents"
    )
    polling_unit = models.ForeignKey(
        "geography.PollingUnit", on_delete=models.PROTECT, db_column="polling_unit_id", related_name="incidents"
    )
    reported_by = models.ForeignKey(
        "accounts.User", on_delete=models.SET_NULL, null=True, blank=True, db_column="reported_by",
        related_name="incidents_reported",
    )
    # The sending device's own id for this report. The unique index is what
    # makes an offline retry land on the same row instead of beside it.
    client_ref = models.UUIDField(null=True, blank=True, unique=True)

    title = models.TextField(default="Incident report", db_default="Incident report")
    category = models.TextField(choices=Category.choices, null=True, blank=True)
    severity = models.TextField(
        choices=Severity.choices, null=True, blank=True, default=Severity.SERIOUS, db_default=Severity.SERIOUS
    )
    description = models.TextField(null=True, blank=True)
    occurred_at = models.DateTimeField(null=True, blank=True)

    status = models.TextField(choices=Status.choices, default=Status.REPORTED, db_default=Status.REPORTED)
    review_note = models.TextField(null=True, blank=True)
    reviewed_by = models.ForeignKey(
        "accounts.User", on_delete=models.SET_NULL, null=True, blank=True, db_column="reviewed_by",
        related_name="incidents_reviewed",
    )
    reviewed_at = models.DateTimeField(null=True, blank=True)

    created_at = models.DateTimeField(default=timezone.now, db_default=Now())
    updated_at = models.DateTimeField(default=timezone.now, db_default=Now())

    class Meta:
        db_table = "incidents"
        ordering = ("-created_at",)
        constraints = [
            models.CheckConstraint(
                condition=models.Q(status__in=("reported", "confirmed", "dismissed")),
                name="incidents_status_check",
            ),
            models.CheckConstraint(
                condition=models.Q(severity__isnull=True)
                | models.Q(severity__in=("minor", "serious", "critical")),
                name="incidents_severity_check",
            ),
            models.CheckConstraint(
                condition=models.Q(category__isnull=True)
                | models.Q(
                    category__in=(
                        "violence",
                        "intimidation",
                        "ballot_snatching",
                        "vote_buying",
                        "bvas_failure",
                        "late_materials",
                        "material_shortage",
                        "result_manipulation",
                        "observer_obstruction",
                        "accreditation_irregularity",
                        "security_interference",
                        "other",
                    )
                ),
                name="incidents_category_check",
            ),
        ]
        indexes = [
            models.Index(fields=("election", "polling_unit"), name="incidents_pu_idx"),
            models.Index(fields=("status", "-created_at"), name="incidents_review_idx"),
        ]

    def __str__(self):
        return self.title


class IncidentImage(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    incident = models.ForeignKey(
        Incident, on_delete=models.CASCADE, db_column="incident_id", related_name="images"
    )
    storage_path = models.TextField()
    sha256 = models.TextField(null=True, blank=True)
    uploaded_at = models.DateTimeField(default=timezone.now, db_default=Now())

    class Meta:
        db_table = "incident_images"
        constraints = [
            models.UniqueConstraint(fields=("incident", "storage_path"), name="incident_images_path_key"),
        ]

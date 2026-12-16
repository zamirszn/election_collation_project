from django.db import models


class Election(models.Model):
    class PublicUnitDetail(models.TextChoices):
        VERIFIED = "verified", "Verified results only"
        ALL = "all", "All reported results"

    id = models.AutoField(primary_key=True)
    name = models.TextField()
    election_type = models.TextField(null=True, blank=True)
    election_date = models.DateField(null=True, blank=True)
    is_locked = models.BooleanField(default=False, db_default=False)
    public_pu_detail = models.TextField(
        choices=PublicUnitDetail.choices,
        default=PublicUnitDetail.VERIFIED,
        db_default=PublicUnitDetail.VERIFIED,
    )

    class Meta:
        db_table = "elections"
        ordering = ("-election_date", "name")
        constraints = [
            models.CheckConstraint(
                condition=models.Q(public_pu_detail__in=("verified", "all")),
                name="elections_public_pu_detail_check",
            ),
        ]

    def __str__(self):
        return self.name


class Party(models.Model):
    id = models.AutoField(primary_key=True)
    acronym = models.TextField(unique=True)
    name = models.TextField()
    logo_url = models.TextField(null=True, blank=True)
    color = models.TextField(null=True, blank=True)

    class Meta:
        db_table = "parties"
        ordering = ("acronym",)

    def __str__(self):
        return f"{self.acronym} — {self.name}"


class ElectionArea(models.Model):
    """Scope rows for a by-election. No rows means every polling unit counts."""

    class Level(models.TextChoices):
        STATE = "state", "State"
        LGA = "lga", "LGA"
        WARD = "ward", "Ward"

    id = models.AutoField(primary_key=True)
    election = models.ForeignKey(Election, on_delete=models.CASCADE, db_column="election_id", related_name="areas")
    level = models.TextField(choices=Level.choices)
    # Deliberately not a foreign key: one column points at states, lgas or wards
    # depending on `level`. Deleting an area is refused in the console instead.
    area_id = models.IntegerField()

    class Meta:
        db_table = "election_areas"
        constraints = [
            models.UniqueConstraint(
                fields=("election", "level", "area_id"),
                name="election_areas_election_level_area_key",
            ),
            models.CheckConstraint(
                condition=models.Q(level__in=("state", "lga", "ward")),
                name="election_areas_level_check",
            ),
        ]

    def __str__(self):
        return f"{self.election} {self.level} {self.area_id}"

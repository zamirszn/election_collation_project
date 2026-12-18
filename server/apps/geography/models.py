from django.db import models


class State(models.Model):
    id = models.AutoField(primary_key=True)
    name = models.TextField(unique=True)

    class Meta:
        db_table = "states"
        ordering = ("name",)

    def __str__(self):
        return self.name


class LGA(models.Model):
    id = models.AutoField(primary_key=True)
    state = models.ForeignKey(State, on_delete=models.PROTECT, db_column="state_id", related_name="lgas")
    name = models.TextField()

    class Meta:
        db_table = "lgas"
        ordering = ("name",)
        constraints = [
            models.UniqueConstraint(fields=("state", "name"), name="lgas_state_name_key"),
        ]

    def __str__(self):
        return self.name


class Ward(models.Model):
    id = models.AutoField(primary_key=True)
    lga = models.ForeignKey(LGA, on_delete=models.PROTECT, db_column="lga_id", related_name="wards")
    name = models.TextField()

    class Meta:
        db_table = "wards"
        ordering = ("name",)
        constraints = [
            models.UniqueConstraint(fields=("lga", "name"), name="wards_lga_name_key"),
        ]

    def __str__(self):
        return self.name


class PollingUnit(models.Model):
    id = models.AutoField(primary_key=True)
    ward = models.ForeignKey(Ward, on_delete=models.PROTECT, db_column="ward_id", related_name="polling_units")
    pu_code = models.TextField(unique=True)
    name = models.TextField()
    # Null means "not published", which is different from zero. Abia and Benue
    # have no per-unit register at all; turnout must be omitted, not computed.
    registered_voters = models.IntegerField(null=True, blank=True)

    class Meta:
        db_table = "polling_units"
        ordering = ("pu_code",)
        constraints = [
            models.CheckConstraint(
                condition=models.Q(registered_voters__isnull=True)
                | models.Q(registered_voters__gte=0),
                name="polling_units_registered_voters_check",
            ),
        ]

    def __str__(self):
        return f"{self.pu_code} {self.name}"

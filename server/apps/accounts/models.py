import uuid

from django.contrib.auth.base_user import AbstractBaseUser, BaseUserManager
from django.contrib.auth.models import PermissionsMixin
from django.db import models
from django.utils import timezone

from .phone import normalize_phone


class UserManager(BaseUserManager):
    use_in_migrations = True

    def _create_user(self, email, password, **extra_fields):
        email = (email or "").strip()
        if not email and not extra_fields.get("phone"):
            raise ValueError("An email address or phone number is required")
        if email:
            email = self.normalize_email(email)
        user = self.model(email=email or None, **extra_fields)
        user.set_password(password)
        user.save(using=self._db)
        return user

    def create_user(self, email=None, password=None, **extra_fields):
        extra_fields.setdefault("is_staff", False)
        extra_fields.setdefault("is_superuser", False)
        return self._create_user(email, password, **extra_fields)

    def create_superuser(self, email, password=None, **extra_fields):
        extra_fields.setdefault("is_staff", True)
        extra_fields.setdefault("is_superuser", True)
        extra_fields.setdefault("role", User.Role.ADMIN)
        extra_fields.setdefault("full_name", "Administrator")
        if extra_fields.get("is_staff") is not True:
            raise ValueError("A superuser must have is_staff=True")
        if extra_fields.get("is_superuser") is not True:
            raise ValueError("A superuser must have is_superuser=True")
        return self._create_user(email, password, **extra_fields)


class User(AbstractBaseUser, PermissionsMixin):
    """One row per person. Roles and area assignments live here rather than in
    a separate profile table: with no Supabase auth there is nothing to keep
    apart, and the SQL functions read this table directly."""

    class Role(models.TextChoices):
        AGENT = "agent", "Polling unit agent"
        WARD_OFFICER = "ward_officer", "Ward officer"
        LGA_OFFICER = "lga_officer", "LGA officer"
        ADMIN = "admin", "Administrator"

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    email = models.EmailField(unique=True, null=True, blank=True)
    phone = models.CharField(max_length=20, unique=True, null=True, blank=True)
    full_name = models.CharField(max_length=200, blank=True)
    role = models.CharField(max_length=20, choices=Role.choices, blank=True)

    # Area assignment. Plain ids for now; foreign keys arrive with the
    # geography app, once those tables exist, without a data migration.
    polling_unit_id = models.IntegerField(null=True, blank=True)
    ward_id = models.IntegerField(null=True, blank=True)
    lga_id = models.IntegerField(null=True, blank=True)

    disabled = models.BooleanField(default=False)
    is_active = models.BooleanField(default=True)
    is_staff = models.BooleanField(default=False)
    date_joined = models.DateTimeField(default=timezone.now)

    objects = UserManager()

    USERNAME_FIELD = "email"
    REQUIRED_FIELDS = []

    class Meta:
        db_table = "app_users"
        verbose_name = "user"
        verbose_name_plural = "users"

    def __str__(self):
        return self.full_name or self.email or self.phone or str(self.id)

    def save(self, *args, **kwargs):
        if self.phone:
            self.phone = normalize_phone(self.phone)
        if self.email:
            self.email = self.email.strip().lower()
        super().save(*args, **kwargs)

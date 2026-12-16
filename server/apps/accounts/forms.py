from django.contrib.auth.forms import AuthenticationForm, PasswordChangeForm


class AppAuthenticationForm(AuthenticationForm):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        field = self.fields["username"]
        field.label = "Email or phone"
        field.widget.attrs.update(
            {
                "autofocus": True,
                "autocomplete": "username",
                "inputmode": "text",
                "class": "field-input",
            }
        )
        self.fields["password"].widget.attrs.update({"class": "field-input"})


class AppPasswordChangeForm(PasswordChangeForm):
    """Validation only; the write goes through ``change_own_password``.

    Django's form already checks the current password and runs every password
    validator against the new one. Its ``save`` is deliberately unused: the
    application cannot update ``app_users`` directly under RLS, so the view
    hands the new hash to the SECURITY DEFINER function instead.
    """

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        labels = {
            "old_password": "Current password",
            "new_password1": "New password",
            "new_password2": "Repeat the new password",
        }
        autocomplete = {
            "old_password": "current-password",
            "new_password1": "new-password",
            "new_password2": "new-password",
        }
        for name, field in self.fields.items():
            field.label = labels[name]
            field.widget.attrs.update(
                {
                    "class": "field-input",
                    "autocomplete": autocomplete[name],
                }
            )

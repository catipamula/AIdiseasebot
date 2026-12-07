import json
import os

from django import forms
from django.contrib import messages
from django.contrib.auth import get_user_model, login, logout
from django.contrib.auth.decorators import login_required
from django.contrib.auth.forms import AuthenticationForm, UserCreationForm
from django.http import JsonResponse
from django.middleware.csrf import get_token
from django.shortcuts import redirect, render
from django.views.decorators.cache import never_cache
from django.views.decorators.csrf import ensure_csrf_cookie
from django.views.decorators.http import require_POST

from .ai_service import generate_medical_reply_sync

User = get_user_model()


class CustomUserCreationForm(UserCreationForm):
    email = forms.EmailField(required=True)

    class Meta:
        model = User
        fields = ("username", "email", "password1", "password2")

    def clean_email(self):
        email = self.cleaned_data.get("email")
        if email and User.objects.filter(email__iexact=email).exists():
            raise forms.ValidationError("A user with that email already exists.")
        return email

    def save(self, commit=True):
        user = super().save(commit=False)
        user.email = self.cleaned_data["email"]
        if commit:
            user.save()
        return user


@never_cache
def landing_view(request):
    return render(request, "chatbot/landing.html")


@never_cache
@ensure_csrf_cookie
def register_view(request):
    if request.user.is_authenticated:
        return redirect("chat")

    if request.method == "POST":
        form = CustomUserCreationForm(request.POST)
        if form.is_valid():
            form.save()
            messages.success(request, "Account created successfully. Please log in.")
            return redirect("login")
    else:
        form = CustomUserCreationForm()

    return render(request, "chatbot/register.html", {"form": form})


@never_cache
@ensure_csrf_cookie
def login_view(request):
    if request.user.is_authenticated:
        return redirect("chat")

    if request.method == "POST":
        form = AuthenticationForm(request, data=request.POST)
        if form.is_valid():
            login(request, form.get_user())
            messages.success(request, "You are logged in.")
            return redirect("chat")
    else:
        form = AuthenticationForm()

    return render(request, "chatbot/login.html", {"form": form})


@never_cache
def logout_view(request):
    logout(request)
    messages.info(request, "You have been logged out.")
    return redirect("login")


@never_cache
@ensure_csrf_cookie
@login_required(login_url="login")
def chat_view(request):
    return render(
        request,
        "chatbot/chat.html",
        {
            "has_server_gemini": bool(os.getenv("GEMINI_API_KEY", "").strip()),
        },
    )


@require_POST
@login_required(login_url="login")
def chat_api_view(request):
    try:
        payload = json.loads(request.body.decode("utf-8"))
    except Exception:
        return JsonResponse({"error": "Invalid JSON body."}, status=400)

    user_input = (payload.get("message") or "").strip()
    attachments = payload.get("attachments") or []
    provider = (payload.get("provider") or "auto").strip()
    gemini_api_key = (payload.get("geminiApiKey") or "").strip()
    if not user_input and not attachments:
        return JsonResponse({"error": "Please enter a message or attach a file."}, status=400)

    reply = generate_medical_reply_sync(
        user_input,
        attachments,
        provider=provider,
        gemini_api_key=gemini_api_key,
    )
    return JsonResponse({"message": reply})


@never_cache
def csrf_failure(request, reason=""):
    get_token(request)
    return render(
        request,
        "chatbot/csrf_error.html",
        {"reason": reason},
        status=403,
    )

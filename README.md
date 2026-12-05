# AI Disease & Symptom Assistant

A Django + Channels web application that provides structured, educational symptom guidance through real-time WebSocket chat (with automatic HTTP fallback), voice dictation & orb speech mode, and image/document attachments.

> **Medical Disclaimer:** This assistant provides educational information only and is not a substitute for professional medical advice, diagnosis, or treatment. Always consult a qualified healthcare provider.

## Features

- **Authentication & CSRF Protection:** Registration, login, logout, password reset flow, `@never_cache` + `@ensure_csrf_cookie` session hygiene, `CSRF_TRUSTED_ORIGINS` support, and a recovery page ([csrf_error.html](chatbot/templates/chatbot/csrf_error.html)) if a security token expires.
- **Responsive White & Electric-Blue UI:** Built for phones, tablets, landscape screens, and desktops using `100dvh`, safe-area insets, a swipeable modal conversation drawer (`<dialog>` + CSS scroll-snap), and structured response cards (`Description`, `Tablets`, `Precautions`, `Recommended Foods`, `Foods to Avoid`, `Natural Home Remedies`).
- **Voice & Microphone Support:**
  - **Inline Mic Dictation:** Live speech-to-text directly into the message box via the Web Speech API.
  - **Full-Screen Voice Mode:** Animated blue 3D orb driven by real-time microphone audio levels (`AudioContext` + `AnalyserNode`), live transcript display, `MediaRecorder` playback pill, and optional **Auto-Speak** text-to-speech replies.
- **Multimedia Attachments (`+ Tools` / `Attach Files`):**
  - **Images:** Client-side canvas resizing and vision-model analysis (`Qwen/Qwen3-VL-8B-Instruct` by default), plus drag-and-drop and clipboard paste support.
  - **Documents:** Extracts text from `.txt`, `.csv`, `.md`, `.json`, `.log`, `.docx` (via stdlib `zipfile` + XML), and `.pdf` (`pypdf` when installed, or `zlib` stream fallback).
- **Resilient Transport:** Uses Daphne ASGI WebSockets (`/ws/chat/`) with automatic fallback to `POST /api/chat/` when WebSockets are unavailable.

## Tech Stack & AI Providers

- **Backend:** Python, Django 6, Django Channels, Daphne, `google-genai` (Interactions API), `huggingface_hub`
- **Frontend:** Vanilla HTML/CSS/JS, WebSockets, Fetch API, Web Speech API, Web Audio API
- **Database:** SQLite (`db.sqlite3` for local development)
- **Alternate Gemini Key Option:** Click **Gemini Key** in the chat toolbar (or **+ Tools → Gemini API Key**) to switch providers (`Auto`, `Gemini API`, `Hugging Face`) and enter a Google AI Studio Gemini API key directly in the browser, or configure `GEMINI_API_KEY` in `.env`. Uses `gemini-3.8-flash` (with `gemini-3.5-flash-lite` fallback) for both text and image analysis.

## Setup & Installation

1. **Clone and enter the project directory:**
   ```bash
   cd AIdiseasebot
   ```

2. **Create / activate the virtual environment and install dependencies:**
   ```powershell
   .\venv\Scripts\Activate.ps1
   pip install -r requirements.txt
   ```

3. **Configure environment variables in `.env`:**
   Choose **any** free-tier option below:

   **Option A — Hugging Face (small free-tier open models):**
   ```env
   HF_TOKEN=hf_your_valid_huggingface_token
   # Optional overrides (defaults shown below):
   # HF_TEXT_MODEL=meta-llama/Llama-3.2-3B-Instruct
   # HF_VISION_MODEL=Qwen/Qwen3-VL-8B-Instruct
   ```
   > **Note:** Hugging Face's Inference Router (`router.huggingface.co`) gives each account a limited monthly free credit allowance (`401` = invalid token, `402` = monthly free credits depleted). If `HF_TEXT_MODEL` is unsupported, `chatbot/ai_service.py` automatically falls back across `meta-llama/Llama-3.1-8B-Instruct`, `google/gemma-3-4b-it`, and `Qwen/Qwen3.5-9B`.

   **Option B — Other free-tier / local providers (used automatically when set):**
   ```env
   # Google Gemini free tier (official google-genai Interactions API)
   GEMINI_API_KEY=your_key
   # GEMINI_MODEL=gemini-3.8-flash

   # Groq free tier
   GROQ_API_KEY=your_key
   # GROQ_MODEL=llama-3.1-8b-instant

   # OpenRouter :free models
   OPENROUTER_API_KEY=your_key
   # OPENROUTER_MODEL=meta-llama/llama-3.2-3b-instruct:free

   # 100% free local model via Ollama
   OLLAMA_MODEL=llama3.2
   # OLLAMA_BASE_URL=http://localhost:11434
   ```

4. **Apply migrations:**
   ```powershell
   .\venv\Scripts\python.exe manage.py migrate
   ```

## Running the App

Because `daphne` is registered first in `INSTALLED_APPS` in `symptom_checker/settings.py`, Django's development server serves both HTTP and WebSockets:

```powershell
.\venv\Scripts\python.exe manage.py runserver
```

Or run Daphne directly:

```powershell
.\venv\Scripts\daphne.exe -b 127.0.0.1 -p 8000 symptom_checker.asgi:application
```

Then open `http://127.0.0.1:8000/` (or `http://localhost:8000/`).

## Running Tests

```powershell
.\venv\Scripts\python.exe manage.py check
.\venv\Scripts\python.exe manage.py test
```

## Deploy on Render

This repository includes a [render.yaml](render.yaml) Blueprint configured for Render's Python runtime with Daphne (HTTP + WebSockets), WhiteNoise static files, and a PostgreSQL database:

1. Push the project to GitHub/GitLab.
2. In the Render Dashboard, choose **New → Blueprint** and select your repository.
3. Provide at least one AI key when prompted (`GEMINI_API_KEY` and/or `HF_TOKEN`), or enter a Gemini key later inside the app via **Gemini Key**.
4. Render automatically runs `pip install -r requirements.txt && python manage.py collectstatic --noinput && python manage.py migrate` and starts `daphne -b 0.0.0.0 -p $PORT symptom_checker.asgi:application`.

## Project Structure

- `symptom_checker/` — Django settings (`settings.py`), ASGI/WebSocket routing (`asgi.py`), and root URLs (`urls.py`).
- `chatbot/ai_service.py` — Hugging Face InferenceClient integration, model fallback logic, error formatting, and PDF/DOCX/text extraction.
- `chatbot/consumers.py` — Async WebSocket consumer (`ChatConsumer`).
- `chatbot/views.py` — Auth views, `chat_view`, `POST /api/chat/` fallback endpoint, and `csrf_failure` handler.
- `chatbot/templates/chatbot/` — Auth, CSRF recovery, and main chat templates.
- `static/css/` & `static/js/` — Responsive white & blue stylesheets (`base.css`, `auth.css`, `chat.css`) and frontend chat/mic/attachment logic (`chat.js`).

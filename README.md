# Symptom AI — AI Disease & Symptom Assistant

A full-stack **Django + Django Channels** health guidance web application featuring a responsive public landing page for **patients and doctors**, secure user authentication, real-time WebSocket chat (with automatic HTTP fallback), voice dictation & full-screen orb speech mode, and multimodal image/document analysis.

> **Medical Disclaimer:** This application provides educational health information only and is not a substitute for professional medical advice, diagnosis, or treatment. Always consult a qualified doctor before taking any medicines or starting treatment.

---

## Key Features

- **Dedicated Public Landing Page (`/`):** Responsive showcase introducing Symptom AI for both **Users & Patients** and **Doctors & Clinicians**, with a live 7-section preview, capabilities grid, 3-step workflow, and a `ResizeObserver`-driven adaptive navbar (`Overview`, `For Patients`, `For Doctors`, `How It Works`, `Log In`, `Sign Up`).
- **Authentication & Security:** Separate `/login/` and `/register/` pages, logout, full Django password-reset workflow, `@never_cache` + `@ensure_csrf_cookie` session hygiene, `CSRF_TRUSTED_ORIGINS` support, and a custom CSRF recovery page ([csrf_error.html](chatbot/templates/chatbot/csrf_error.html)).
- **Structured 7-Section Plain-Text Medical Output:**
  1. `Description` — clear, plain-language explanation of the condition or visual/document findings.
  2. `Tablets` — exact over-the-counter tablet names (generic + strength/common brand) and what each relieves.
  3. `Precautions` — safety measures and red-flag warning signs.
  4. `Recommended Foods` — foods and fluids that support recovery.
  5. `Foods to Avoid` — foods and drinks to avoid.
  6. `Natural Home Remedies` — supportive home care options.
  7. `Important Note` — doctor consultation reminder placed cleanly at the end.
- **Voice & Microphone Support:**
  - **Inline Mic Dictation:** Live speech-to-text into the composer via the Web Speech API.
  - **Full-Screen Voice Mode:** Animated 3D blue orb reacting to live microphone audio levels (`AudioContext` + `AnalyserNode`), live transcript display, `MediaRecorder` voice playback pill, and **Auto-Speak** text-to-speech replies.
- **Multimodal Image & Document Uploads (`+ Tools` / `Attach Files`):**
  - **Images:** Client-side HTML5 `<canvas>` resizing (up to `1280px`), drag-and-drop, clipboard paste, and vision-model analysis of skin/symptom photos or medicine strips.
  - **Documents:** Extracts text from `.pdf` (`pypdf` when available, with `zlib` stream fallback), `.docx` (stdlib `zipfile` + XML), `.txt`, `.csv`, `.md`, `.json`, and `.log`.
- **Responsive Across All Devices:** Built with `100dvh`/`dvw`, `clamp()` fluid typography, `@container` queries, safe-area insets, and a swipeable `<dialog>` conversation drawer.

---

## Screenshots (`outputshots/`)

### 1. Landing Page (`/`)

|            Hero & Live Format Preview             |                For Patients & For Doctors                 |
| :-----------------------------------------------: | :-------------------------------------------------------: |
| ![Landing Page Hero](outputshots/landingpage.png) | ![For Patients and Doctors](outputshots/landingpage2.png) |

|                 Platform Capabilities                  |         3-Step Workflow & Call to Action          |
| :----------------------------------------------------: | :-----------------------------------------------: |
| ![Platform Capabilities](outputshots/landingpage3.png) | ![Workflow and CTA](outputshots/landingpage4.png) |

### 2. Authentication Pages (`/login/` & `/register/`)

|        Login Page (`/login/`)        |       Sign Up Page (`/register/`)       |
| :----------------------------------: | :-------------------------------------: |
| ![Login Page](outputshots/login.png) | ![Sign Up Page](outputshots/signup.png) |

### 3. Chat Workspace & Conversation Drawer (`/chat/`)

|     Welcome Screen & Voice/Attachment Tools      |         Slide-Over Conversation Sidebar          |
| :----------------------------------------------: | :----------------------------------------------: |
| ![Chat Welcome Screen](outputshots/chatpage.png) | ![Conversation Sidebar](outputshots/sidebar.png) |

### 4. Structured Symptom & Multimodal Predictions

|     Symptom Guidance (Description & Specific Tablets)      |              Precautions, Diet & Home Remedies               |
| :--------------------------------------------------------: | :----------------------------------------------------------: |
| ![Chat Prediction Part 1](outputshots/chat_prediction.png) | ![Chat Prediction Part 2](outputshots/chat_prediction_2.png) |

|                 Image Upload Vision Analysis                 |                Follow-Up Guidance & Important Note                |
| :----------------------------------------------------------: | :---------------------------------------------------------------: |
| ![Image Upload Prediction](outputshots/chat_prediction3.png) | ![Follow-Up and Important Note](outputshots/chat_prediction4.png) |

---

## Technical Stack & Tools

| Layer                          | Technologies & Tools Used                                                                                                                                                                                                           |
| :----------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Backend Framework**          | Python 3.12, Django, Django Channels (`InMemoryChannelLayer`), `channels_redis`                                                                                                                                                     |
| **ASGI / Web Server**          | Daphne (serves HTTP + WebSockets `/ws/chat/`), WhiteNoise (`CompressedStaticFilesStorage`)                                                                                                                                          |
| **Frontend**                   | HTML5, CSS3 (Custom Properties, CSS Grid, `@container` queries, `clamp()`, `100dvh`/`dvw`, native `<dialog>`, Popover API), Vanilla JavaScript                                                                                      |
| **Browser APIs**               | WebSocket API, Fetch API (`POST /api/chat/` fallback), Web Speech API (`SpeechRecognition`, `speechSynthesis`), Web Audio API (`AudioContext`, `AnalyserNode`), `MediaRecorder`, HTML5 `<canvas>`, `ResizeObserver`, `localStorage` |
| **Document Parsing**           | `pypdf` (optional) + Python `zlib` fallback for PDF, Python `zipfile` + `xml.etree.ElementTree` for `.docx`                                                                                                                         |
| **Database**                   | SQLite (`db.sqlite3`) for local development; PostgreSQL via `dj-database-url` + `psycopg[binary]` in production                                                                                                                     |
| **Configuration & Deployment** | `python-dotenv` (`.env`), Render Blueprint ([render.yaml](render.yaml))                                                                                                                                                             |

---

## LLMs & AI Provider Architecture

All AI routing and sanitization live in [chatbot/ai_service.py](chatbot/ai_service.py). Keys are configured server-side in `.env`.

### 1. Google Gemini (`google-genai` SDK — Interactions API)

- **API:** Official `google-genai` client using `client.interactions.create(...)` for both text and multimodal image inputs.
- **Primary Model:** `gemini-3.8-flash` (configurable via `GEMINI_MODEL`).
- **Fast-Fail & Automatic Fallback:** Disables long `Retry-After` backoff (`retry_config.strategy = "none"`) with a `15s` per-attempt timeout and automatically falls back on `404` / `503` / `429` / timeout errors to:
  1. `gemini-3.5-flash-lite`
  2. `gemini-3.1-flash-lite`

### 2. Optional Free-Tier & Local Providers (`auto` mode priority)

When running in `auto` mode, [chatbot/ai_service.py](chatbot/ai_service.py) checks configured environment variables in this order before falling back to Hugging Face:

1. **Ollama (100% Free Local):** `OLLAMA_MODEL` (e.g., `llama3.2` via `OLLAMA_BASE_URL`, default `http://localhost:11434`)
2. **Groq Free Tier:** `GROQ_API_KEY` (default model: `llama-3.1-8b-instant`)
3. **Google Gemini Free Tier:** `GEMINI_API_KEY` (default model: `gemini-3.8-flash` → `gemini-3.5-flash-lite` → `gemini-3.1-flash-lite`)
4. **OpenRouter Free Models:** `OPENROUTER_API_KEY` (default model: `meta-llama/llama-3.2-3b-instruct:free`)

### 3. Hugging Face Inference Router (`huggingface_hub.InferenceClient`)

- **Primary Text Model:** `meta-llama/Llama-3.2-3B-Instruct`
- **Text Fallback Models:** `meta-llama/Llama-3.1-8B-Instruct` → `google/gemma-3-4b-it` → `Qwen/Qwen3.5-9B`
- **Vision Model (Image Analysis):** `Qwen/Qwen3-VL-8B-Instruct` (falls back to text models if vision is unsupported)

### 4. Output Formatting & Sanitization

- `_clean_structured_reply` strips conversational greetings/sign-offs and markdown asterisks (`*`, `**`, `#`), normalizes bullets to `- `, and moves any medicine-consultation disclaimer out of `Tablets` into `Important Note` at the end.

---

## Setup & Local Installation

1. **Enter the project directory:**

   ```powershell
   cd AIdiseasebot
   ```

2. **Create / activate a virtual environment and install dependencies:**

   ```powershell
   python -m venv .venv
   .\.venv\Scripts\Activate.ps1
   pip install -r requirements.txt
   ```

3. **Create `.env` from `.env.example` and add at least one AI provider key:**

   ```env
   # Recommended: Google Gemini (Google AI Studio)
   GEMINI_API_KEY=your_gemini_api_key_here
   GEMINI_MODEL=gemini-3.5-flash-lite

   # Optional / Alternative Providers:
   # HF_TOKEN=hf_your_huggingface_token_here
   # HF_TEXT_MODEL=meta-llama/Llama-3.2-3B-Instruct
   # HF_VISION_MODEL=Qwen/Qwen3-VL-8B-Instruct
   # GROQ_API_KEY=your_groq_key
   # OPENROUTER_API_KEY=your_openrouter_key
   # OLLAMA_MODEL=llama3.2
   ```

4. **Apply database migrations and collect static files:**
   ```powershell
   python manage.py migrate
   python manage.py collectstatic --noinput
   ```

---

## Running the Application

Because `daphne` is listed first in `INSTALLED_APPS` in [symptom_checker/settings.py](symptom_checker/settings.py), `runserver` serves both HTTP and ASGI WebSockets:

```powershell
python manage.py runserver
```

Or run Daphne directly:

```powershell
daphne -b 127.0.0.1 -p 8000 symptom_checker.asgi:application
```

Open `http://127.0.0.1:8000/` for the landing page, `/login/` to sign in, `/register/` to create an account, and `/chat/` for the assistant workspace.

---

## Running Tests

```powershell
python manage.py check
python manage.py test
```

---

## Deploy on Render

This repository includes a [render.yaml](render.yaml) Blueprint configured for Render's Python runtime with Daphne (HTTP + WebSockets), WhiteNoise static files, and PostgreSQL:

1. Push the repository to GitHub/GitLab.
2. In the Render Dashboard, select **New → Blueprint** and choose your repository.
3. Configure at least one AI key (`GEMINI_API_KEY` and/or `HF_TOKEN`) in the environment prompts.
4. Render builds with `pip install -r requirements.txt && python manage.py collectstatic --noinput && python manage.py migrate` and starts `daphne -b 0.0.0.0 -p $PORT symptom_checker.asgi:application`.

---

## Project Structure

- [symptom_checker/](symptom_checker/) — Django settings (`settings.py`), ASGI/WebSocket routing (`asgi.py`), and root URLs (`urls.py`).
- [chatbot/ai_service.py](chatbot/ai_service.py) — Multi-provider LLM integration (`google-genai` Interactions API, Ollama/Groq/OpenRouter, Hugging Face `InferenceClient`), fast-fail model fallbacks, plain-text sanitizer, and PDF/DOCX/text extraction.
- [chatbot/consumers.py](chatbot/consumers.py) — Async WebSocket consumer (`ChatConsumer` at `/ws/chat/`).
- [chatbot/views.py](chatbot/views.py) — `landing_view`, authentication views (`/login/`, `/register/`, `/logout/`), `chat_view`, `POST /api/chat/` HTTP fallback, and `csrf_failure` handler.
- [chatbot/urls.py](chatbot/urls.py) — App routes (`/`, `/login/`, `/register/`, `/chat/`, `/api/chat/`, password reset routes).
- [chatbot/templates/chatbot/](chatbot/templates/chatbot/) — Landing, auth, password reset, CSRF recovery, chat, and shared navbar partial ([partials/site_navbar.html](chatbot/templates/chatbot/partials/site_navbar.html)) templates.
- [static/css/](static/css/) & [static/js/](static/js/) — Shared design tokens (`base.css`), navbar & landing styles (`site.css`), auth styles (`auth.css`), chat styles (`chat.css`), adaptive navbar (`site-nav.js`), and chat/voice/attachment controller (`chat.js`).
- [outputshots/](outputshots/) — UI screenshots showcased in this README.

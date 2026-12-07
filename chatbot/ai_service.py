import asyncio
import base64
import io
import os
import re
import xml.etree.ElementTree as ET
import zipfile
import zlib
import requests
from dotenv import load_dotenv
from google import genai
from huggingface_hub import InferenceClient

load_dotenv()

TEXT_MODEL = os.getenv("HF_TEXT_MODEL", "meta-llama/Llama-3.2-3B-Instruct")
FALLBACK_TEXT_MODELS = [
    "meta-llama/Llama-3.1-8B-Instruct",
    "google/gemma-3-4b-it",
    "Qwen/Qwen3.5-9B",
]
VISION_MODEL = os.getenv("HF_VISION_MODEL", "Qwen/Qwen3-VL-8B-Instruct")
GEMINI_MODEL = os.getenv("GEMINI_MODEL", "gemini-3.8-flash")
GEMINI_FALLBACK_MODEL = "gemini-3.5-flash-lite"
GEMINI_FALLBACK_MODELS = [GEMINI_FALLBACK_MODEL, "gemini-3.1-flash-lite"]
GEMINI_REQUEST_TIMEOUT_SECONDS = 15
MAX_DOC_CHARS = 6000


def _get_hf_client() -> InferenceClient:
    load_dotenv(override=True)
    return InferenceClient(api_key=os.getenv("HF_TOKEN"))


def _get_gemini_client(api_key: str) -> genai.Client:
    client = genai.Client(api_key=api_key)
    sdk_config = getattr(getattr(client, "interactions", None), "sdk_configuration", None)
    retry_config = getattr(sdk_config, "retry_config", None)
    if retry_config is not None:
        retry_config.strategy = "none"
    return client


def _extract_pdf_text(raw_bytes: bytes) -> str:
    """Extract readable text from a PDF using pypdf if present, else zlib stream fallback."""
    try:
        import pypdf  # type: ignore

        reader = pypdf.PdfReader(io.BytesIO(raw_bytes))
        pages = [page.extract_text() or "" for page in reader.pages]
        text = "\n".join(p.strip() for p in pages if p.strip())
        if text:
            return text[:MAX_DOC_CHARS]
    except Exception:
        pass

    chunks: list[str] = []
    for match in re.finditer(rb"stream[\r\n]+(.*?)[\r\n]+endstream", raw_bytes, re.DOTALL):
        stream_data = match.group(1)
        try:
            decoded = zlib.decompress(stream_data)
        except Exception:
            decoded = stream_data
        for lit in re.findall(rb"\(([^()\\]*(?:\\.[^()\\]*)*)\)\s*(?:Tj|'|\"|\])", decoded):
            cleaned = lit.decode("latin-1", errors="ignore")
            cleaned = cleaned.replace(r"\(", "(").replace(r"\)", ")").replace(r"\\", "\\")
            if cleaned.strip():
                chunks.append(cleaned)
    return " ".join(chunks)[:MAX_DOC_CHARS].strip()


def _extract_docx_text(raw_bytes: bytes) -> str:
    """Extract paragraph text from a .docx archive using stdlib zipfile + ElementTree."""
    with zipfile.ZipFile(io.BytesIO(raw_bytes)) as archive:
        if "word/document.xml" not in archive.namelist():
            return ""
        xml_bytes = archive.read("word/document.xml")
    root = ET.fromstring(xml_bytes)
    paragraphs: list[str] = []
    for para in root.iter():
        if para.tag.endswith("}p"):
            texts = [node.text for node in para.iter() if node.tag.endswith("}t") and node.text]
            if texts:
                paragraphs.append("".join(texts))
    return "\n".join(paragraphs)[:MAX_DOC_CHARS].strip()


def extract_document_text(attachment: dict) -> str:
    """Return bounded text content from an uploaded document attachment."""
    inline_text = (attachment.get("text") or "").strip()
    if inline_text:
        return inline_text[:MAX_DOC_CHARS]

    b64_data = attachment.get("base64") or ""
    if not b64_data:
        return ""
    if "," in b64_data:
        b64_data = b64_data.split(",", 1)[1]

    try:
        raw_bytes = base64.b64decode(b64_data)
    except Exception:
        return ""

    name = (attachment.get("name") or "").lower()
    mime = (attachment.get("mimeType") or "").lower()

    try:
        if name.endswith(".pdf") or "pdf" in mime:
            return _extract_pdf_text(raw_bytes)
        if name.endswith(".docx") or "wordprocessingml" in mime:
            return _extract_docx_text(raw_bytes)
        return raw_bytes.decode("utf-8", errors="replace")[:MAX_DOC_CHARS].strip()
    except Exception:
        return ""


def _is_model_unsupported_error(err_text: str) -> bool:
    lowered = err_text.lower()
    return "model_not_supported" in lowered or "not supported by any provider" in lowered


def _parse_data_url(data_url: str) -> tuple[str, str] | None:
    """Return (mime_type, base64_data) from a data:image/...;base64,... URL."""
    if not data_url.startswith("data:") or ";base64," not in data_url:
        return None
    header, b64_data = data_url.split(";base64,", 1)
    mime_type = header[5:] or "image/jpeg"
    return mime_type, b64_data


_SECTION_HEADING_RE = re.compile(
    r"^(?:#+\s*)?(?:\*{1,2})?(Description|Tablets|Precautions|Recommended Foods|Foods to Avoid|Natural Home Remedies|Important Note)(?:\*{1,2})?\s*:\s*(.*)$",
    re.IGNORECASE,
)
_CLOSING_FLUFF_RE = re.compile(
    r"^(?:i hope you feel better|please let me know|let me know if you have|feel free to ask|wish(?:ing)? you|take care|get well soon)\b",
    re.IGNORECASE,
)
_CONSULT_DOCTOR_NOTE_RE = re.compile(
    r"^(?:-\s*)?(?:please note\s*:\s*|note\s*:\s*)?(?:always\s+)?consult\s+(?:a|your)\s+(?:doctor|physician|pharmacist|healthcare)\b",
    re.IGNORECASE,
)


def _clean_structured_reply(text: str) -> str:
    """Remove conversational intro/outro filler, markdown asterisks, and move doctor notes to Important Note at the end."""
    raw_lines = text.replace("\r\n", "\n").split("\n")
    cleaned_lines: list[str] = []
    important_note_lines: list[str] = []
    current_section = ""

    for raw in raw_lines:
        line = raw.strip()
        if not line:
            continue

        heading_match = _SECTION_HEADING_RE.match(line)
        if heading_match:
            title = heading_match.group(1)
            current_section = title.lower()
            rest = heading_match.group(2).replace("*", "").strip()
            if current_section == "important note":
                if rest:
                    important_note_lines.append(f"- {rest}" if not rest.startswith("- ") else rest)
            else:
                cleaned_lines.append(f"{title}:" if not rest else f"{title}: {rest}")
            continue

        # Convert markdown bullet prefixes ('* item', '• item') to '- item'
        if line.startswith("* ") or line.startswith("• "):
            line = "- " + line[2:].strip()

        # Remove remaining markdown asterisks/bold/italic markers
        line = line.replace("*", "").strip()
        if line in ("-", "•"):
            continue

        if current_section == "important note":
            important_note_lines.append(line if line.startswith("- ") else f"- {line}")
            continue

        if current_section == "tablets" and _CONSULT_DOCTOR_NOTE_RE.match(line):
            note_text = line[2:].strip() if line.startswith("- ") else line
            note_text = re.sub(r"^(?:please note|note)\s*:\s*", "", note_text, flags=re.IGNORECASE).strip()
            if note_text:
                important_note_lines.append(f"- {note_text}")
            continue

        cleaned_lines.append(line)

    # Drop any conversational greeting/preamble before the first 'Description:' heading
    for idx, line in enumerate(cleaned_lines):
        if line.lower().startswith("description:"):
            if idx > 0:
                cleaned_lines = cleaned_lines[idx:]
            break

    # Drop trailing conversational sign-off lines
    while cleaned_lines and not cleaned_lines[-1].startswith("- ") and _CLOSING_FLUFF_RE.match(cleaned_lines[-1]):
        cleaned_lines.pop()

    if important_note_lines:
        # Deduplicate while preserving order
        seen_notes: list[str] = []
        for note in important_note_lines:
            if note not in seen_notes:
                seen_notes.append(note)
        cleaned_lines.append("Important Note:")
        cleaned_lines.extend(seen_notes)

    return "\n\n".join(cleaned_lines)


def _should_fallback_gemini(err: Exception) -> bool:
    err_name = type(err).__name__.lower()
    if "timeout" in err_name:
        return True
    msg = str(err).lower()
    return any(
        token in msg
        for token in (
            "not found",
            "unsupported",
            "404",
            "503",
            "service_unavailable",
            "unavailable",
            "high demand",
            "overloaded",
            "timed out",
            "timeout",
            "429",
            "resource_exhausted",
            "quota",
        )
    )


def _call_gemini(
    api_key: str,
    system_message: str,
    prompt: str,
    image_urls: list[str] | None = None,
) -> str:
    """Call Google Gemini via the official google-genai Interactions API."""
    client = _get_gemini_client(api_key)
    image_urls = image_urls or []

    if image_urls:
        interaction_input: str | list[dict] = [{"type": "text", "text": prompt}]
        for url in image_urls:
            parsed = _parse_data_url(url)
            if parsed:
                mime_type, b64_data = parsed
                interaction_input.append({
                    "type": "image",
                    "data": b64_data,
                    "mime_type": mime_type,
                })
    else:
        interaction_input = prompt

    primary_model = os.getenv("GEMINI_MODEL", GEMINI_MODEL).strip() or GEMINI_MODEL
    models_to_try = [primary_model]
    for fallback_model in GEMINI_FALLBACK_MODELS:
        if fallback_model not in models_to_try:
            models_to_try.append(fallback_model)

    last_err: Exception | None = None
    for model_id in models_to_try:
        try:
            interaction = client.interactions.create(
                model=model_id,
                input=interaction_input,
                system_instruction=system_message,
                timeout=GEMINI_REQUEST_TIMEOUT_SECONDS,
            )
            text = (interaction.output_text or "").strip()
            if text:
                return _clean_structured_reply(text)
            raise RuntimeError("Gemini returned an empty response.")
        except Exception as err:
            last_err = err
            if _should_fallback_gemini(err):
                continue
            raise

    if last_err is not None:
        raise last_err
    raise RuntimeError("Gemini call failed.")


def _call_openai_compatible(
    url: str,
    api_key: str,
    model_id: str,
    system_message: str,
    user_content: str | list[dict],
) -> str:
    """Call an OpenAI-compatible chat completions endpoint (Groq, OpenRouter, Ollama)."""
    headers = {"Content-Type": "application/json"}
    if api_key:
        headers["Authorization"] = f"Bearer {api_key}"

    payload = {
        "model": model_id,
        "messages": [
            {"role": "system", "content": system_message},
            {"role": "user", "content": user_content},
        ],
        "max_tokens": 750,
        "temperature": 0.3,
    }
    resp = requests.post(url, headers=headers, json=payload, timeout=45)
    resp.raise_for_status()
    data = resp.json()
    return _clean_structured_reply(data["choices"][0]["message"]["content"])


def _try_free_external_provider(
    system_message: str,
    prompt: str,
    image_urls: list[str],
    user_payload: str | list[dict],
) -> str | None:
    """Use configured free-tier API or local Ollama if present in environment."""
    load_dotenv(override=True)

    ollama_model = os.getenv("OLLAMA_MODEL", "").strip()
    if ollama_model:
        base = os.getenv("OLLAMA_BASE_URL", "http://localhost:11434").rstrip("/")
        return _call_openai_compatible(
            f"{base}/v1/chat/completions", "", ollama_model, system_message, user_payload
        )

    groq_key = os.getenv("GROQ_API_KEY", "").strip()
    if groq_key:
        groq_model = os.getenv("GROQ_MODEL", "llama-3.1-8b-instant")
        return _call_openai_compatible(
            "https://api.groq.com/openai/v1/chat/completions",
            groq_key,
            groq_model,
            system_message,
            prompt,
        )

    gemini_key = os.getenv("GEMINI_API_KEY", "").strip()
    if gemini_key:
        return _call_gemini(gemini_key, system_message, prompt, image_urls)

    openrouter_key = os.getenv("OPENROUTER_API_KEY", "").strip()
    if openrouter_key:
        or_model = os.getenv("OPENROUTER_MODEL", "meta-llama/llama-3.2-3b-instruct:free")
        return _call_openai_compatible(
            "https://openrouter.ai/api/v1/chat/completions",
            openrouter_key,
            or_model,
            system_message,
            user_payload,
        )

    return None


def _call_text_with_fallback(client: InferenceClient, system_message: str, prompt: str) -> str:
    """Try primary free-tier HF text model and fall back if a provider does not serve it."""
    candidates = [TEXT_MODEL] + [m for m in FALLBACK_TEXT_MODELS if m != TEXT_MODEL]
    last_error: Exception | None = None

    for model_id in candidates:
        try:
            response = client.chat.completions.create(
                model=model_id,
                messages=[
                    {"role": "system", "content": system_message},
                    {"role": "user", "content": prompt},
                ],
                max_tokens=750,
                temperature=0.3,
            )
            return _clean_structured_reply(response.choices[0].message.content)
        except Exception as err:
            last_error = err
            if _is_model_unsupported_error(str(err)):
                continue
            raise

    if last_error is not None:
        raise last_error
    raise RuntimeError("No text model candidates configured.")


def _format_api_error(err: Exception, provider: str = "auto") -> str:
    err_text = str(err)
    lowered = err_text.lower()
    if "api_key_invalid" in lowered or "api key not valid" in lowered:
        return (
            "⚠️ The Gemini API key appears invalid.\n\n"
            "Please check `GEMINI_API_KEY` in `.env`."
        )
    if "401" in err_text or "unauthorized" in lowered:
        return (
            "⚠️ API authentication failed (401 Unauthorized).\n\n"
            "Please check `GEMINI_API_KEY` or `HF_TOKEN` in `.env`."
        )
    if "402" in err_text or "payment required" in lowered or "pre-paid credits" in lowered:
        return (
            "⚠️ Hugging Face free monthly Inference Provider credits are exhausted on this `HF_TOKEN` (402 Payment Required).\n\n"
            "To continue using completely free models without paying, configure `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, or `OLLAMA_MODEL` in `.env`."
        )
    if "429" in err_text or "quota" in lowered or "rate limit" in lowered:
        return (
            "⚠️ Rate limit or free-tier quota reached for this API key.\n\n"
            "Please wait a moment and try again, or switch providers in `.env`."
        )
    return (
        "⚠️ AI service temporarily unavailable.\n\n"
        f"Provider ({provider}) error: {err_text}"
    )


def generate_medical_reply_sync(
    user_input: str,
    attachments: list | None = None,
    provider: str = "auto",
    gemini_api_key: str = "",
) -> str:
    """Generate a structured educational medical reply synchronously."""
    attachments = attachments or []
    user_input = (user_input or "").strip()
    provider = (provider or "auto").strip().lower()
    gemini_api_key = (gemini_api_key or "").strip()

    image_urls: list[str] = []
    doc_sections: list[str] = []

    for item in attachments[:5]:
        kind = item.get("type")
        name = item.get("name") or "attachment"
        if kind == "image":
            data_url = item.get("dataUrl") or ""
            if data_url.startswith("data:image/"):
                image_urls.append(data_url)
        elif kind == "document":
            extracted = extract_document_text(item)
            if extracted:
                doc_sections.append(f"[Document: {name}]\n{extracted}")
            else:
                doc_sections.append(
                    f"[Document attached: {name} — no readable plain text could be extracted]"
                )

    effective_input = user_input or (
        "Please review the attached medical image(s) and/or document(s) and provide educational symptom guidance."
    )

    docs_context = ""
    if doc_sections:
        docs_context = "\n\nAttached Documents:\n" + "\n\n".join(doc_sections)

    prompt = f"""
A user reports the following symptoms, question, or attached medical files:

{effective_input}{docs_context}

Rules:
- Start directly with "Description:" and do NOT include any greeting, introduction, or closing remarks.
- Use plain text only. Do NOT use asterisks (*), bold (**), italics, or markdown headings (#).
- Use the exact section titles below, with concise "- " bullet points under each section.

Description:
- Explain the condition or findings in simple language (2-3 concise bullets).

Tablets:
- Suggest 2-4 exact, widely known over-the-counter tablet names (include generic + common brand/strength, e.g., Paracetamol 500mg / Crocin, Cetirizine 10mg / Zyrtec, Pantoprazole 40mg / Pan 40) and state what each tablet relieves.
- Never write generic drug categories (such as "antihistamines", "decongestants", "painkillers", "antacids", or "cough syrups") and do not group alternatives as "X or Y" — give the direct tablet name.
- Do NOT include any doctor consultation note inside Tablets.

Precautions:
- List important precautions.

Recommended Foods:
- List foods that support recovery.

Foods to Avoid:
- List foods that should be avoided.

Natural Home Remedies:
- List home remedies if applicable.

Important Note:
- Always consult a doctor before taking any medicines or starting treatment.
"""

    system_message = (
        "You are a concise, professional medical information assistant. "
        "Never claim to be a doctor and never add conversational filler, greetings, or sign-offs. "
        "Respond in plain text without markdown asterisks (*) using only the requested sections."
    )

    try:
        user_payload: str | list[dict] = prompt
        if image_urls:
            user_payload = [{"type": "text", "text": prompt}]
            for url in image_urls:
                user_payload.append({"type": "image_url", "image_url": {"url": url}})

        load_dotenv(override=True)
        resolved_gemini_key = gemini_api_key or os.getenv("GEMINI_API_KEY", "").strip()

        # Explicit Gemini mode or user-provided Gemini key in auto mode
        if provider == "gemini" or (provider == "auto" and gemini_api_key):
            if not resolved_gemini_key:
                return (
                    "⚠️ No Gemini API key configured.\n\n"
                    "Please add `GEMINI_API_KEY` to `.env`."
                )
            return _call_gemini(resolved_gemini_key, system_message, prompt, image_urls)

        if provider == "auto":
            external_reply = _try_free_external_provider(
                system_message, prompt, image_urls, user_payload
            )
            if external_reply is not None:
                return external_reply

        client = _get_hf_client()

        if image_urls:
            try:
                response = client.chat.completions.create(
                    model=VISION_MODEL,
                    messages=[
                        {"role": "system", "content": system_message},
                        {"role": "user", "content": user_payload},
                    ],
                    max_tokens=750,
                    temperature=0.3,
                )
                return _clean_structured_reply(response.choices[0].message.content)
            except Exception as vision_err:
                if not _is_model_unsupported_error(str(vision_err)):
                    raise
                print("HF VISION FALLBACK:", repr(vision_err))
                fallback_prompt = (
                    f"{prompt}\n\n[Note: {len(image_urls)} image(s) were attached by the user, "
                    "but the vision model was unavailable. Respond based on the text/documents and "
                    "kindly ask the user to describe visible symptoms if more detail is needed.]"
                )
                return _call_text_with_fallback(client, system_message, fallback_prompt)

        return _call_text_with_fallback(client, system_message, prompt)

    except Exception as e:
        print("AI PROVIDER ERROR:", repr(e))
        return _format_api_error(e, provider=provider)


async def generate_medical_reply_async(
    user_input: str,
    attachments: list | None = None,
    provider: str = "auto",
    gemini_api_key: str = "",
) -> str:
    try:
        return await asyncio.wait_for(
            asyncio.to_thread(
                generate_medical_reply_sync,
                user_input,
                attachments,
                provider,
                gemini_api_key,
            ),
            timeout=60,
        )
    except asyncio.TimeoutError:
        return (
            "⚠️ Request timed out.\n\n"
            "Please try again after a few seconds."
        )

(() => {
  const root = document.getElementById("lixApp");
  if (!root) return;

  const currentUser = root.dataset.username || "Guest";
  const hasServerGemini = root.dataset.serverGemini === "true";
  const storageKey = `diseasebot_conversations_${currentUser}`;
  const providerStorageKey = `diseasebot_provider_${currentUser}`;
  const protocol = window.location.protocol === "https:" ? "wss" : "ws";
  const wsUrl = `${protocol}://${window.location.host}/ws/chat/`;

  const MAX_ATTACHMENTS = 5;
  const MAX_DOC_BYTES = 4 * 1024 * 1024; // 4 MB
  const MAX_IMAGE_DIM = 1280;

  // DOM references
  const drawer = document.getElementById("drawer");
  const drawerOpenBtn = document.getElementById("drawerOpenBtn");
  const drawerCloseBtn = document.getElementById("drawerCloseBtn");
  const drawerScroller = drawer.querySelector(".Drawer-scroller");
  const drawerSheet = drawer.querySelector(".Drawer-sheet");

  const topbarTitle = document.getElementById("topbarTitle");
  const connectionDot = document.getElementById("connectionDot");
  const connectionText = document.getElementById("connectionText");
  const topbarActionBtn = document.getElementById("topbarActionBtn");
  const voiceModeOpenBtn = document.getElementById("voiceModeOpenBtn");
  const voiceModeToolbarBtn = document.getElementById("voiceModeToolbarBtn");

  const conversationList = document.getElementById("conversationList");
  const searchInput = document.getElementById("searchConversations");
  const newChatBtn = document.getElementById("newChatBtn");

  const dropZone = document.getElementById("dropZone");
  const welcomeView = document.getElementById("welcomeView");
  const chatThreadWrap = document.getElementById("chatThreadWrap");
  const messagesContainer = document.getElementById("messages");
  const typingIndicator = document.getElementById("typingIndicator");

  const composerBottomBar = document.getElementById("voiceModeOpenBtn");
  const composerCard = document.getElementById("composerForm");
  const messageInput = document.getElementById("messageInput");
  const sendButton = document.getElementById("sendButton");
  const micInlineBtn = document.getElementById("micInlineBtn");
  const autoSpeakToggle = document.getElementById("autoSpeakToggle");
  const attachmentStrip = document.getElementById("attachmentStrip");
  const symptomChipsBar = document.getElementById("symptomChipsBar");
  const micToast = document.getElementById("micToast");

  // + Tools Menu & file inputs
  const plusMenuBtn = document.getElementById("plusMenuBtn");
  const attachFilesBtn = document.getElementById("attachFilesBtn");
  const symptomsQuickBtn = document.getElementById("symptomsQuickBtn");
  const plusMenu = document.getElementById("plusMenu");
  const menuUploadImages = document.getElementById("menuUploadImages");
  const menuUploadDocs = document.getElementById("menuUploadDocs");
  const menuQuickSymptoms = document.getElementById("menuQuickSymptoms");
  const menuGeminiKey = document.getElementById("menuGeminiKey");
  const anyFileInput = document.getElementById("anyFileInput");
  const imageFileInput = document.getElementById("imageFileInput");
  const docFileInput = document.getElementById("docFileInput");

  // Provider / Gemini Key Dialog DOM
  const providerOpenBtn = document.getElementById("providerOpenBtn");
  const providerBadge = document.getElementById("providerBadge");
  const providerDialog = document.getElementById("providerDialog");
  const providerCloseBtn = document.getElementById("providerCloseBtn");
  const providerOpts = Array.from(document.querySelectorAll(".provider-opt"));
  const geminiKeyInput = document.getElementById("geminiKeyInput");
  const toggleGeminiKeyBtn = document.getElementById("toggleGeminiKeyBtn");
  const providerStatusNote = document.getElementById("providerStatusNote");
  const saveGeminiBtn = document.getElementById("saveGeminiBtn");
  const clearGeminiBtn = document.getElementById("clearGeminiBtn");

  // Voice mode DOM
  const voiceModeOverlay = document.getElementById("voiceModeOverlay");
  const voiceOrb = document.getElementById("voiceOrb");
  const voiceOrbBtn = document.getElementById("voiceOrbBtn");
  const voiceTranscriptFinal = document.getElementById("voiceTranscriptFinal");
  const voiceTranscriptInterim = document.getElementById("voiceTranscriptInterim");
  const voiceMicRing = document.getElementById("voiceMicRing");
  const voiceMicBtn = document.getElementById("voiceMicBtn");
  const voiceSendBtn = document.getElementById("voiceSendBtn");
  const voiceCloseBtn = document.getElementById("voiceCloseBtn");
  const voiceSubtitle = document.getElementById("voiceSubtitle");

  const state = {
    conversations: [],
    activeConversationId: null,
    pending: false,
    pendingAttachments: [],
    socket: null,
    wsConnected: false,
    reconnectTimer: null,
    voiceModeOpen: false,
    listening: false,
    listeningMode: null, // 'inline' | 'overlay'
    finalTranscript: "",
    interimTranscript: "",
    voiceStartAt: 0,
    audioSessionUrls: new Map(),
    provider: "auto", // 'auto' | 'gemini' | 'huggingface'
    geminiApiKey: "",
  };

  function getCookie(name) {
    const cookieStr = document.cookie || "";
    const parts = cookieStr.split(";").map((c) => c.trim());
    for (const part of parts) {
      if (part.startsWith(`${name}=`)) {
        return decodeURIComponent(part.slice(name.length + 1));
      }
    }
    return "";
  }

  // --- Drawer (navigation-drawer pattern with safe open-state tracking) ---
  let sheetHasBeenVisible = false;

  function onDrawerOpened() {
    sheetHasBeenVisible = true;
    drawerOpenBtn.setAttribute("aria-expanded", "true");
  }

  function onDrawerClosed() {
    if (!sheetHasBeenVisible) return;
    sheetHasBeenVisible = false;
    if (drawer.open) drawer.close();
    drawerOpenBtn.setAttribute("aria-expanded", "false");
  }

  async function openDrawer() {
    sheetHasBeenVisible = false;
    if (!drawer.open) {
      drawer.showModal();
    }
    if (!CSS.supports("scroll-initial-target", "nearest")) {
      drawerScroller.scrollTo({ left: drawerScroller.offsetWidth, behavior: "instant" });
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    }
    drawerScroller.scrollTo({ left: 0, behavior: "auto" });
  }

  function closeDrawer() {
    if (!drawer.open) return;
    drawerScroller.scrollTo({ left: drawerScroller.offsetWidth, behavior: "auto" });
  }

  if (!CSS.supports("animation-timeline: scroll()")) {
    drawerScroller.addEventListener("scroll", () => {
      const width = drawerSheet.offsetWidth || 1;
      const ratio = Math.max(0, Math.min(1, 1 - drawerScroller.scrollLeft / width));
      drawer.style.setProperty("--drawer-backdrop", ratio.toFixed(3));
    });
  }

  const visibleThreshold = 1 / Math.max(window.innerWidth, 320);
  const drawerObserver = new IntersectionObserver(
    (entries) => {
      const entry = entries.at(-1);
      if (!entry) return;
      if (entry.intersectionRatio >= 0.25) {
        onDrawerOpened();
      } else if (entry.intersectionRatio < visibleThreshold && sheetHasBeenVisible) {
        onDrawerClosed();
      }
    },
    { root: drawer, threshold: [visibleThreshold, 0.25, 0.99] }
  );
  drawerObserver.observe(drawerSheet);

  drawerOpenBtn.addEventListener("click", openDrawer);
  drawerCloseBtn.addEventListener("click", closeDrawer);
  drawer.addEventListener("click", (event) => {
    if (!drawerSheet.contains(event.target)) closeDrawer();
  });
  drawer.addEventListener("cancel", (event) => {
    if (event.cancelable) {
      event.preventDefault();
      closeDrawer();
    }
  });

  // --- Conversations & storage ---
  function createConversation(title = "New chat") {
    return {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
      title,
      updatedAt: Date.now(),
      messages: [],
    };
  }

  function saveConversations() {
    try {
      localStorage.setItem(storageKey, JSON.stringify(state.conversations));
    } catch {
      try {
        const compact = state.conversations.map((conv) => ({
          ...conv,
          messages: conv.messages.map((m) => ({
            ...m,
            attachments: (m.attachments || []).map((a) => ({
              name: a.name,
              type: a.type,
              sizeLabel: a.sizeLabel,
            })),
          })),
        }));
        localStorage.setItem(storageKey, JSON.stringify(compact));
      } catch (err) {
        console.warn("Unable to save conversations:", err);
      }
    }
  }

  function loadConversations() {
    try {
      const stored = JSON.parse(localStorage.getItem(storageKey)) || [];
      state.conversations = Array.isArray(stored) ? stored : [];
    } catch {
      state.conversations = [];
    }

    if (!state.conversations.length) {
      state.conversations.push(createConversation());
      saveConversations();
    }

    state.activeConversationId = state.conversations[0].id;
    render();
  }

  function getActiveConversation() {
    return (
      state.conversations.find((c) => c.id === state.activeConversationId) ||
      state.conversations[0]
    );
  }

  function setActiveConversation(id) {
    state.activeConversationId = id;
    render();
  }

  function appendMessage(sender, content, options = {}) {
    const conversation = options.conversation || getActiveConversation();
    if (!conversation) return null;

    const message = {
      id: Date.now().toString(36) + Math.random().toString(36).slice(2, 7),
      sender,
      content,
      isVoice: Boolean(options.isVoice),
      durationSec: options.durationSec || 0,
      attachments: options.attachments || [],
    };

    if (options.audioUrl) {
      state.audioSessionUrls.set(message.id, options.audioUrl);
    }

    conversation.messages.push(message);
    conversation.updatedAt = Date.now();

    if (sender === "user" && conversation.title === "New chat") {
      const base =
        content.trim() ||
        (message.attachments[0]?.name ? `File: ${message.attachments[0].name}` : "Symptom check");
      conversation.title = base.length > 36 ? `${base.slice(0, 33)}...` : base;
    }

    saveConversations();
    render();

    if (sender === "bot" && autoSpeakToggle?.checked) {
      speakText(content);
    }

    return message;
  }

  // --- Attachment processing (images & documents) ---
  function formatBytes(bytes) {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }

  function resizeImageToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("Could not read image"));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error("Invalid image file"));
        img.onload = () => {
          let { width, height } = img;
          if (width > MAX_IMAGE_DIM || height > MAX_IMAGE_DIM) {
            const scale = Math.min(MAX_IMAGE_DIM / width, MAX_IMAGE_DIM / height);
            width = Math.round(width * scale);
            height = Math.round(height * scale);
          }
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(img, 0, 0, width, height);
          const outMime = file.type === "image/png" ? "image/png" : "image/jpeg";
          resolve(canvas.toDataURL(outMime, 0.84));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  function readFileAsBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error("Could not read file"));
      reader.onload = () => resolve(String(reader.result || ""));
      reader.readAsDataURL(file);
    });
  }

  async function addFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;

    for (const file of files) {
      if (state.pendingAttachments.length >= MAX_ATTACHMENTS) {
        showToast(`Maximum ${MAX_ATTACHMENTS} attachments per message.`);
        break;
      }

      const isImage = file.type.startsWith("image/");
      if (isImage) {
        try {
          const dataUrl = await resizeImageToDataUrl(file);
          state.pendingAttachments.push({
            id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
            type: "image",
            name: file.name || "image.jpg",
            mimeType: file.type || "image/jpeg",
            sizeLabel: formatBytes(file.size),
            dataUrl,
          });
        } catch {
          showToast(`Could not load image "${file.name}".`);
        }
        continue;
      }

      if (file.size > MAX_DOC_BYTES) {
        showToast(`"${file.name}" exceeds 4 MB limit.`);
        continue;
      }

      const ext = (file.name.split(".").pop() || "FILE").toUpperCase();
      const isPlainText =
        file.type.startsWith("text/") || /\.(txt|csv|md|json|log)$/i.test(file.name);

      try {
        if (isPlainText) {
          const text = await file.text();
          state.pendingAttachments.push({
            id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
            type: "document",
            name: file.name,
            ext,
            mimeType: file.type || "text/plain",
            sizeLabel: formatBytes(file.size),
            text: text.slice(0, 12000),
          });
        } else {
          const base64 = await readFileAsBase64(file);
          state.pendingAttachments.push({
            id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
            type: "document",
            name: file.name,
            ext,
            mimeType: file.type || "application/octet-stream",
            sizeLabel: formatBytes(file.size),
            base64,
          });
        }
      } catch {
        showToast(`Could not read "${file.name}".`);
      }
    }

    renderAttachmentStrip();
  }

  function renderAttachmentStrip() {
    attachmentStrip.innerHTML = "";
    const items = state.pendingAttachments;
    attachmentStrip.hidden = items.length === 0;
    if (!items.length) return;

    items.forEach((att) => {
      const chip = document.createElement("div");
      chip.className = "att-chip";

      if (att.type === "image" && att.dataUrl) {
        const img = document.createElement("img");
        img.className = "att-chip-thumb";
        img.src = att.dataUrl;
        img.alt = att.name;
        chip.appendChild(img);
      } else {
        const icon = document.createElement("span");
        icon.className = "att-chip-icon";
        icon.textContent = (att.ext || "DOC").slice(0, 4);
        chip.appendChild(icon);
      }

      const meta = document.createElement("div");
      meta.className = "att-chip-meta";
      const strong = document.createElement("strong");
      strong.textContent = att.name;
      const small = document.createElement("small");
      small.textContent = att.sizeLabel || (att.type === "image" ? "Image" : "Document");
      meta.append(strong, small);

      const removeBtn = document.createElement("button");
      removeBtn.type = "button";
      removeBtn.className = "att-chip-remove";
      removeBtn.setAttribute("aria-label", `Remove ${att.name}`);
      removeBtn.textContent = "×";
      removeBtn.addEventListener("click", () => {
        state.pendingAttachments = state.pendingAttachments.filter((a) => a.id !== att.id);
        renderAttachmentStrip();
      });

      chip.append(meta, removeBtn);
      attachmentStrip.appendChild(chip);
    });
  }

  // --- + Tools & Attach Files behavior ---
  function setPlusMenuOpen(open) {
    plusMenu.hidden = !open;
    plusMenuBtn.setAttribute("aria-expanded", String(open));
  }

  plusMenuBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    setPlusMenuOpen(plusMenu.hidden);
  });

  attachFilesBtn.addEventListener("click", () => {
    setPlusMenuOpen(false);
    anyFileInput.click();
  });

  symptomsQuickBtn.addEventListener("click", () => {
    setPlusMenuOpen(false);
    symptomChipsBar.hidden = !symptomChipsBar.hidden;
  });

  document.addEventListener("click", (e) => {
    if (!plusMenu.hidden && !plusMenu.contains(e.target) && !plusMenuBtn.contains(e.target)) {
      setPlusMenuOpen(false);
    }
  });

  menuUploadImages.addEventListener("click", () => {
    setPlusMenuOpen(false);
    imageFileInput.click();
  });

  menuUploadDocs.addEventListener("click", () => {
    setPlusMenuOpen(false);
    docFileInput.click();
  });

  menuQuickSymptoms.addEventListener("click", () => {
    setPlusMenuOpen(false);
    symptomChipsBar.hidden = !symptomChipsBar.hidden;
  });

  if (menuGeminiKey) {
    menuGeminiKey.addEventListener("click", () => {
      setPlusMenuOpen(false);
      openProviderDialog();
    });
  }

  // --- Provider / Gemini API Key Dialog ---
  function updateProviderBadge() {
    if (!providerBadge) return;
    const usingGemini =
      state.provider === "gemini" ||
      (state.provider === "auto" && (Boolean(state.geminiApiKey) || hasServerGemini));

    if (state.provider === "gemini" || (state.provider === "auto" && state.geminiApiKey)) {
      providerBadge.textContent = "Gemini";
      providerBadge.classList.add("is-gemini");
    } else if (state.provider === "huggingface") {
      providerBadge.textContent = "HF";
      providerBadge.classList.remove("is-gemini");
    } else if (hasServerGemini) {
      providerBadge.textContent = "Gemini";
      providerBadge.classList.add("is-gemini");
    } else {
      providerBadge.textContent = "Auto";
      providerBadge.classList.remove("is-gemini");
    }

    if (providerStatusNote) {
      if (state.geminiApiKey) {
        providerStatusNote.textContent =
          "Browser Gemini API key saved. Requests use Gemini 3.8 Flash.";
      } else if (hasServerGemini) {
        providerStatusNote.textContent =
          "Server GEMINI_API_KEY is configured in .env. Optional override key above.";
      } else if (usingGemini) {
        providerStatusNote.textContent =
          "Paste a Google AI Studio Gemini key above to activate Gemini.";
      } else {
        providerStatusNote.textContent =
          "Saved only in this browser. Used for text and image analysis with Gemini.";
      }
    }
  }

  function syncProviderSegment(selected) {
    providerOpts.forEach((btn) => {
      btn.setAttribute("aria-checked", String(btn.dataset.provider === selected));
    });
  }

  function loadProviderSettings() {
    try {
      const raw = JSON.parse(localStorage.getItem(providerStorageKey) || "{}");
      if (raw && typeof raw === "object") {
        if (["auto", "gemini", "huggingface"].includes(raw.provider)) {
          state.provider = raw.provider;
        }
        if (typeof raw.geminiApiKey === "string") {
          state.geminiApiKey = raw.geminiApiKey;
        }
      }
    } catch {
      // Ignore storage errors
    }
    syncProviderSegment(state.provider);
    if (geminiKeyInput) geminiKeyInput.value = state.geminiApiKey;
    updateProviderBadge();
  }

  function saveProviderSettings() {
    try {
      localStorage.setItem(
        providerStorageKey,
        JSON.stringify({
          provider: state.provider,
          geminiApiKey: state.geminiApiKey,
        })
      );
    } catch {
      // Ignore storage errors
    }
    syncProviderSegment(state.provider);
    updateProviderBadge();
  }

  function openProviderDialog() {
    if (!providerDialog) return;
    syncProviderSegment(state.provider);
    if (geminiKeyInput) geminiKeyInput.value = state.geminiApiKey;
    updateProviderBadge();
    if (!providerDialog.open) providerDialog.showModal();
  }

  if (providerOpenBtn) {
    providerOpenBtn.addEventListener("click", openProviderDialog);
  }
  if (providerCloseBtn) {
    providerCloseBtn.addEventListener("click", () => providerDialog.close());
  }
  if (providerDialog) {
    providerDialog.addEventListener("click", (e) => {
      if (e.target === providerDialog) providerDialog.close();
    });
  }

  providerOpts.forEach((btn) => {
    btn.addEventListener("click", () => {
      state.provider = btn.dataset.provider || "auto";
      syncProviderSegment(state.provider);
    });
  });

  if (toggleGeminiKeyBtn && geminiKeyInput) {
    toggleGeminiKeyBtn.addEventListener("click", () => {
      const showing = geminiKeyInput.type === "text";
      geminiKeyInput.type = showing ? "password" : "text";
      toggleGeminiKeyBtn.textContent = showing ? "Show" : "Hide";
    });
  }

  if (saveGeminiBtn) {
    saveGeminiBtn.addEventListener("click", () => {
      const keyVal = (geminiKeyInput?.value || "").trim();
      state.geminiApiKey = keyVal;
      if (keyVal && state.provider === "auto") {
        state.provider = "gemini";
      }
      saveProviderSettings();
      providerDialog.close();
      showToast(
        state.provider === "gemini" || keyVal
          ? "Gemini API settings saved."
          : `Provider set to ${state.provider}.`
      );
    });
  }

  if (clearGeminiBtn) {
    clearGeminiBtn.addEventListener("click", () => {
      state.geminiApiKey = "";
      state.provider = "auto";
      if (geminiKeyInput) geminiKeyInput.value = "";
      saveProviderSettings();
      showToast("Saved Gemini key cleared.");
    });
  }

  anyFileInput.addEventListener("change", (e) => {
    addFiles(e.target.files);
    anyFileInput.value = "";
  });

  imageFileInput.addEventListener("change", (e) => {
    addFiles(e.target.files);
    imageFileInput.value = "";
  });

  docFileInput.addEventListener("change", (e) => {
    addFiles(e.target.files);
    docFileInput.value = "";
  });

  // Drag & drop + clipboard image paste
  let dragDepth = 0;
  dropZone.addEventListener("dragenter", (e) => {
    e.preventDefault();
    dragDepth += 1;
    dropZone.classList.add("is-dragging");
  });
  dropZone.addEventListener("dragover", (e) => {
    e.preventDefault();
  });
  dropZone.addEventListener("dragleave", () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) dropZone.classList.remove("is-dragging");
  });
  dropZone.addEventListener("drop", (e) => {
    e.preventDefault();
    dragDepth = 0;
    dropZone.classList.remove("is-dragging");
    if (e.dataTransfer?.files?.length) {
      addFiles(e.dataTransfer.files);
    }
  });

  messageInput.addEventListener("paste", (e) => {
    const files = Array.from(e.clipboardData?.files || []);
    if (files.length) {
      e.preventDefault();
      addFiles(files);
    }
  });

  // --- Safe structured formatting for AI responses ---
  function buildStructuredBotContent(text) {
    const container = document.createElement("div");
    container.className = "ai-structured";

    const blocks = text.split(/\n{2,}/);
    let currentList = null;

    const flushList = () => {
      if (currentList) {
        container.appendChild(currentList);
        currentList = null;
      }
    };

    const headingRegex =
      /^(Description|Tablets|Precautions|Recommended Foods|Foods to Avoid|Natural Home Remedies)\s*:\s*(.*)$/i;

    blocks.forEach((rawBlock) => {
      const lines = rawBlock
        .split("\n")
        .map((l) => l.trim())
        .filter(Boolean);

      lines.forEach((line) => {
        const headingMatch = line.match(headingRegex);
        if (headingMatch) {
          flushList();
          const h = document.createElement("h4");
          h.className = "ai-section-title";
          h.textContent = headingMatch[1];
          container.appendChild(h);
          if (headingMatch[2]) {
            const p = document.createElement("p");
            p.className = "ai-paragraph";
            p.textContent = headingMatch[2];
            container.appendChild(p);
          }
          return;
        }

        if (line.startsWith("- ") || line.startsWith("• ")) {
          if (!currentList) {
            currentList = document.createElement("ul");
            currentList.className = "ai-list";
          }
          const li = document.createElement("li");
          li.textContent = line.slice(2).trim();
          currentList.appendChild(li);
          return;
        }

        flushList();
        const p = document.createElement("p");
        p.className = "ai-paragraph";
        p.textContent = line;
        container.appendChild(p);
      });
    });

    flushList();
    return container;
  }

  // --- Speech synthesis helper ---
  function speakText(text, btn = null) {
    if (!("speechSynthesis" in window)) {
      showToast("Text-to-speech is not supported in this browser.");
      return;
    }
    window.speechSynthesis.cancel();
    if (btn && btn.classList.contains("active")) {
      btn.classList.remove("active");
      return;
    }
    document.querySelectorAll(".msg-action-btn.speak-btn.active").forEach((b) => {
      b.classList.remove("active");
    });

    const utterance = new SpeechSynthesisUtterance(text);
    utterance.rate = 1.0;
    utterance.pitch = 1.0;
    if (btn) btn.classList.add("active");
    utterance.onend = () => btn && btn.classList.remove("active");
    utterance.onerror = () => btn && btn.classList.remove("active");
    window.speechSynthesis.speak(utterance);
  }

  function createWaveformPill(message) {
    const pill = document.createElement("button");
    pill.type = "button";
    pill.className = "voice-pill";
    pill.setAttribute("aria-label", "Play voice message");

    const icon = document.createElement("span");
    icon.className = "voice-pill-icon";
    icon.textContent = "▶";

    const bars = document.createElement("span");
    bars.className = "voice-pill-bars";
    const heights = [6, 14, 19, 10, 18, 22, 12, 16, 8, 20, 14, 9, 17, 11, 7];
    heights.forEach((h, idx) => {
      const bar = document.createElement("span");
      bar.style.height = `${h}px`;
      bar.style.animationDelay = `${(idx % 5) * 0.1}s`;
      bars.appendChild(bar);
    });

    const dur = document.createElement("span");
    dur.className = "voice-pill-duration";
    dur.textContent = message.durationSec ? `${message.durationSec}s` : "Voice";

    pill.append(icon, bars, dur);

    let audioEl = null;
    pill.addEventListener("click", () => {
      const audioUrl = state.audioSessionUrls.get(message.id);
      if (audioUrl) {
        if (audioEl && !audioEl.paused) {
          audioEl.pause();
          audioEl.currentTime = 0;
          pill.classList.remove("is-playing");
          icon.textContent = "▶";
          return;
        }
        audioEl = new Audio(audioUrl);
        pill.classList.add("is-playing");
        icon.textContent = "❚❚";
        audioEl.play().catch(() => {});
        audioEl.onended = () => {
          pill.classList.remove("is-playing");
          icon.textContent = "▶";
        };
      } else {
        speakText(message.content);
      }
    });

    return pill;
  }

  function createActionSvg(pathD) {
    const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("d", pathD);
    svg.appendChild(path);
    return svg;
  }

  // --- Rendering ---
  function renderConversations() {
    const query = searchInput.value.trim().toLowerCase();
    const filtered = state.conversations
      .filter((conv) => {
        const hay = `${conv.title} ${conv.messages.map((m) => m.content).join(" ")}`.toLowerCase();
        return hay.includes(query);
      })
      .sort((a, b) => b.updatedAt - a.updatedAt);

    conversationList.innerHTML = "";

    if (!filtered.length) {
      const empty = document.createElement("div");
      empty.className = "conversation-item";
      const strong = document.createElement("strong");
      strong.textContent = "No matching chats";
      const small = document.createElement("small");
      small.textContent = "Try a different keyword";
      empty.append(strong, small);
      conversationList.appendChild(empty);
      return;
    }

    filtered.forEach((conv) => {
      const item = document.createElement("button");
      item.type = "button";
      item.className = `conversation-item${conv.id === state.activeConversationId ? " active" : ""}`;
      const strong = document.createElement("strong");
      strong.textContent = conv.title;
      const small = document.createElement("small");
      small.textContent = conv.messages.length
        ? conv.messages[conv.messages.length - 1].content.slice(0, 58) || "Attachment"
        : "New conversation";
      item.append(strong, small);

      item.addEventListener("click", () => {
        setActiveConversation(conv.id);
        closeDrawer();
      });

      conversationList.appendChild(item);
    });
  }

  function renderMessages() {
    const conversation = getActiveConversation();
    const hasMessages = Boolean(conversation && conversation.messages.length > 0);

    welcomeView.hidden = hasMessages;
    chatThreadWrap.hidden = !hasMessages;
    composerBottomBar.hidden = hasMessages;
    composerCard.classList.toggle("compact", hasMessages);
    messageInput.placeholder = hasMessages
      ? "Message..."
      : "Ask about symptoms, attach photos or reports...";

    topbarTitle.textContent = hasMessages ? conversation.title || "Symptom AI" : "Symptom AI";

    messagesContainer.innerHTML = "";
    if (!hasMessages) return;

    conversation.messages.forEach((msg, index) => {
      const row = document.createElement("div");
      row.className = `message-row ${msg.sender}`;

      if (msg.sender === "bot") {
        const orb = document.createElement("div");
        orb.className = "lix-orb bot-avatar-orb";
        orb.setAttribute("aria-hidden", "true");

        const col = document.createElement("div");
        col.className = "message-col";

        const bubble = document.createElement("div");
        bubble.className = "bubble";
        bubble.appendChild(buildStructuredBotContent(msg.content));

        const actions = document.createElement("div");
        actions.className = "msg-actions";

        const speakBtn = document.createElement("button");
        speakBtn.type = "button";
        speakBtn.className = "msg-action-btn speak-btn";
        speakBtn.append(
          createActionSvg("M11 5L6 9H2v6h4l5 4V5zm4.5 3.5a5 5 0 0 1 0 7"),
          document.createTextNode("Listen")
        );
        speakBtn.addEventListener("click", () => speakText(msg.content, speakBtn));

        const copyBtn = document.createElement("button");
        copyBtn.type = "button";
        copyBtn.className = "msg-action-btn";
        copyBtn.append(
          createActionSvg("M9 9h10v10H9zM5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"),
          document.createTextNode("Copy")
        );
        copyBtn.addEventListener("click", async () => {
          try {
            await navigator.clipboard.writeText(msg.content);
            showToast("Copied response");
          } catch {
            showToast("Copy unavailable");
          }
        });

        actions.append(speakBtn, copyBtn);

        if (index > 0 && conversation.messages[index - 1]?.sender === "user") {
          const prevUserMsg = conversation.messages[index - 1];
          const regenBtn = document.createElement("button");
          regenBtn.type = "button";
          regenBtn.className = "msg-action-btn";
          regenBtn.append(
            createActionSvg("M21 12a9 9 0 1 1-2.64-6.36M21 3v6h-6"),
            document.createTextNode("Regenerate")
          );
          regenBtn.addEventListener("click", () => {
            if (!state.pending) {
              sendToBackend(prevUserMsg.content, prevUserMsg.attachments || []);
            }
          });
          actions.appendChild(regenBtn);
        }

        col.append(bubble, actions);
        row.append(orb, col);
      } else {
        if (msg.isVoice) {
          row.appendChild(createWaveformPill(msg));
        }

        if (msg.attachments && msg.attachments.length) {
          const attWrap = document.createElement("div");
          attWrap.className = "user-attachments";
          msg.attachments.forEach((att) => {
            if (att.type === "image" && att.dataUrl) {
              const img = document.createElement("img");
              img.className = "user-att-thumb";
              img.src = att.dataUrl;
              img.alt = att.name || "Uploaded image";
              attWrap.appendChild(img);
            } else {
              const docBadge = document.createElement("div");
              docBadge.className = "user-att-doc";
              const label = document.createElement("span");
              label.textContent = `📄 ${att.name || "Document"}`;
              docBadge.appendChild(label);
              attWrap.appendChild(docBadge);
            }
          });
          row.appendChild(attWrap);
        }

        if (msg.content) {
          const bubble = document.createElement("div");
          bubble.className = "bubble";
          bubble.textContent = msg.content;
          row.appendChild(bubble);
        }
      }

      messagesContainer.appendChild(row);
    });
  }

  function scrollToBottom() {
    messagesContainer.scrollTop = messagesContainer.scrollHeight;
  }

  function render() {
    renderConversations();
    renderMessages();
    renderAttachmentStrip();
    typingIndicator.hidden = !state.pending;
    sendButton.disabled = state.pending;
    requestAnimationFrame(scrollToBottom);
  }

  function autoResizeInput() {
    messageInput.style.height = "auto";
    messageInput.style.height = `${Math.min(messageInput.scrollHeight, 140)}px`;
  }

  let toastTimer = null;
  function showToast(text) {
    micToast.textContent = text;
    micToast.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      micToast.hidden = true;
    }, 3200);
  }

  // --- WebSocket connection + HTTP /api/chat/ fallback ---
  function setConnectionState(online, label = null) {
    connectionDot.classList.toggle("offline", !online);
    connectionText.textContent = label || (online ? "Connected" : "HTTP Ready");
  }

  function connectSocket() {
    if (state.socket && state.socket.readyState === WebSocket.OPEN) return;

    try {
      const socket = new WebSocket(wsUrl);
      state.socket = socket;

      socket.onopen = () => {
        state.wsConnected = true;
        setConnectionState(true, "Connected");
      };

      socket.onmessage = (event) => {
        const data = JSON.parse(event.data);
        const conversation = getActiveConversation();

        if (!state.pending && conversation && conversation.messages.length === 0) {
          return;
        }

        if (conversation && data.message) {
          appendMessage("bot", data.message, { conversation });
        }
        state.pending = false;
        render();
      };

      socket.onerror = () => {
        state.wsConnected = false;
        setConnectionState(true, "Ready");
        state.pending = false;
        render();
      };

      socket.onclose = () => {
        state.wsConnected = false;
        setConnectionState(true, "Ready");
        clearTimeout(state.reconnectTimer);
        state.reconnectTimer = setTimeout(connectSocket, 4000);
      };
    } catch {
      state.wsConnected = false;
      setConnectionState(true, "Ready");
    }
  }

  async function sendViaHttp(payload, conversation) {
    try {
      const resp = await fetch("/api/chat/", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-CSRFToken": getCookie("csrftoken"),
        },
        body: JSON.stringify(payload),
      });
      const data = await resp.json();
      if (!resp.ok) {
        appendMessage("bot", `⚠️ ${data.error || "Unable to reach assistant."}`, { conversation });
      } else if (data.message) {
        appendMessage("bot", data.message, { conversation });
      }
    } catch {
      appendMessage("bot", "⚠️ Network error contacting server. Please check if the server is running.", {
        conversation,
      });
    } finally {
      state.pending = false;
      render();
    }
  }

  function sendToBackend(text, attachments = []) {
    const conversation = getActiveConversation();
    const payload = {
      message: text,
      provider: state.provider,
      geminiApiKey: state.geminiApiKey,
      attachments: attachments.map((att) => ({
        type: att.type,
        name: att.name,
        mimeType: att.mimeType,
        dataUrl: att.dataUrl,
        text: att.text,
        base64: att.base64,
      })),
    };

    state.pending = true;
    render();

    if (state.socket && state.socket.readyState === WebSocket.OPEN) {
      try {
        state.socket.send(JSON.stringify(payload));
        return;
      } catch {
        // Fall through to HTTP fallback
      }
    }

    sendViaHttp(payload, conversation);
  }

  function handleSendMessage(customText = null, voiceMeta = null) {
    const text = (customText !== null ? customText : messageInput.value).trim();
    const attachments = customText === null ? [...state.pendingAttachments] : [];

    if ((!text && attachments.length === 0) || state.pending) return;

    appendMessage("user", text, {
      ...(voiceMeta || {}),
      attachments,
    });

    if (customText === null) {
      messageInput.value = "";
      autoResizeInput();
      state.pendingAttachments = [];
      renderAttachmentStrip();
    }

    sendToBackend(text, attachments);
  }

  // --- Microphone, SpeechRecognition & Web Audio Orb Visualizer ---
  const SpeechRecognitionCtor =
    window.SpeechRecognition || window.webkitSpeechRecognition || null;

  let recognition = null;
  let mediaStream = null;
  let audioCtx = null;
  let analyser = null;
  let visualizerRaf = null;
  let mediaRecorder = null;
  let audioChunks = [];

  function stopVisualizer() {
    if (visualizerRaf) {
      cancelAnimationFrame(visualizerRaf);
      visualizerRaf = null;
    }
    voiceOrb.style.setProperty("--voice-level", "0");
    if (audioCtx) {
      audioCtx.close().catch(() => {});
      audioCtx = null;
      analyser = null;
    }
    if (mediaStream) {
      mediaStream.getTracks().forEach((track) => track.stop());
      mediaStream = null;
    }
  }

  function startVisualizerLoop() {
    if (!analyser) return;
    const data = new Uint8Array(analyser.frequencyBinCount);
    const tick = () => {
      if (!state.listening || !analyser) return;
      analyser.getByteFrequencyData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i += 1) {
        sum += data[i];
      }
      const avg = sum / (data.length * 255);
      const level = Math.min(1, avg * 2.6);
      voiceOrb.style.setProperty("--voice-level", level.toFixed(3));
      visualizerRaf = requestAnimationFrame(tick);
    };
    visualizerRaf = requestAnimationFrame(tick);
  }

  async function setupMicAudio() {
    if (!navigator.mediaDevices?.getUserMedia) return null;
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    mediaStream = stream;

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx) {
      audioCtx = new AudioCtx();
      const source = audioCtx.createMediaStreamSource(stream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 64;
      source.connect(analyser);
      startVisualizerLoop();
    }

    audioChunks = [];
    if (typeof MediaRecorder !== "undefined") {
      try {
        mediaRecorder = new MediaRecorder(stream);
        mediaRecorder.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) audioChunks.push(e.data);
        };
        mediaRecorder.start();
      } catch {
        mediaRecorder = null;
      }
    }
    return stream;
  }

  function finalizeRecordingBlob() {
    return new Promise((resolve) => {
      if (!mediaRecorder || mediaRecorder.state === "inactive") {
        resolve(null);
        return;
      }
      mediaRecorder.onstop = () => {
        if (!audioChunks.length) {
          resolve(null);
          return;
        }
        const blob = new Blob(audioChunks, { type: mediaRecorder.mimeType || "audio/webm" });
        resolve(URL.createObjectURL(blob));
      };
      try {
        mediaRecorder.stop();
      } catch {
        resolve(null);
      }
    });
  }

  function updateListeningUI() {
    micInlineBtn.classList.toggle("is-listening", state.listening && state.listeningMode === "inline");
    micInlineBtn.setAttribute("aria-pressed", String(state.listening && state.listeningMode === "inline"));
    voiceMicRing.classList.toggle("is-listening", state.listening && state.listeningMode === "overlay");
    voiceMicBtn.setAttribute("aria-pressed", String(state.listening));

    if (state.voiceModeOpen) {
      voiceSubtitle.textContent = state.listening
        ? "Listening... speak clearly"
        : "Tap the orb or mic to start speaking";
    }
  }

  async function startListening(mode) {
    if (state.listening) {
      await stopListening(false);
    }

    state.listeningMode = mode;
    state.listening = true;
    state.voiceStartAt = Date.now();
    if (mode === "overlay") {
      state.finalTranscript = "";
      state.interimTranscript = "";
      voiceTranscriptFinal.textContent = "";
      voiceTranscriptInterim.textContent = "Listening for your symptoms...";
    }
    updateListeningUI();

    try {
      await setupMicAudio();
    } catch {
      state.listening = false;
      state.listeningMode = null;
      updateListeningUI();
      showToast("Microphone access denied or unavailable.");
      if (mode === "overlay") {
        voiceTranscriptInterim.textContent = "Please allow microphone permission in your browser.";
      }
      return;
    }

    if (!SpeechRecognitionCtor) {
      showToast("Speech-to-text requires Chrome, Edge, or Safari.");
      if (mode === "overlay") {
        voiceTranscriptInterim.textContent =
          "Live speech transcription is not supported in this browser; please type your symptoms.";
      }
      return;
    }

    recognition = new SpeechRecognitionCtor();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = navigator.language || "en-US";

    const baseInputValue = mode === "inline" ? messageInput.value.trim() : "";

    recognition.onresult = (event) => {
      let finalChunk = "";
      let interimChunk = "";
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const res = event.results[i];
        if (res.isFinal) {
          finalChunk += `${res[0].transcript} `;
        } else {
          interimChunk += res[0].transcript;
        }
      }

      if (finalChunk) {
        state.finalTranscript = `${state.finalTranscript} ${finalChunk}`.trim();
      }
      state.interimTranscript = interimChunk.trim();

      if (mode === "overlay") {
        voiceTranscriptFinal.textContent = state.finalTranscript
          ? `${state.finalTranscript} `
          : "";
        voiceTranscriptInterim.textContent = state.interimTranscript;
      } else {
        const combined = [baseInputValue, state.finalTranscript, state.interimTranscript]
          .filter(Boolean)
          .join(" ");
        messageInput.value = combined;
        autoResizeInput();
      }
    };

    recognition.onerror = (event) => {
      if (event.error !== "aborted" && event.error !== "no-speech") {
        showToast(`Microphone error: ${event.error}`);
      }
    };

    recognition.onend = () => {
      if (state.listening) {
        try {
          recognition.start();
        } catch {
          // Ignore already-started errors
        }
      }
    };

    try {
      recognition.start();
    } catch {
      showToast("Could not start voice recognition.");
    }
  }

  async function stopListening(sendAfterStop = false) {
    state.listening = false;
    const durationSec = Math.max(1, Math.round((Date.now() - state.voiceStartAt) / 1000));

    if (recognition) {
      const rec = recognition;
      recognition = null;
      rec.onend = null;
      try {
        rec.stop();
      } catch {
        // Ignore stop errors
      }
    }

    const audioUrl = await finalizeRecordingBlob();
    stopVisualizer();
    updateListeningUI();

    const transcript = `${state.finalTranscript} ${state.interimTranscript}`.trim();
    if (sendAfterStop && transcript) {
      closeVoiceMode(false);
      handleSendMessage(transcript, {
        isVoice: true,
        durationSec,
        audioUrl,
      });
    }
  }

  function openVoiceMode() {
    state.voiceModeOpen = true;
    voiceModeOverlay.hidden = false;
    topbarTitle.textContent = "Speaking to Symptom AI";
    startListening("overlay");
  }

  async function closeVoiceMode(cancelAudio = true) {
    if (state.listening) {
      await stopListening(false);
    } else if (cancelAudio) {
      stopVisualizer();
    }
    state.voiceModeOpen = false;
    voiceModeOverlay.hidden = true;
    renderMessages();
  }

  // --- Event listeners ---
  composerCard.addEventListener("submit", (e) => {
    e.preventDefault();
    if (state.listening && state.listeningMode === "inline") {
      stopListening(false);
    }
    handleSendMessage();
  });

  messageInput.addEventListener("input", autoResizeInput);
  messageInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (state.listening && state.listeningMode === "inline") {
        stopListening(false);
      }
      handleSendMessage();
    }
  });

  micInlineBtn.addEventListener("click", () => {
    if (state.listening && state.listeningMode === "inline") {
      stopListening(false);
    } else {
      state.finalTranscript = "";
      state.interimTranscript = "";
      startListening("inline");
    }
  });

  voiceModeOpenBtn.addEventListener("click", openVoiceMode);
  if (voiceModeToolbarBtn) {
    voiceModeToolbarBtn.addEventListener("click", openVoiceMode);
  }
  voiceOrbBtn.addEventListener("click", () => {
    if (state.listening) {
      stopListening(true);
    } else {
      startListening("overlay");
    }
  });
  voiceMicBtn.addEventListener("click", () => {
    if (state.listening) {
      stopListening(true);
    } else {
      startListening("overlay");
    }
  });
  voiceSendBtn.addEventListener("click", () => {
    stopListening(true);
  });
  voiceCloseBtn.addEventListener("click", () => {
    closeVoiceMode(true);
  });

  document.querySelectorAll(".symptom-chip").forEach((chip) => {
    chip.addEventListener("click", () => {
      const text = chip.dataset.symptom || chip.textContent;
      messageInput.value = messageInput.value.trim()
        ? `${messageInput.value.trim()}, ${text}`
        : `I am experiencing ${text}`;
      autoResizeInput();
      messageInput.focus();
      symptomChipsBar.hidden = true;
    });
  });

  document.querySelectorAll(".prompt-pill").forEach((pill) => {
    pill.addEventListener("click", () => {
      const action = pill.dataset.action;
      if (action === "voice") {
        openVoiceMode();
        return;
      }
      const prompt = pill.dataset.prompt || "";
      if (prompt) {
        handleSendMessage(prompt);
      }
    });
  });

  function startNewChat() {
    const conv = createConversation();
    state.conversations.unshift(conv);
    state.activeConversationId = conv.id;
    state.pendingAttachments = [];
    saveConversations();
    render();
    closeDrawer();
    messageInput.focus();
  }

  newChatBtn.addEventListener("click", startNewChat);
  topbarActionBtn.addEventListener("click", startNewChat);
  searchInput.addEventListener("input", renderConversations);

  loadProviderSettings();
  loadConversations();
  connectSocket();
})();

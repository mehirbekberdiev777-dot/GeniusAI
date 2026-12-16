
"use strict";

// ============================================================
// GENIUSAI SERVER
// Express + Gemini + Cloudflare Image Generation
// Authentication + Chat History + File Support
// ============================================================

const express = require("express");
const cors = require("cors");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

// ============================================================
// 1. APPLICATION CONFIGURATION
// ============================================================

const app = express();

const PORT = process.env.PORT || 3000;

const GEMINI_API_KEY = process.env.GEMINI_API_KEY || "";
const GEMINI_MODEL =
  process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";

const CLOUDFLARE_IMAGE_URL =
  process.env.CLOUDFLARE_IMAGE_URL || "";

const DATA_DIR = process.env.DATA_DIR || __dirname;

const USERS_FILE = path.join(DATA_DIR, "geniusai-users.json");
const CHATS_FILE = path.join(DATA_DIR, "geniusai-chats.json");
const SESSIONS_FILE = path.join(DATA_DIR, "geniusai-sessions.json");

const MAX_MESSAGE_LENGTH = 20000;
const MAX_HISTORY_ITEMS = 20;
const MAX_FILE_SIZE = 15 * 1024 * 1024;
const SESSION_DURATION = 30 * 24 * 60 * 60 * 1000;

// ============================================================
// 2. MIDDLEWARE
// ============================================================

app.disable("x-powered-by");

app.use(cors({
  origin: true,
  methods: ["GET", "POST", "PUT", "DELETE", "OPTIONS"],
  allowedHeaders: [
    "Content-Type",
    "Authorization"
  ]
}));

app.use(express.json({
  limit: "25mb"
}));

app.use(express.urlencoded({
  extended: true,
  limit: "25mb"
}));

app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "SAMEORIGIN");
  res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
  next();
});

// ============================================================
// 3. DATABASE
// ============================================================

function readDatabase(file, fallback) {
  try {
    if (!fs.existsSync(file)) {
      return fallback;
    }

    const content = fs.readFileSync(file, "utf8");
    const parsed = JSON.parse(content);

    return parsed;
  } catch (error) {
    console.error("Database read error:", error.message);
    return fallback;
  }
}

function writeDatabase(file, data) {
  try {
    fs.mkdirSync(DATA_DIR, {
      recursive: true
    });

    const temporaryFile = file + ".tmp";

    fs.writeFileSync(
      temporaryFile,
      JSON.stringify(data, null, 2),
      { mode: 0o600 }
    );

    fs.renameSync(temporaryFile, file);

    return true;
  } catch (error) {
    console.error("Database write error:", error.message);
    return false;
  }
}

let users = readDatabase(USERS_FILE, []);
let chats = readDatabase(CHATS_FILE, {});
let sessions = readDatabase(SESSIONS_FILE, {});

if (!Array.isArray(users)) users = [];
if (!chats || typeof chats !== "object") chats = {};
if (!sessions || typeof sessions !== "object") sessions = {};

function saveUsers() {
  return writeDatabase(USERS_FILE, users);
}

function saveChats() {
  return writeDatabase(CHATS_FILE, chats);
}

function saveSessions() {
  return writeDatabase(SESSIONS_FILE, sessions);
}

// ============================================================
// 4. GENERAL HELPERS
// ============================================================

function createId() {
  return crypto.randomUUID();
}

function cleanText(value, max = MAX_MESSAGE_LENGTH) {
  return String(value || "")
    .trim()
    .slice(0, max);
}

function createError(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function getPublicUser(user) {
  return {
    id: user.id,
    username: user.username,
    createdAt: user.createdAt
  };
}

function timingSafeStringCompare(a, b) {
  const first = Buffer.from(String(a));
  const second = Buffer.from(String(b));

  if (first.length !== second.length) {
    return false;
  }

  return crypto.timingSafeEqual(first, second);
}

// ============================================================
// 5. PASSWORD SECURITY
// ============================================================

function hashPassword(password, salt) {
  return crypto
    .scryptSync(password, salt, 64)
    .toString("hex");
}

function verifyPassword(password, user) {
  const actual = hashPassword(password, user.salt);

  return timingSafeStringCompare(
    actual,
    user.passwordHash
  );
}

// ============================================================
// 6. SESSION SYSTEM
// ============================================================

function createSession(userId) {
  const token = crypto.randomBytes(32).toString("hex");

  sessions[token] = {
    userId,
    createdAt: Date.now(),
    expiresAt: Date.now() + SESSION_DURATION
  };

  saveSessions();

  return token;
}

function removeSession(token) {
  if (!sessions[token]) return false;

  delete sessions[token];
  saveSessions();

  return true;
}

function getSession(token) {
  const session = sessions[token];

  if (!session) return null;

  if (session.expiresAt < Date.now()) {
    delete sessions[token];
    saveSessions();
    return null;
  }

  return session;
}

function auth(req, res, next) {
  const authorization = req.headers.authorization || "";

  const token = authorization.replace(/^Bearer\s+/i, "");

  if (!token) {
    return res.status(401).json({
      error: "Необходим вход в аккаунт."
    });
  }

  const session = getSession(token);

  if (!session) {
    return res.status(401).json({
      error: "Сессия закончилась. Войди снова."
    });
  }

  const user = users.find(
    item => item.id === session.userId
  );

  if (!user) {
    removeSession(token);

    return res.status(401).json({
      error: "Пользователь не найден."
    });
  }

  req.user = user;
  req.token = token;

  next();
}

// ============================================================
// 7. SERVER STATUS
// ============================================================

app.get("/", (req, res) => {
  const indexPath = path.join(__dirname, "index.html");

  if (fs.existsSync(indexPath)) {
    return res.sendFile(indexPath);
  }

  return res.json({
    name: "GeniusAI",
    status: "online",
    message: "GeniusAI server is running."
  });
});

app.get("/api/health", (req, res) => {
  res.json({
    name: "GeniusAI",
    status: "online",
    chatConfigured: Boolean(GEMINI_API_KEY),
    imageConfigured: Boolean(CLOUDFLARE_IMAGE_URL),
    accounts: true,
    model: GEMINI_MODEL,
    uptime: Math.floor(process.uptime()),
    timestamp: new Date().toISOString()
  });
});

app.get("/api/status", (req, res) => {
  res.json({
    status: "online",
    server: "GeniusAI",
    version: "2.0.0",
    features: {
      chat: Boolean(GEMINI_API_KEY),
      imageGeneration: Boolean(CLOUDFLARE_IMAGE_URL),
      accounts: true,
      chatHistory: true,
      imageAnalysis: true,
      fileText: true,
      voice: "browser"
    }
  });
});

// ============================================================
// 8. REGISTRATION
// ============================================================

app.post("/api/register", (req, res) => {
  try {
    const username = cleanText(req.body.username, 24);
    const password = String(req.body.password || "");

    if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) {
      return res.status(400).json({
        error: "Имя должно содержать 3–24 символа."
      });
    }

    if (password.length < 8 || password.length > 128) {
      return res.status(400).json({
        error: "Пароль должен содержать от 8 до 128 символов."
      });
    }

    const exists = users.some(
      user => user.username.toLowerCase() === username.toLowerCase()
    );

    if (exists) {
      return res.status(409).json({
        error: "Это имя уже занято."
      });
    }

    const salt = crypto.randomBytes(16).toString("hex");

    const user = {
      id: createId(),
      username,
      salt,
      passwordHash: hashPassword(password, salt),
      createdAt: new Date().toISOString()
    };

    users.push(user);

    if (!saveUsers()) {
      users = users.filter(item => item.id !== user.id);

      return res.status(500).json({
        error: "Не удалось сохранить аккаунт."
      });
    }

    const token = createSession(user.id);

    res.json({
      success: true,
      token,
      user: getPublicUser(user)
    });

  } catch (error) {
    console.error("Registration error:", error);

    res.status(500).json({
      error: "Ошибка регистрации."
    });
  }
});

// ============================================================
// 9. LOGIN
// ============================================================

app.post("/api/login", (req, res) => {
  try {
    const username = cleanText(req.body.username, 24);
    const password = String(req.body.password || "");

    const user = users.find(
      item => item.username.toLowerCase() === username.toLowerCase()
    );

    if (!user || !verifyPassword(password, user)) {
      return res.status(401).json({
        error: "Неверное имя или пароль."
      });
    }

    const token = createSession(user.id);

    res.json({
      success: true,
      token,
      user: getPublicUser(user)
    });

  } catch (error) {
    console.error("Login error:", error);

    res.status(500).json({
      error: "Ошибка входа."
    });
  }
});

// ============================================================
// 10. CURRENT USER
// ============================================================

app.get("/api/me", auth, (req, res) => {
  res.json({
    success: true,
    user: getPublicUser(req.user)
  });
});

// ============================================================
// 11. LOGOUT
// ============================================================

app.post("/api/logout", auth, (req, res) => {
  removeSession(req.token);

  res.json({
    success: true,
    message: "Выход выполнен."
  });
});

// ============================================================
// 12. GEMINI REQUEST
// ============================================================

async function callGemini(contents, options = {}) {
  if (!GEMINI_API_KEY) {
    throw createError(
      "На сервере не настроен GEMINI_API_KEY.",
      503
    );
  }

  const url =
    "https://generativelanguage.googleapis.com/v1beta/models/" +
    encodeURIComponent(GEMINI_MODEL) +
    ":generateContent?key=" +
    encodeURIComponent(GEMINI_API_KEY);

  const body = {
    contents,

    generationConfig: {
      temperature: options.temperature ?? 0.7,
      maxOutputTokens: options.maxOutputTokens ?? 2048,
      topP: 0.95
    },

    systemInstruction: {
      parts: [{
        text:
          "Ты GeniusAI — полезный, точный и дружелюбный ИИ-помощник. " +
          "Отвечай на языке пользователя. Объясняй понятно. " +
          "Если не знаешь ответ, честно скажи об этом. " +
          "Не выдумывай факты."
      }]
    }
  };

  const response = await fetch(url, {
    method: "POST",

    headers: {
      "Content-Type": "application/json"
    },

    body: JSON.stringify(body),

    signal: AbortSignal.timeout(90000)
  });

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    console.error("Gemini error:", response.status, data);

    if (response.status === 429) {
      throw createError(
        "Лимит Gemini исчерпан. Попробуй позже.",
        429
      );
    }

    if (response.status === 503) {
      throw createError(
        "Gemini временно перегружен.",
        503
      );
    }

    throw createError(
      data.error?.message || "Ошибка Gemini API.",
      response.status
    );
  }

  const candidate = data.candidates?.[0];

  if (!candidate) {
    throw createError(
      "Gemini не вернул ответ.",
      502
    );
  }

  const reply = candidate.content?.parts
    ?.map(part => part.text || "")
    .join("")
    .trim();

  if (!reply) {
    throw createError(
      "Пустой ответ от Gemini.",
      502
    );
  }

  return {
    reply,
    model: GEMINI_MODEL,
    usage: data.usageMetadata || null
  };
}

// ============================================================
// 13. HISTORY CONVERTER
// ============================================================

function convertHistory(history) {
  if (!Array.isArray(history)) return [];

  return history
    .slice(-MAX_HISTORY_ITEMS)
    .map(item => {
      if (!item || !item.content) return null;

      const role =
        item.role === "assistant" ||
        item.role === "model"
          ? "model"
          : "user";

      return {
        role,
        parts: [{
          text: cleanText(item.content, 8000)
        }]
      };
    })
    .filter(Boolean);
}

// ============================================================
// 14. IMAGE VALIDATION
// ============================================================

function parseImageData(image) {
  if (!image || typeof image !== "string") {
    return null;
  }

  const match = image.match(
    /^data:(image\/(?:png|jpeg|jpg|webp|gif));base64,([a-zA-Z0-9+/=\r\n]+)$/i
  );

  if (!match) {
    throw createError(
      "Неподдерживаемый формат изображения."
    );
  }

  const mimeType = match[1].toLowerCase();
  const base64 = match[2].replace(/\s/g, "");

  const buffer = Buffer.from(base64, "base64");

  if (!buffer.length || buffer.length > MAX_FILE_SIZE) {
    throw createError(
      "Изображение слишком большое."
    );
  }

  return {
    mimeType,
    data: buffer.toString("base64")
  };
}

// ============================================================
// 15. CHAT API
// ============================================================

app.post("/api/chat", auth, async (req, res) => {
  try {
    const message = cleanText(req.body.message);
    const history = convertHistory(req.body.history);

    const image = parseImageData(req.body.image);

    const attachments = Array.isArray(req.body.attachments)
      ? req.body.attachments.slice(0, 5)
      : [];

    if (!message && !image && attachments.length === 0) {
      return res.status(400).json({
        error: "Напиши сообщение или прикрепи файл."
      });
    }

    const parts = [];

    if (message) {
      parts.push({
        text: message
      });
    }

    if (image) {
      parts.push({
        inline_data: {
          mime_type: image.mimeType,
          data: image.data
        }
      });
    }

    for (const attachment of attachments) {
      if (!attachment || typeof attachment !== "object") {
        continue;
      }

      const name = cleanText(attachment.name, 150);
      const content = cleanText(attachment.content, 15000);

      if (!content) continue;

      parts.push({
        text:
          "\n\nСодержимое файла " +
          name +
          ":\n" +
          content
      });
    }

    const contents = [
      ...history,
      {
        role: "user",
        parts
      }
    ];

    const result = await callGemini(contents);

    res.json({
      success: true,
      reply: result.reply,
      model: result.model,
      usage: result.usage
    });

  } catch (error) {
    console.error("Chat error:", error);

    res.status(error.status || 500).json({
      error: error.message || "Ошибка чата."
    });
  }
});

// ============================================================
// 16. IMAGE GENERATION
// ============================================================

app.post("/api/generate-image", auth, async (req, res) => {
  try {
    if (!CLOUDFLARE_IMAGE_URL) {
      return res.status(503).json({
        error: "Не настроен CLOUDFLARE_IMAGE_URL."
      });
    }

    const prompt = cleanText(req.body.prompt, 3000);

    if (!prompt) {
      return res.status(400).json({
        error: "Напиши описание изображения."
      });
    }

    const response = await fetch(CLOUDFLARE_IMAGE_URL, {
      method: "POST",

      headers: {
        "Content-Type": "application/json"
      },

      body: JSON.stringify({
        prompt
      }),

      signal: AbortSignal.timeout(120000)
    });

    const contentType =
      response.headers.get("content-type") || "";

    if (!response.ok) {
      const detail = await response.text();

      console.error(
        "Cloudflare error:",
        response.status,
        detail
      );

      return res.status(response.status).json({
        error: "Не удалось создать изображение."
      });
    }

    if (contentType.startsWith("image/")) {
      const buffer = Buffer.from(
        await response.arrayBuffer()
      );

      const image =
        "data:" +
        contentType +
        ";base64," +
        buffer.toString("base64");

      return res.json({
        success: true,
        image
      });
    }

    if (contentType.includes("application/json")) {
      const data = await response.json();

      return res.json({
        success: true,
        ...data
      });
    }

    return res.status(502).json({
      error: "Cloudflare вернул неизвестный формат."
    });

  } catch (error) {
    console.error("Image generation error:", error);

    res.status(error.status || 500).json({
      error: error.message || "Ошибка генерации изображения."
    });
  }
});

// ============================================================
// 17. CHAT HISTORY - GET
// ============================================================

app.get("/api/chats", auth, (req, res) => {
  const userChats = chats[req.user.id] || [];

  res.json({
    success: true,
    chats: userChats
  });
});

// ============================================================
// 18. CHAT HISTORY - SAVE
// ============================================================

app.post("/api/chats", auth, (req, res) => {
  try {
    const title = cleanText(req.body.title, 150);
    const messages = Array.isArray(req.body.messages)
      ? req.body.messages.slice(-100)
      : [];

    if (!title) {
      return res.status(400).json({
        error: "Название чата не указано."
      });
    }

    if (!chats[req.user.id]) {
      chats[req.user.id] = [];
    }

    const chat = {
      id: req.body.id || createId(),
      title,
      messages,
      updatedAt: new Date().toISOString()
    };

    const index = chats[req.user.id].findIndex(
      item => item.id === chat.id
    );

    if (index >= 0) {
      chats[req.user.id][index] = chat;
    } else {
      chats[req.user.id].unshift(chat);
    }

    chats[req.user.id] =
      chats[req.user.id].slice(0, 100);

    if (!saveChats()) {
      return res.status(500).json({
        error: "Не удалось сохранить историю."
      });
    }

    res.json({
      success: true,
      chat
    });

  } catch (error) {
    console.error("Save chat error:", error);

    res.status(500).json({
      error: "Ошибка сохранения чата."
    });
  }
});

// ============================================================
// 19. CHAT HISTORY - DELETE
// ============================================================

app.delete("/api/chats/:id", auth, (req, res) => {
  const userChats = chats[req.user.id] || [];

  chats[req.user.id] = userChats.filter(
    chat => chat.id !== req.params.id
  );

  saveChats();

  res.json({
    success: true
  });
});

// ============================================================
// 20. DELETE ALL CHATS
// ============================================================

app.delete("/api/chats", auth, (req, res) => {
  chats[req.user.id] = [];

  saveChats();

  res.json({
    success: true,
    message: "История удалена."
  });
});

// ============================================================
// 21. TEXT FILE API
// ============================================================

app.post("/api/read-text", auth, (req, res) => {
  try {
    const name = cleanText(req.body.name, 150);
    const content = String(req.body.content || "");

    if (!content) {
      return res.status(400).json({
        error: "Файл пуст."
      });
    }

    if (Buffer.byteLength(content, "utf8") > MAX_FILE_SIZE) {
      return res.status(413).json({
        error: "Файл слишком большой."
      });
    }

    res.json({
      success: true,
      file: {
        name,
        content: content.slice(0, 15000),
        characters: content.length
      }
    });

  } catch (error) {
    res.status(500).json({
      error: "Не удалось обработать файл."
    });
  }
});

// ============================================================
// 22. SERVER INFORMATION
// ============================================================

app.get("/api/info", (req, res) => {
  res.json({
    name: "GeniusAI",
    version: "2.0.0",
    platform: "Node.js",
    framework: "Express",
    aiProvider: "Google Gemini",
    imageProvider: "Cloudflare Workers AI",
    model: GEMINI_MODEL,
    features: [
      "AI Chat",
      "Conversation History",
      "Image Analysis",
      "Image Generation",
      "User Registration",
      "User Login",
      "User Sessions",
      "Text Attachments",
      "Chat Storage",
      "Voice Support Through Browser"
    ]
  });
});

// ============================================================
// 23. 404 HANDLER
// ============================================================

app.use((req, res) => {
  res.status(404).json({
    success: false,
    error: "Такой API-маршрут не найден.",
    path: req.path
  });
});

// ============================================================
// 24. GLOBAL ERROR HANDLER
// ============================================================

app.use((error, req, res, next) => {
  console.error("Server error:", error);

  if (res.headersSent) {
    return next(error);
  }

  res.status(error.status || 500).json({
    success: false,
    error: error.message || "Внутренняя ошибка сервера."
  });
});

// ============================================================
// 25. START SERVER
// ============================================================

app.listen(PORT, "0.0.0.0", () => {
  console.log("");
  console.log("================================");
  console.log("       GENIUSAI ONLINE");
  console.log("================================");
  console.log("Port:", PORT);
  console.log("Chat:", Boolean(GEMINI_API_KEY));
  console.log("Image:", Boolean(CLOUDFLARE_IMAGE_URL));
  console.log("Model:", GEMINI_MODEL);
  console.log("Users:", users.length);
  console.log("================================");
  console.log("");
});

// ============================================================
// END OF GENIUSAI SERVER
// ============================================================

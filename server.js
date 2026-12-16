"use strict";

const express = require("express");
const cors = require("cors");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const app = express();

// =============================================
// 1. CONFIGURATION
// =============================================

const PORT = process.env.PORT || 3000;

const OPENROUTER_API_KEY =
  process.env.OPENROUTER_API_KEY || "";

const OPENROUTER_MODEL =
  process.env.OPENROUTER_MODEL ||
  "google/gemini-2.0-flash-001";

const GEMINI_API_KEY =
  process.env.GEMINI_API_KEY || "";

const GEMINI_MODEL =
  process.env.GEMINI_MODEL ||
  "gemini-3.5-flash-lite";

const CLOUDFLARE_IMAGE_URL =
  process.env.CLOUDFLARE_IMAGE_URL || "";

const DATA_DIR =
  process.env.DATA_DIR || __dirname;

const USERS_FILE =
  path.join(DATA_DIR, "geniusai-users.json");

const CHATS_FILE =
  path.join(DATA_DIR, "geniusai-chats.json");

const SESSION_DURATION =
  30 * 24 * 60 * 60 * 1000;

// =============================================
// 2. APPLICATION SETTINGS
// =============================================

app.disable("x-powered-by");

app.set("trust proxy", 1);

app.use(cors({
  origin: true,
  methods: ["GET", "POST", "PUT", "DELETE"],
  allowedHeaders: [
    "Content-Type",
    "Authorization"
  ]
}));

app.use(express.json({
  limit: "20mb"
}));

app.use(express.urlencoded({
  extended: true,
  limit: "2mb"
}));

// =============================================
// 3. DATABASE STORAGE
// =============================================

let users = [];
let chats = [];

function loadJSON(file, fallback) {
  try {
    if (!fs.existsSync(file)) {
      return fallback;
    }

    const data = JSON.parse(
      fs.readFileSync(file, "utf8")
    );

    return data;

  } catch (error) {
    console.error(
      "Database read error:",
      error.message
    );

    return fallback;
  }
}

function saveJSON(file, data) {
  fs.mkdirSync(DATA_DIR, {
    recursive: true
  });

  const temporaryFile = file + ".tmp";

  fs.writeFileSync(
    temporaryFile,
    JSON.stringify(data, null, 2),
    {
      encoding: "utf8",
      mode: 0o600
    }
  );

  fs.renameSync(
    temporaryFile,
    file
  );
}

users = loadJSON(
  USERS_FILE,
  []
);

chats = loadJSON(
  CHATS_FILE,
  []
);

if (!Array.isArray(users)) {
  users = [];
}

if (!Array.isArray(chats)) {
  chats = [];
}

// =============================================
// 4. DATABASE HELPERS
// =============================================

function saveUsers() {
  saveJSON(
    USERS_FILE,
    users
  );
}

function saveChats() {
  saveJSON(
    CHATS_FILE,
    chats
  );
}

function findUserById(id) {
  return users.find(
    user => user.id === id
  );
}

function findUserByUsername(username) {
  return users.find(
    user =>
      user.username.toLowerCase() ===
      username.toLowerCase()
  );
}

function createId() {
  return crypto.randomUUID();
}

// =============================================
// 5. PASSWORD SECURITY
// =============================================

function createSalt() {
  return crypto
    .randomBytes(32)
    .toString("hex");
}

function hashPassword(password, salt) {
  return crypto
    .scryptSync(password, salt, 64)
    .toString("hex");
}

function verifyPassword(
  password,
  salt,
  expectedHash
) {
  const actual = Buffer.from(
    hashPassword(password, salt),
    "hex"
  );

  const expected = Buffer.from(
    expectedHash,
    "hex"
  );

  return (
    actual.length === expected.length &&
    crypto.timingSafeEqual(
      actual,
      expected
    )
  );
}

// =============================================
// 6. USER PUBLIC DATA
// =============================================

function publicUser(user) {
  return {
    id: user.id,
    username: user.username,
    createdAt: user.createdAt
  };
}

// =============================================
// 7. SESSION MANAGEMENT
// =============================================

const sessions = new Map();

function createSession(userId) {
  const token = crypto
    .randomBytes(48)
    .toString("hex");

  sessions.set(token, {
    userId,
    createdAt: Date.now(),
    expiresAt:
      Date.now() + SESSION_DURATION
  });

  return token;
}

function deleteSession(token) {
  sessions.delete(token);
}

function cleanupSessions() {
  const now = Date.now();

  for (const [token, session] of sessions) {
    if (session.expiresAt < now) {
      sessions.delete(token);
    }
  }
}

// =============================================
// 8. AUTHENTICATION MIDDLEWARE
// =============================================

function auth(req, res, next) {
  const authorization =
    req.headers.authorization || "";

  const token = authorization.replace(
    /^Bearer\s+/i,
    ""
  );

  if (!token) {
    return res.status(401).json({
      success: false,
      error: "Необходимо войти в аккаунт."
    });
  }

  const session = sessions.get(token);

  if (!session) {
    return res.status(401).json({
      success: false,
      error: "Сессия недействительна."
    });
  }

  if (session.expiresAt < Date.now()) {
    deleteSession(token);

    return res.status(401).json({
      success: false,
      error: "Сессия истекла. Войди снова."
    });
  }

  const user = findUserById(
    session.userId
  );

  if (!user) {
    deleteSession(token);

    return res.status(401).json({
      success: false,
      error: "Пользователь не найден."
    });
  }

  req.user = user;
  req.token = token;

  next();
}

// =============================================
// 9. RATE LIMITING
// =============================================

const rateLimits = new Map();

function rateLimit(
  name,
  maximum,
  duration
) {
  return (req, res, next) => {
    const ip =
      req.ip ||
      req.socket.remoteAddress ||
      "unknown";

    const key = name + ":" + ip;

    const now = Date.now();

    let entry = rateLimits.get(key);

    if (
      !entry ||
      now >= entry.resetAt
    ) {
      entry = {
        count: 0,
        resetAt: now + duration
      };
    }

    entry.count++;

    rateLimits.set(
      key,
      entry
    );

    res.setHeader(
      "RateLimit-Limit",
      maximum
    );

    res.setHeader(
      "RateLimit-Remaining",
      Math.max(
        0,
        maximum - entry.count
      )
    );

    if (entry.count > maximum) {
      return res.status(429).json({
        success: false,
        error:
          "Слишком много запросов. Попробуй позже."
      });
    }

    next();
  };
}

// =============================================
// 10. INPUT VALIDATION
// =============================================

function cleanText(value, maximum = 12000) {
  if (typeof value !== "string") {
    return "";
  }

  return value
    .trim()
    .slice(0, maximum);
}

function validUsername(username) {
  return /^[a-zA-Z0-9_]{3,24}$/.test(
    username
  );
}

function validPassword(password) {
  return (
    typeof password === "string" &&
    password.length >= 8 &&
    password.length <= 128
  );
}

// =============================================
// 11. WEBSITE ROUTES
// =============================================

app.get("/", (req, res) => {
  const index = path.join(
    __dirname,
    "index.html"
  );

  if (fs.existsSync(index)) {
    return res.sendFile(index);
  }

  res.json({
    name: "GeniusAI",
    status: "online"
  });
});

app.get(
  "/geniusai-logo.png",
  (req, res) => {
    const logo = path.join(
      __dirname,
      "geniusai-logo.png"
    );

    if (!fs.existsSync(logo)) {
      return res.status(404).end();
    }

    res.sendFile(logo);
  }
);

// =============================================
// 11.1 PWA FILES
// =============================================

app.get("/manifest.json", (req, res) => {
  res.set("Cache-Control", "no-cache");
  res.type("application/manifest+json");

  res.sendFile(
    path.join(__dirname, "manifest.json"),
    error => {
      if (error && !res.headersSent) {
        res.status(404).end();
      }
    }
  );
});

app.get("/service-worker.js", (req, res) => {
  res.set("Cache-Control", "no-cache");
  res.set("Service-Worker-Allowed", "/");
  res.type("application/javascript");

  res.sendFile(
    path.join(__dirname, "service-worker.js"),
    error => {
      if (error && !res.headersSent) {
        res.status(404).end();
      }
    }
  );
});

// =============================================
// 12. HEALTH CHECK
// =============================================

app.get("/api/health", (req, res) => {
  res.json({
    name: "GeniusAI",
    status: "online",

    chatConfigured: Boolean(
      OPENROUTER_API_KEY ||
      GEMINI_API_KEY
    ),

    imageConfigured: Boolean(
      CLOUDFLARE_IMAGE_URL
    ),

    accounts: true,

    primaryAI: OPENROUTER_API_KEY
      ? "OpenRouter"
      : null,

    fallbackAI: GEMINI_API_KEY
      ? "Gemini"
      : null,

    model: OPENROUTER_API_KEY
      ? OPENROUTER_MODEL
      : GEMINI_MODEL,

    uptime: Math.floor(
      process.uptime()
    ),

    timestamp: new Date().toISOString()
  });
});

// =============================================
// 13. APPLICATION INFORMATION
// =============================================

app.get("/api/info", (req, res) => {
  res.json({
    name: "GeniusAI",
    version: "2.1",
    status: "online",

    features: {
      accounts: true,
      authentication: true,
      chat: Boolean(
        OPENROUTER_API_KEY ||
        GEMINI_API_KEY
      ),
      automaticFallback: Boolean(
        OPENROUTER_API_KEY &&
        GEMINI_API_KEY
      ),
      imageGeneration: Boolean(
        CLOUDFLARE_IMAGE_URL
      ),
      chatHistory: true,
      fileText: true,
      voice: "browser"
    }
  });
});

// =============================================
// 14. REGISTER
// =============================================

app.post(
  "/api/register",
  rateLimit(
    "register",
    10,
    15 * 60 * 1000
  ),
  (req, res) => {
    try {
      const username = cleanText(
        req.body?.username,
        24
      );

      const password =
        req.body?.password || "";

      if (!validUsername(username)) {
        return res.status(400).json({
          success: false,
          error:
            "Имя должно содержать 3–24 английских символа, цифры или _."
        });
      }

      if (!validPassword(password)) {
        return res.status(400).json({
          success: false,
          error:
            "Пароль должен содержать от 8 до 128 символов."
        });
      }

      if (
        findUserByUsername(username)
      ) {
        return res.status(409).json({
          success: false,
          error: "Это имя уже занято."
        });
      }

      const salt = createSalt();

      const user = {
        id: createId(),
        username,
        salt,
        passwordHash:
          hashPassword(password, salt),
        createdAt:
          new Date().toISOString()
      };

      users.push(user);

      saveUsers();

      const token = createSession(
        user.id
      );

      return res.status(201).json({
        success: true,
        token,
        user: publicUser(user)
      });

    } catch (error) {
      console.error(
        "Registration error:",
        error
      );

      return res.status(500).json({
        success: false,
        error: "Не удалось создать аккаунт."
      });
    }
  }
);

// =============================================
// 15. LOGIN
// =============================================

app.post(
  "/api/login",
  rateLimit(
    "login",
    15,
    15 * 60 * 1000
  ),
  (req, res) => {
    try {
      const username = cleanText(
        req.body?.username,
        24
      );

      const password =
        req.body?.password || "";

      const user =
        findUserByUsername(username);

      if (
        !user ||
        typeof password !== "string" ||
        password.length > 128
      ) {
        return res.status(401).json({
          success: false,
          error: "Неверное имя или пароль."
        });
      }

      if (
        !verifyPassword(
          password,
          user.salt,
          user.passwordHash
        )
      ) {
        return res.status(401).json({
          success: false,
          error: "Неверное имя или пароль."
        });
      }

      const token = createSession(
        user.id
      );

      return res.json({
        success: true,
        token,
        user: publicUser(user)
      });

    } catch (error) {
      console.error(
        "Login error:",
        error
      );

      return res.status(500).json({
        success: false,
        error: "Ошибка входа."
      });
    }
  }
);

// =============================================
// 16. CURRENT USER
// =============================================

app.get(
  "/api/me",
  auth,
  (req, res) => {
    res.json({
      success: true,
      user: publicUser(req.user)
    });
  }
);

// =============================================
// 17. LOGOUT
// =============================================

app.post(
  "/api/logout",
  auth,
  (req, res) => {
    deleteSession(req.token);

    res.json({
      success: true
    });
  }
);

// =============================================
// 18. CHAT HISTORY HELPERS
// =============================================

function userChats(userId) {
  return chats.filter(
    chat => chat.userId === userId
  );
}

function findChat(chatId, userId) {
  return chats.find(
    chat =>
      chat.id === chatId &&
      chat.userId === userId
  );
}

// =============================================
// 19. GET CHATS
// =============================================

app.get(
  "/api/chats",
  auth,
  (req, res) => {
    const result = userChats(
      req.user.id
    ).map(chat => ({
      id: chat.id,
      title: chat.title,
      createdAt: chat.createdAt,
      updatedAt: chat.updatedAt,
      messages: chat.messages
    }));

    res.json({
      success: true,
      chats: result
    });
  }
);

// =============================================
// 20. CREATE CHAT
// =============================================

app.post(
  "/api/chats",
  auth,
  (req, res) => {
    const title = cleanText(
      req.body?.title || "Новый чат",
      120
    );

    const chat = {
      id: createId(),
      userId: req.user.id,
      title,
      messages: [],
      createdAt:
        new Date().toISOString(),
      updatedAt:
        new Date().toISOString()
    };

    chats.push(chat);

    saveChats();

    res.status(201).json({
      success: true,
      chat
    });
  }
);

// =============================================
// 21. DELETE CHAT
// =============================================

app.delete(
  "/api/chats/:id",
  auth,
  (req, res) => {
    const index = chats.findIndex(
      chat =>
        chat.id === req.params.id &&
        chat.userId === req.user.id
    );

    if (index === -1) {
      return res.status(404).json({
        success: false,
        error: "Чат не найден."
      });
    }

    chats.splice(index, 1);

    saveChats();

    res.json({
      success: true
    });
  }
);

// =============================================
// 22. DELETE ALL CHATS
// =============================================

app.delete(
  "/api/chats",
  auth,
  (req, res) => {
    chats = chats.filter(
      chat => chat.userId !== req.user.id
    );

    saveChats();

    res.json({
      success: true
    });
  }
);

// =============================================
// 23. SAVE CHAT MESSAGES
// =============================================

app.post(
  "/api/chats/:id/messages",
  auth,
  (req, res) => {
    const chat = findChat(
      req.params.id,
      req.user.id
    );

    if (!chat) {
      return res.status(404).json({
        success: false,
        error: "Чат не найден."
      });
    }

    const messages = req.body?.messages;

    if (!Array.isArray(messages)) {
      return res.status(400).json({
        success: false,
        error: "Неверный формат сообщений."
      });
    }

    chat.messages = messages
      .slice(-100)
      .map(item => ({
        role:
          item.role === "assistant"
            ? "assistant"
            : "user",

        content: cleanText(
          item.content,
          12000
        ),

        createdAt:
          item.createdAt ||
          new Date().toISOString()
      }));

    chat.updatedAt =
      new Date().toISOString();

    saveChats();

    res.json({
      success: true,
      chat
    });
  }
);

// =============================================
// 24. RENAME CHAT
// =============================================

app.put(
  "/api/chats/:id",
  auth,
  (req, res) => {
    const chat = findChat(
      req.params.id,
      req.user.id
    );

    if (!chat) {
      return res.status(404).json({
        success: false,
        error: "Чат не найден."
      });
    }

    const title = cleanText(
      req.body?.title,
      120
    );

    if (!title) {
      return res.status(400).json({
        success: false,
        error: "Название не может быть пустым."
      });
    }

    chat.title = title;

    chat.updatedAt =
      new Date().toISOString();

    saveChats();

    res.json({
      success: true,
      chat
    });
  }
);

// =============================================
// 25. AI HISTORY NORMALIZATION
// =============================================

function normalizeHistory(history) {
  if (!Array.isArray(history)) {
    return [];
  }

  return history
    .slice(-10)
    .filter(item =>
      item &&
      typeof item.content === "string"
    )
    .map(item => ({
      role:
        item.role === "assistant" ||
        item.role === "model"
          ? "assistant"
          : "user",

      content: cleanText(
        item.content,
        5000
      )
    }));
}

// =============================================
// 26. OPENROUTER REQUEST
// =============================================

async function askOpenRouter(
  message,
  history,
  image
) {
  const messages = [
    {
      role: "system",
      content:
        "Ты GeniusAI — полезный, точный и дружелюбный AI-ассистент. Отвечай на языке пользователя. Не выдумывай факты. Используй Markdown, когда это удобно."
    }
  ];

  for (const item of normalizeHistory(history)) {
    messages.push(item);
  }

  let content = message;

  if (
    image &&
    typeof image === "string" &&
    image.startsWith("data:image/")
  ) {
    content = [
      {
        type: "text",
        text:
          message ||
          "Проанализируй изображение."
      },
      {
        type: "image_url",
        image_url: {
          url: image
        }
      }
    ];
  }

  messages.push({
    role: "user",
    content
  });

  const response = await fetch(
    "https://openrouter.ai/api/v1/chat/completions",
    {
      method: "POST",

      headers: {
        "Authorization":
          `Bearer ${OPENROUTER_API_KEY}`,

        "Content-Type":
          "application/json",

        "HTTP-Referer":
          "https://geniusai-shgw.onrender.com",

        "X-Title":
          "GeniusAI"
      },

      body: JSON.stringify({
        model: OPENROUTER_MODEL,
        messages,
        temperature: 0.7,
        max_tokens: 1500
      }),

      signal: AbortSignal.timeout(45000)
    }
  );

  const data = await response
    .json()
    .catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      data.error?.message ||
      `OpenRouter error ${response.status}`
    );
  }

  const reply =
    data.choices?.[0]?.message?.content;

  if (
    typeof reply !== "string" ||
    !reply.trim()
  ) {
    throw new Error(
      "OpenRouter не вернул ответ."
    );
  }

  return reply.trim();
}

// =============================================
// 27. GEMINI REQUEST
// =============================================

async function askGemini(
  message,
  history,
  image
) {
  const contents = [];

  for (const item of normalizeHistory(history)) {
    contents.push({
      role:
        item.role === "assistant"
          ? "model"
          : "user",

      parts: [
        {
          text: item.content
        }
      ]
    });
  }

  const parts = [
    {
      text:
        message ||
        "Проанализируй изображение."
    }
  ];

  if (
    image &&
    typeof image === "string"
  ) {
    const match = image.match(
      /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s
    );

    if (match) {
      parts.push({
        inline_data: {
          mime_type: match[1],
          data: match[2]
        }
      });
    }
  }

  contents.push({
    role: "user",
    parts
  });

  const response = await fetch(
    "https://generativelanguage.googleapis.com/v1beta/models/" +
    encodeURIComponent(GEMINI_MODEL) +
    ":generateContent?key=" +
    encodeURIComponent(GEMINI_API_KEY),

    {
      method: "POST",

      headers: {
        "Content-Type":
          "application/json"
      },

      body: JSON.stringify({
        contents,

        systemInstruction: {
          parts: [
            {
              text:
                "Ты GeniusAI — полезный, точный и дружелюбный AI-ассистент. Отвечай на языке пользователя."
            }
          ]
        },

        generationConfig: {
          maxOutputTokens: 1500,
          temperature: 0.7
        }
      }),

      signal: AbortSignal.timeout(45000)
    }
  );

  const data = await response
    .json()
    .catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      data.error?.message ||
      `Gemini error ${response.status}`
    );
  }

  const reply = data.candidates?.[0]
    ?.content?.parts
    ?.map(part => part.text || "")
    .join("")
    .trim();

  if (!reply) {
    throw new Error(
      "Gemini не вернул ответ."
    );
  }

  return reply;
}

// =============================================
// 28. MAIN AI ROUTER
// =============================================

async function generateAIResponse(
  message,
  history,
  image
) {
  let openRouterError = null;
  let geminiError = null;

  if (OPENROUTER_API_KEY) {
    try {
      const reply = await askOpenRouter(
        message,
        history,
        image
      );

      return {
        reply,
        provider: "OpenRouter",
        model: OPENROUTER_MODEL,
        fallback: false
      };

    } catch (error) {
      openRouterError = error;

      console.error(
        "OpenRouter unavailable:",
        error.message
      );
    }
  }

  if (GEMINI_API_KEY) {
    try {
      const reply = await askGemini(
        message,
        history,
        image
      );

      return {
        reply,
        provider: "Gemini",
        model: GEMINI_MODEL,
        fallback: Boolean(
          OPENROUTER_API_KEY
        )
      };

    } catch (error) {
      geminiError = error;

      console.error(
        "Gemini unavailable:",
        error.message
      );
    }
  }

  throw new Error(
    "Все AI-провайдеры временно недоступны. " +
    (openRouterError?.message || "") +
    " " +
    (geminiError?.message || "")
  );
}

// =============================================
// 29. CHAT API
// =============================================

app.post(
  "/api/chat",
  auth,
  rateLimit(
    "chat",
    40,
    60 * 1000
  ),
  async (req, res) => {
    try {
      const message = cleanText(
        req.body?.message,
        12000
      );

      const history =
        normalizeHistory(
          req.body?.history
        );

      const image =
        req.body?.image || null;

      if (!message && !image) {
        return res.status(400).json({
          success: false,
          error:
            "Напиши сообщение или прикрепи изображение."
        });
      }

      if (
        image &&
        (
          typeof image !== "string" ||
          image.length > 15 * 1024 * 1024
        )
      ) {
        return res.status(400).json({
          success: false,
          error:
            "Изображение слишком большое или имеет неверный формат."
        });
      }

      if (
        !OPENROUTER_API_KEY &&
        !GEMINI_API_KEY
      ) {
        return res.status(503).json({
          success: false,
          error:
            "AI-провайдеры не настроены."
        });
      }

      const result =
        await generateAIResponse(
          message,
          history,
          image
        );

      return res.json({
        success: true,
        reply: result.reply,
        provider: result.provider,
        model: result.model,
        fallback: result.fallback
      });

    } catch (error) {
      console.error(
        "Chat error:",
        error
      );

      return res.status(503).json({
        success: false,
        error:
          "GeniusAI сейчас не может ответить. Попробуй ещё раз."
      });
    }
  }
);

// =============================================
// 30. IMAGE GENERATION
// =============================================

app.post(
  "/api/generate-image",
  auth,
  rateLimit(
    "image",
    10,
    60 * 1000
  ),
  async (req, res) => {
    try {
      if (!CLOUDFLARE_IMAGE_URL) {
        return res.status(503).json({
          success: false,
          error:
            "Генерация изображений не настроена."
        });
      }

      const prompt = cleanText(
        req.body?.prompt,
        2000
      );

      if (!prompt) {
        return res.status(400).json({
          success: false,
          error:
            "Напиши описание изображения."
        });
      }

      const response = await fetch(
        CLOUDFLARE_IMAGE_URL,
        {
          method: "POST",

          headers: {
            "Content-Type":
              "application/json"
          },

          body: JSON.stringify({
            prompt
          }),

          signal: AbortSignal.timeout(
            90000
          )
        }
      );

      if (!response.ok) {
        console.error(
          "Cloudflare status:",
          response.status
        );

        return res.status(502).json({
          success: false,
          error:
            "Сервис изображений временно недоступен."
        });
      }

      const type =
        response.headers.get(
          "content-type"
        ) || "";

      if (type.startsWith("image/")) {
        const buffer = Buffer.from(
          await response.arrayBuffer()
        );

        return res.json({
          success: true,

          image:
            `data:${type};base64,` +
            buffer.toString("base64")
        });
      }

      if (
        type.includes("application/json")
      ) {
        const data =
          await response.json();

        return res.json({
          success: true,
          ...data
        });
      }

      return res.status(502).json({
        success: false,
        error:
          "Неизвестный формат ответа генератора."
      });

    } catch (error) {
      console.error(
        "Image generation error:",
        error
      );

      return res.status(502).json({
        success: false,
        error:
          "Не удалось создать изображение."
      });
    }
  }
);

// =============================================
// 31. TEXT READING API
// =============================================

app.post(
  "/api/read-text",
  auth,
  (req, res) => {
    const text = cleanText(
      req.body?.text,
      30000
    );

    if (!text) {
      return res.status(400).json({
        success: false,
        error: "Нет текста."
      });
    }

    res.json({
      success: true,
      text
    });
  }
);

// =============================================
// 32. ACCOUNT STATISTICS
// =============================================

app.get(
  "/api/account",
  auth,
  (req, res) => {
    const ownChats = userChats(
      req.user.id
    );

    res.json({
      success: true,

      account: {
        ...publicUser(req.user),
        chatCount: ownChats.length,
        messageCount:
          ownChats.reduce(
            (total, chat) =>
              total +
              (chat.messages?.length || 0),
            0
          )
      }
    });
  }
);

// =============================================
// 33. SERVER STATUS
// =============================================

app.get(
  "/api/status",
  (req, res) => {
    res.json({
      name: "GeniusAI",
      status: "online",
      uptime: process.uptime(),
      memory: process.memoryUsage().rss,
      timestamp: Date.now()
    });
  }
);

// =============================================
// 34. NOT FOUND
// =============================================

app.use(
  (req, res) => {
    res.status(404).json({
      success: false,
      error: "API endpoint не найден.",
      path: req.path
    });
  }
);

// =============================================
// 35. GLOBAL ERROR HANDLER
// =============================================

app.use(
  (error, req, res, next) => {
    console.error(
      "Unhandled error:",
      error
    );

    if (res.headersSent) {
      return next(error);
    }

    res.status(500).json({
      success: false,
      error:
        "Внутренняя ошибка GeniusAI."
    });
  }
);

// =============================================
// 36. PERIODIC CLEANUP
// =============================================

setInterval(() => {
  cleanupSessions();

  const now = Date.now();

  for (const [key, entry] of rateLimits) {
    if (entry.resetAt < now) {
      rateLimits.delete(key);
    }
  }
}, 10 * 60 * 1000).unref();

// =============================================
// 37. START SERVER
// =============================================

app.listen(
  PORT,
  "0.0.0.0",
  () => {
    console.log("");
    console.log("================================");
    console.log("        GENIUSAI ONLINE");
    console.log("================================");

    console.log(
      "Port:",
      PORT
    );

    console.log(
      "OpenRouter:",
      Boolean(OPENROUTER_API_KEY)
    );

    console.log(
      "Gemini fallback:",
      Boolean(GEMINI_API_KEY)
    );

    console.log(
      "Image generation:",
      Boolean(CLOUDFLARE_IMAGE_URL)
    );

    console.log(
      "Registered users:",
      users.length
    );

    console.log(
      "Stored chats:",
      chats.length
    );

    console.log("================================");
    console.log("");
  }
);

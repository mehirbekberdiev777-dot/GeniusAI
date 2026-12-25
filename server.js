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
const DATA_DIR = process.env.DATA_DIR || __dirname;

const USERS_FILE = path.join(DATA_DIR, "geniusai-users.json");
const CHATS_FILE = path.join(DATA_DIR, "geniusai-chats.json");
const SETTINGS_FILE = path.join(DATA_DIR, "geniusai-settings.enc");
const MASTER_KEY_FILE = path.join(DATA_DIR, "geniusai-master.key");

const SESSION_DURATION = 30 * 24 * 60 * 60 * 1000;

fs.mkdirSync(DATA_DIR, { recursive: true });

if (typeof fetch !== "function" || !AbortSignal.timeout) {
  throw new Error("GeniusAI requires Node.js 18 or newer.");
}

// =============================================
// 2. ENCRYPTION
// =============================================

function getMasterKey() {
  if (fs.existsSync(MASTER_KEY_FILE)) {
    const key = fs.readFileSync(MASTER_KEY_FILE);

    if (key.length !== 32) {
      throw new Error("Invalid GeniusAI master key.");
    }

    return key;
  }

  const key = crypto.randomBytes(32);

  fs.writeFileSync(MASTER_KEY_FILE, key, {
    mode: 0o600,
    flag: "wx"
  });

  console.log("GeniusAI encryption key created.");
  return key;
}

const MASTER_KEY = getMasterKey();

function encryptData(value) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", MASTER_KEY, iv);

  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify(value), "utf8"),
    cipher.final()
  ]);

  return {
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: encrypted.toString("base64")
  };
}

function decryptData(value) {
  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    MASTER_KEY,
    Buffer.from(value.iv, "base64")
  );

  decipher.setAuthTag(Buffer.from(value.tag, "base64"));

  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(value.data, "base64")),
    decipher.final()
  ]);

  return JSON.parse(decrypted.toString("utf8"));
}

// =============================================
// 3. APPLICATION
// =============================================

app.disable("x-powered-by");
app.set("trust proxy", 1);

app.use(cors({
  origin: true,
  methods: ["GET", "POST", "PUT", "DELETE"],
  allowedHeaders: ["Content-Type", "Authorization"]
}));

app.use(express.json({ limit: "20mb" }));
app.use(express.urlencoded({
  extended: true,
  limit: "2mb"
}));

// =============================================
// 4. DATABASE
// =============================================

function loadJSON(file, fallback) {
  try {
    if (!fs.existsSync(file)) return fallback;
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (error) {
    console.error("Database error:", error.message);
    return fallback;
  }
}

function saveJSON(file, data) {
  fs.mkdirSync(DATA_DIR, { recursive: true });

  const temp = file + ".tmp";

  fs.writeFileSync(temp, JSON.stringify(data, null, 2), {
    encoding: "utf8",
    mode: 0o600
  });

  fs.renameSync(temp, file);
}

let users = loadJSON(USERS_FILE, []);
let chats = loadJSON(CHATS_FILE, []);

if (!Array.isArray(users)) users = [];
if (!Array.isArray(chats)) chats = [];

function saveUsers() {
  saveJSON(USERS_FILE, users);
}

function saveChats() {
  saveJSON(CHATS_FILE, chats);
}

function createId() {
  return crypto.randomUUID();
}

function findUserById(id) {
  return users.find(user => user.id === id);
}

function findUserByUsername(username) {
  return users.find(user =>
    user.username.toLowerCase() === username.toLowerCase()
  );
}

// =============================================
// 5. ENVIRONMENT MANAGER
// =============================================

let environmentSettings = {};

function loadEnvironmentSettings() {
  if (!fs.existsSync(SETTINGS_FILE)) return {};

  try {
    return decryptData(
      JSON.parse(fs.readFileSync(SETTINGS_FILE, "utf8"))
    );
  } catch (error) {
    console.error("Cannot decrypt environment settings.");
    throw new Error("Environment settings could not be decrypted.");
  }
}

function saveEnvironmentSettings() {
  saveJSON(SETTINGS_FILE, encryptData(environmentSettings));
}

environmentSettings = loadEnvironmentSettings();

const ALLOWED_SETTINGS = {
  OPENROUTER_API_KEY: {
    secret: true,
    provider: "openrouter"
  },
  OPENROUTER_MODEL: {
    secret: false,
    provider: "openrouter"
  },
  GEMINI_API_KEY: {
    secret: true,
    provider: "gemini"
  },
  GEMINI_MODEL: {
    secret: false,
    provider: "gemini"
  },
  CLOUDFLARE_IMAGE_URL: {
    secret: true,
    provider: "cloudflare"
  },
  OPENAI_IMAGE_API_KEY: {
    secret: true,
    provider: "openai-image"
  },
  OPENAI_IMAGE_MODEL: {
    secret: false,
    provider: "openai-image"
  },
  ELEVENLABS_API_KEY: {
    secret: true,
    provider: "elevenlabs"
  },
  ELEVENLABS_VOICE_ID: {
    secret: false,
    provider: "elevenlabs"
  },
  ELEVENLABS_MODEL: {
    secret: false,
    provider: "elevenlabs"
  }
};

function getSetting(name) {
  if (
    Object.prototype.hasOwnProperty.call(
      environmentSettings,
      name
    )
  ) {
    return environmentSettings[name];
  }

  return process.env[name] || "";
}

function getAIConfig() {
  return {
    openRouterKey: getSetting("OPENROUTER_API_KEY"),
    openRouterModel:
      getSetting("OPENROUTER_MODEL") ||
      "google/gemini-2.0-flash-001",

    geminiKey: getSetting("GEMINI_API_KEY"),
    geminiModel:
      getSetting("GEMINI_MODEL") ||
      "gemini-3.5-flash-lite",

    imageURL: getSetting("CLOUDFLARE_IMAGE_URL"),

    openAIImageKey: getSetting("OPENAI_IMAGE_API_KEY"),
    openAIImageModel:
      getSetting("OPENAI_IMAGE_MODEL") || "gpt-image-1",

    elevenLabsKey: getSetting("ELEVENLABS_API_KEY"),
    elevenLabsVoiceId: getSetting("ELEVENLABS_VOICE_ID"),
    elevenLabsModel:
      getSetting("ELEVENLABS_MODEL") ||
      "eleven_flash_v2_5"
  };
}

// =============================================
// 6. OWNER ACTIVATION
// =============================================

let ownerSetupHash = null;
let ownerSetupExpires = 0;

function hasOwner() {
  return users.some(user => user.role === "OWNER");
}

function createOwnerSetupCode() {
  if (hasOwner()) return;

  const code = crypto.randomBytes(18).toString("hex");

  ownerSetupHash = crypto
    .createHash("sha256")
    .update(code)
    .digest("hex");

  ownerSetupExpires = Date.now() + 30 * 60 * 1000;

  console.log("");
  console.log("========================================");
  console.log(" GENIUSAI OWNER ACTIVATION");
  console.log("========================================");
  console.log("Create/login as username: Mehirbek");
  console.log("ONE-TIME OWNER CODE:");
  console.log(code);
  console.log("Expires in 30 minutes.");
  console.log("========================================");
}

function requireOwner(req, res, next) {
  if (!req.user || req.user.role !== "OWNER") {
    return res.status(403).json({
      success: false,
      error: "Доступ разрешён только владельцу GeniusAI."
    });
  }

  next();
}

// =============================================
// 7. PASSWORD SECURITY
// =============================================

function createSalt() {
  return crypto.randomBytes(32).toString("hex");
}

function hashPassword(password, salt) {
  return crypto.scryptSync(password, salt, 64).toString("hex");
}

function verifyPassword(password, salt, expectedHash) {
  if (!salt || !expectedHash) return false;

  const actual = Buffer.from(
    hashPassword(password, salt),
    "hex"
  );

  const expected = Buffer.from(expectedHash, "hex");

  return actual.length === expected.length &&
    crypto.timingSafeEqual(actual, expected);
}

function publicUser(user) {
  return {
    id: user.id,
    username: user.username,
    role: user.role || "FAMILY",
    createdAt: user.createdAt
  };
}

let migrated = false;

for (const user of users) {
  if (!user.role) {
    user.role = "FAMILY";
    migrated = true;
  }
}

if (migrated) saveUsers();

// =============================================
// 8. SESSIONS
// =============================================

const sessions = new Map();

function createSession(userId) {
  const token = crypto.randomBytes(48).toString("hex");

  sessions.set(token, {
    userId,
    expiresAt: Date.now() + SESSION_DURATION
  });

  return token;
}

function auth(req, res, next) {
  const authorization = req.headers.authorization || "";
  const token = authorization.replace(/^Bearer\s+/i, "");

  if (!token) {
    return res.status(401).json({
      success: false,
      error: "Необходимо войти в аккаунт."
    });
  }

  const session = sessions.get(token);

  if (!session || session.expiresAt < Date.now()) {
    sessions.delete(token);

    return res.status(401).json({
      success: false,
      error: "Сессия недействительна или истекла."
    });
  }

  const user = findUserById(session.userId);

  if (!user) {
    sessions.delete(token);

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

function rateLimit(name, maximum, duration) {
  return (req, res, next) => {
    const ip = req.ip ||
      req.socket.remoteAddress ||
      "unknown";

    const key = name + ":" + ip;
    const now = Date.now();

    let entry = rateLimits.get(key);

    if (!entry || now >= entry.resetAt) {
      entry = {
        count: 0,
        resetAt: now + duration
      };
    }

    entry.count++;
    rateLimits.set(key, entry);

    if (entry.count > maximum) {
      return res.status(429).json({
        success: false,
        error: "Слишком много запросов. Попробуй позже."
      });
    }

    next();
  };
}

// =============================================
// 10. INPUT VALIDATION
// =============================================

function cleanText(value, maximum = 12000) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maximum);
}

function validUsername(username) {
  return /^[a-zA-Z0-9_]{3,24}$/.test(username);
}

function validPassword(password) {
  return typeof password === "string" &&
    password.length >= 8 &&
    password.length <= 128;
}

// =============================================
// 11. WEBSITE AND PWA
// =============================================

app.get("/", (req, res) => {
  const file = path.join(__dirname, "index.html");

  if (fs.existsSync(file)) {
    return res.sendFile(file);
  }

  res.json({
    name: "GeniusAI",
    status: "online"
  });
});

app.get("/geniusai-logo.png", (req, res) => {
  const file = path.join(__dirname, "geniusai-logo.png");

  if (!fs.existsSync(file)) {
    return res.status(404).end();
  }

  res.sendFile(file);
});

app.get("/manifest.json", (req, res) => {
  const file = path.join(__dirname, "manifest.json");

  res.set("Cache-Control", "no-cache");
  res.type("application/manifest+json");

  if (!fs.existsSync(file)) {
    return res.status(404).json({
      success: false,
      error: "manifest.json отсутствует."
    });
  }

  res.sendFile(file);
});

app.get("/service-worker.js", (req, res) => {
  const file = path.join(__dirname, "service-worker.js");

  res.set("Cache-Control", "no-cache");
  res.set("Service-Worker-Allowed", "/");
  res.type("application/javascript");

  if (!fs.existsSync(file)) {
    return res.status(404).end();
  }

  res.sendFile(file);
});

// =============================================
// 12. HEALTH AND INFORMATION
// =============================================

app.get("/api/health", (req, res) => {
  const config = getAIConfig();

  res.json({
    name: "GeniusAI",
    status: "online",

    chatConfigured: Boolean(
      config.openRouterKey || config.geminiKey
    ),

    imageConfigured: Boolean(
      config.openAIImageKey || config.imageURL
    ),

    voiceConfigured: Boolean(
      config.elevenLabsKey &&
      config.elevenLabsVoiceId
    ),

    accounts: true,

    primaryAI: config.openRouterKey
      ? "OpenRouter"
      : null,

    fallbackAI: config.geminiKey
      ? "Gemini"
      : null,

    imageProvider: config.openAIImageKey
      ? "OpenAI"
      : config.imageURL
        ? "Cloudflare"
        : null,

    voiceProvider:
      config.elevenLabsKey && config.elevenLabsVoiceId
        ? "ElevenLabs"
        : "Browser",

    model: config.openRouterKey
      ? config.openRouterModel
      : config.geminiModel,

    uptime: Math.floor(process.uptime()),
    timestamp: new Date().toISOString()
  });
});

app.get("/api/info", (req, res) => {
  const config = getAIConfig();

  res.json({
    name: "GeniusAI",
    version: "3.3",
    status: "online",

    features: {
      accounts: true,
      authentication: true,
      ownerPanel: true,
      environmentManager: true,
      encryptedSettings: true,

      chat: Boolean(
        config.openRouterKey || config.geminiKey
      ),

      automaticFallback: Boolean(
        config.openRouterKey && config.geminiKey
      ),

      imageGeneration: Boolean(
        config.openAIImageKey || config.imageURL
      ),

      chatHistory: true,
      fileText: true,

      voice: config.elevenLabsKey &&
        config.elevenLabsVoiceId
          ? "elevenlabs"
          : "browser"
    }
  });
});

// =============================================
// 13. REGISTER
// =============================================

app.post(
  "/api/register",
  rateLimit("register", 10, 900000),
  (req, res) => {
    try {
      const username = cleanText(req.body?.username, 24);
      const password = req.body?.password || "";

      if (!validUsername(username)) {
        return res.status(400).json({
          success: false,
          error: "Имя: 3–24 английских символа, цифры или _."
        });
      }

      if (!validPassword(password)) {
        return res.status(400).json({
          success: false,
          error: "Пароль должен содержать от 8 до 128 символов."
        });
      }

      if (findUserByUsername(username)) {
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
        passwordHash: hashPassword(password, salt),
        role: "FAMILY",
        createdAt: new Date().toISOString()
      };

      users.push(user);
      saveUsers();

      const token = createSession(user.id);

      res.status(201).json({
        success: true,
        token,
        user: publicUser(user)
      });
    } catch (error) {
      console.error("Registration error:", error);

      res.status(500).json({
        success: false,
        error: "Не удалось создать аккаунт."
      });
    }
  }
);

// =============================================
// 14. LOGIN
// =============================================

app.post(
  "/api/login",
  rateLimit("login", 15, 900000),
  (req, res) => {
    try {
      const username = cleanText(req.body?.username, 24);
      const password = req.body?.password || "";
      const user = findUserByUsername(username);

      if (
        !user ||
        typeof password !== "string" ||
        password.length > 128 ||
        !verifyPassword(password, user.salt, user.passwordHash)
      ) {
        return res.status(401).json({
          success: false,
          error: "Неверное имя или пароль."
        });
      }

      const token = createSession(user.id);

      res.json({
        success: true,
        token,
        user: publicUser(user)
      });
    } catch (error) {
      console.error("Login error:", error);

      res.status(500).json({
        success: false,
        error: "Ошибка входа."
      });
    }
  }
);

// =============================================
// 15. OWNER STATUS AND CLAIM
// =============================================

app.get("/api/admin/owner-status", auth, (req, res) => {
  res.json({
    success: true,
    ownerActivated: hasOwner(),

    canClaim:
      !hasOwner() &&
      req.user.username.toLowerCase() === "mehirbek" &&
      Boolean(ownerSetupHash) &&
      Date.now() <= ownerSetupExpires
  });
});

app.post(
  "/api/admin/claim-owner",
  auth,
  rateLimit("owner-claim", 5, 900000),
  (req, res) => {
    if (hasOwner()) {
      return res.status(403).json({
        success: false,
        error: "Владелец уже активирован."
      });
    }

    if (req.user.username.toLowerCase() !== "mehirbek") {
      return res.status(403).json({
        success: false,
        error: "Для активации требуется аккаунт Mehirbek."
      });
    }

    if (!ownerSetupHash || Date.now() > ownerSetupExpires) {
      return res.status(403).json({
        success: false,
        error: "Код активации отсутствует или истёк. Перезапусти сервер."
      });
    }

    const code = cleanText(req.body?.code, 100);

    const submittedHash = crypto
      .createHash("sha256")
      .update(code)
      .digest("hex");

    const a = Buffer.from(ownerSetupHash, "hex");
    const b = Buffer.from(submittedHash, "hex");

    if (
      a.length !== b.length ||
      !crypto.timingSafeEqual(a, b)
    ) {
      return res.status(403).json({
        success: false,
        error: "Неверный код активации."
      });
    }

    req.user.role = "OWNER";
    saveUsers();

    ownerSetupHash = null;
    ownerSetupExpires = 0;

    console.log("GeniusAI OWNER activated:", req.user.username);

    res.json({
      success: true,
      message: "Владелец GeniusAI успешно активирован.",
      user: publicUser(req.user)
    });
  }
);

// =============================================
// 16. CURRENT USER
// =============================================

app.get("/api/me", auth, (req, res) => {
  res.json({
    success: true,
    user: publicUser(req.user)
  });
});

// =============================================
// 17. LOGOUT
// =============================================

app.post("/api/logout", auth, (req, res) => {
  sessions.delete(req.token);

  res.json({ success: true });
});

// =============================================
// 18. ENVIRONMENT SETTINGS API
// =============================================

app.get(
  "/api/admin/settings",
  auth,
  requireOwner,
  (req, res) => {
    const settings = Object.entries(ALLOWED_SETTINGS).map(
      ([name, info]) => {
        const value = getSetting(name);

        return {
          name,
          secret: info.secret,
          configured: Boolean(value),

          value: info.secret
            ? (value ? "••••••••" : "")
            : value,

          provider: info.provider
        };
      }
    );

    res.json({
      success: true,
      settings
    });
  }
);

app.put(
  "/api/admin/settings",
  auth,
  requireOwner,
  (req, res) => {
    const name = cleanText(req.body?.name, 100);
    const value = req.body?.value;

    if (
      !Object.prototype.hasOwnProperty.call(
        ALLOWED_SETTINGS,
        name
      )
    ) {
      return res.status(400).json({
        success: false,
        error: "Эта настройка не разрешена."
      });
    }

    if (typeof value !== "string" || value.length > 10000) {
      return res.status(400).json({
        success: false,
        error: "Неверное значение настройки."
      });
    }

    const trimmed = value.trim();

    if (!trimmed) {
      return res.status(400).json({
        success: false,
        error: "Значение не может быть пустым."
      });
    }

    const previous = environmentSettings[name];
    environmentSettings[name] = trimmed;

    try {
      saveEnvironmentSettings();
    } catch (error) {
      if (previous === undefined) {
        delete environmentSettings[name];
      } else {
        environmentSettings[name] = previous;
      }

      console.error("Settings save error:", error.message);

      return res.status(500).json({
        success: false,
        error: "Не удалось сохранить настройку."
      });
    }

    res.json({
      success: true,
      message: "Настройка сохранена."
    });
  }
);

app.delete(
  "/api/admin/settings/:name",
  auth,
  requireOwner,
  (req, res) => {
    const name = req.params.name;

    if (
      !Object.prototype.hasOwnProperty.call(
        ALLOWED_SETTINGS,
        name
      )
    ) {
      return res.status(400).json({
        success: false,
        error: "Неизвестная настройка."
      });
    }

    const previous = environmentSettings[name];

    delete environmentSettings[name];

    try {
      saveEnvironmentSettings();
    } catch (error) {
      if (previous !== undefined) {
        environmentSettings[name] = previous;
      }

      return res.status(500).json({
        success: false,
        error: "Не удалось удалить настройку."
      });
    }

    res.json({
      success: true,
      message: "Настройка удалена."
    });
  }
);

// =============================================
// 19. AI SERVICE CATALOG
// =============================================

const AI_SERVICES = [
  ["Midjourney", "Изображения", "Требуется совместимая интеграция."],
  ["FLUX", "Изображения", "Требуется API."],
  ["Nano Banana", "Изображения", "Требуется API Gemini."],
  ["GPT Image", "Изображения", "OpenAI Image API."],
  ["Recraft AI", "Изображения и дизайн", "Требуется API."],
  ["Adobe Firefly", "Изображения", "Требуется API."],
  ["Seedream", "Изображения", "Требуется API."],
  ["Ideogram", "Изображения", "Требуется API."],
  ["Krea", "Изображения", "Требуется API."],
  ["Stable Diffusion", "Изображения", "Требуется сервер или API."],
  ["ChatGPT", "Текст", "OpenAI API."],
  ["Leonardo AI", "Изображения", "Требуется API."],
  ["Grammarly", "Проверка текста", "Требуется API."],
  ["Socratic", "Обучение", "Нет подтверждённого публичного API."],
  ["Undetectable AI", "Обработка текста", "Требуется API."],
  ["Notta", "Расшифровка аудио", "Требуется API."],
  ["ElevenLabs", "Голос", "ElevenLabs API."],
  ["Reface AI", "Видео", "Требуется API."],
  ["Synthesia", "Видео", "Требуется API."],
  ["Mapify", "Интеллект-карты", "Требуется API."],
  ["Gamma AI", "Презентации", "Требуется API."],
  ["Udio", "Музыка", "Проверь доступность официального API."],
  ["PimEyes", "Поиск изображений", "Не подключено."]
];

app.get(
  "/api/admin/integrations",
  auth,
  requireOwner,
  (req, res) => {
    const config = getAIConfig();

    res.json({
      success: true,

      services: AI_SERVICES.map(([name, category, note]) => {
        let connected = false;

        if (name === "GPT Image") {
          connected = Boolean(config.openAIImageKey);
        }

        if (name === "ElevenLabs") {
          connected = Boolean(
            config.elevenLabsKey &&
            config.elevenLabsVoiceId
          );
        }

        if (name === "ChatGPT") {
          connected = Boolean(config.openRouterKey);
        }

        return {
          name,
          category,
          note,
          status: connected
            ? "connected"
            : "not_connected"
        };
      })
    });
  }
);

// =============================================
// 20. TEST API CONNECTIONS
// =============================================

app.post(
  "/api/admin/test/:provider",
  auth,
  requireOwner,
  async (req, res) => {
    const config = getAIConfig();
    const provider = req.params.provider;

    try {
      if (provider === "openrouter") {
        if (!config.openRouterKey) {
          return res.status(400).json({
            success: false,
            error: "OpenRouter API key не настроен."
          });
        }

        const response = await fetch(
          "https://openrouter.ai/api/v1/models",
          {
            headers: {
              Authorization: `Bearer ${config.openRouterKey}`
            },
            signal: AbortSignal.timeout(20000)
          }
        );

        if (!response.ok) {
          return res.status(502).json({
            success: false,
            error: `OpenRouter HTTP ${response.status}.`
          });
        }

        return res.json({
          success: true,
          provider,
          message: "OpenRouter подключён."
        });
      }

      if (provider === "gemini") {
        if (!config.geminiKey) {
          return res.status(400).json({
            success: false,
            error: "Gemini API key не настроен."
          });
        }

        const response = await fetch(
          "https://generativelanguage.googleapis.com/v1beta/models?key=" +
          encodeURIComponent(config.geminiKey),
          {
            signal: AbortSignal.timeout(20000)
          }
        );

        if (!response.ok) {
          return res.status(502).json({
            success: false,
            error: `Gemini HTTP ${response.status}.`
          });
        }

        return res.json({
          success: true,
          provider,
          message: "Gemini подключён."
        });
      }

      if (provider === "openai-image") {
        if (!config.openAIImageKey) {
          return res.status(400).json({
            success: false,
            error: "OpenAI Image API key не настроен."
          });
        }

        const response = await fetch(
          "https://api.openai.com/v1/models",
          {
            headers: {
              Authorization: `Bearer ${config.openAIImageKey}`
            },
            signal: AbortSignal.timeout(20000)
          }
        );

        if (!response.ok) {
          return res.status(502).json({
            success: false,
            error: `OpenAI HTTP ${response.status}.`
          });
        }

        return res.json({
          success: true,
          provider,
          message: "OpenAI API подключён."
        });
      }

      if (provider === "elevenlabs") {
        if (!config.elevenLabsKey) {
          return res.status(400).json({
            success: false,
            error: "ElevenLabs API key не настроен."
          });
        }

        const response = await fetch(
          "https://api.elevenlabs.io/v1/user",
          {
            headers: {
              "xi-api-key": config.elevenLabsKey
            },
            signal: AbortSignal.timeout(20000)
          }
        );

        if (!response.ok) {
          return res.status(502).json({
            success: false,
            error: `ElevenLabs HTTP ${response.status}.`
          });
        }

        return res.json({
          success: true,
          provider,
          message: "ElevenLabs подключён."
        });
      }

      return res.status(400).json({
        success: false,
        error: "Проверка этого провайдера не реализована."
      });

    } catch (error) {
      console.error("Provider test error:", error.message);

      res.status(502).json({
        success: false,
        error: "Не удалось проверить подключение."
      });
    }
  }
);

// =============================================
// 21. CHAT HISTORY
// =============================================

function userChats(userId) {
  return chats.filter(chat => chat.userId === userId);
}

function findChat(chatId, userId) {
  return chats.find(chat =>
    chat.id === chatId &&
    chat.userId === userId
  );
}

app.get("/api/chats", auth, (req, res) => {
  const result = userChats(req.user.id).map(chat => ({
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
});

app.post("/api/chats", auth, (req, res) => {
  const now = new Date().toISOString();

  const chat = {
    id: createId(),
    userId: req.user.id,
    title: cleanText(req.body?.title || "Новый чат", 120),
    messages: [],
    createdAt: now,
    updatedAt: now
  };

  chats.push(chat);
  saveChats();

  res.status(201).json({
    success: true,
    chat
  });
});

app.delete("/api/chats/:id", auth, (req, res) => {
  const index = chats.findIndex(chat =>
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

  res.json({ success: true });
});

app.delete("/api/chats", auth, (req, res) => {
  chats = chats.filter(
    chat => chat.userId !== req.user.id
  );

  saveChats();

  res.json({ success: true });
});

app.post("/api/chats/:id/messages", auth, (req, res) => {
  const chat = findChat(req.params.id, req.user.id);

  if (!chat) {
    return res.status(404).json({
      success: false,
      error: "Чат не найден."
    });
  }

  if (!Array.isArray(req.body?.messages)) {
    return res.status(400).json({
      success: false,
      error: "Неверный формат сообщений."
    });
  }

  chat.messages = req.body.messages
    .slice(-100)
    .map(item => ({
      role: item.role === "assistant"
        ? "assistant"
        : "user",

      content: cleanText(item.content, 12000),

      createdAt:
        item.createdAt || new Date().toISOString()
    }));

  chat.updatedAt = new Date().toISOString();
  saveChats();

  res.json({
    success: true,
    chat
  });
});

app.put("/api/chats/:id", auth, (req, res) => {
  const chat = findChat(req.params.id, req.user.id);

  if (!chat) {
    return res.status(404).json({
      success: false,
      error: "Чат не найден."
    });
  }

  const title = cleanText(req.body?.title, 120);

  if (!title) {
    return res.status(400).json({
      success: false,
      error: "Название не может быть пустым."
    });
  }

  chat.title = title;
  chat.updatedAt = new Date().toISOString();
  saveChats();

  res.json({
    success: true,
    chat
  });
});

// =============================================
// 22. AI HISTORY
// =============================================

function normalizeHistory(history) {
  if (!Array.isArray(history)) return [];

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

      content: cleanText(item.content, 5000)
    }));
}

// =============================================
// 23. OPENROUTER
// =============================================

async function askOpenRouter(message, history, image) {
  const config = getAIConfig();

  const messages = [{
    role: "system",
    content:
      "Ты GeniusAI — полезный, точный и дружелюбный AI-ассистент. Отвечай на языке пользователя. Не выдумывай факты. Используй Markdown, когда удобно."
  }];

  messages.push(...normalizeHistory(history));

  let content = message;

  if (
    image &&
    typeof image === "string" &&
    image.startsWith("data:image/")
  ) {
    content = [
      {
        type: "text",
        text: message || "Проанализируй изображение."
      },
      {
        type: "image_url",
        image_url: { url: image }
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
        Authorization: `Bearer ${config.openRouterKey}`,
        "Content-Type": "application/json",
        "HTTP-Referer": "https://geniusai-shgw.onrender.com",
        "X-Title": "GeniusAI"
      },

      body: JSON.stringify({
        model: config.openRouterModel,
        messages,
        temperature: 0.7,
        max_tokens: 1500
      }),

      signal: AbortSignal.timeout(45000)
    }
  );

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      data.error?.message ||
      `OpenRouter error ${response.status}`
    );
  }

  const reply = data.choices?.[0]?.message?.content;

  if (typeof reply !== "string" || !reply.trim()) {
    throw new Error("OpenRouter не вернул ответ.");
  }

  return reply.trim();
}

// =============================================
// 24. GEMINI
// =============================================

async function askGemini(message, history, image) {
  const config = getAIConfig();

  const contents = normalizeHistory(history).map(item => ({
    role: item.role === "assistant"
      ? "model"
      : "user",

    parts: [{ text: item.content }]
  }));

  const parts = [{
    text: message || "Проанализируй изображение."
  }];

  if (image && typeof image === "string") {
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
    encodeURIComponent(config.geminiModel) +
    ":generateContent?key=" +
    encodeURIComponent(config.geminiKey),

    {
      method: "POST",

      headers: {
        "Content-Type": "application/json"
      },

      body: JSON.stringify({
        contents,

        systemInstruction: {
          parts: [{
            text:
              "Ты GeniusAI — полезный, точный и дружелюбный AI-ассистент. Отвечай на языке пользователя."
          }]
        },

        generationConfig: {
          maxOutputTokens: 1500,
          temperature: 0.7
        }
      }),

      signal: AbortSignal.timeout(45000)
    }
  );

  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(
      data.error?.message ||
      `Gemini error ${response.status}`
    );
  }

  const reply = data.candidates?.[0]?.content?.parts
    ?.map(part => part.text || "")
    .join("")
    .trim();

  if (!reply) {
    throw new Error("Gemini не вернул ответ.");
  }

  return reply;
}

// =============================================
// 25. MAIN AI ROUTER
// =============================================

async function generateAIResponse(message, history, image) {
  const config = getAIConfig();

  let openRouterError = null;
  let geminiError = null;

  if (config.openRouterKey) {
    try {
      return {
        reply: await askOpenRouter(
          message,
          history,
          image
        ),

        provider: "OpenRouter",
        model: config.openRouterModel,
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

  if (config.geminiKey) {
    try {
      return {
        reply: await askGemini(
          message,
          history,
          image
        ),

        provider: "Gemini",
        model: config.geminiModel,
        fallback: Boolean(config.openRouterKey)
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
// 26. CHAT API
// =============================================

app.post(
  "/api/chat",
  auth,
  rateLimit("chat", 40, 60000),

  async (req, res) => {
    try {
      const message = cleanText(
        req.body?.message,
        12000
      );

      const history = normalizeHistory(
        req.body?.history
      );

      const image = req.body?.image || null;
      const config = getAIConfig();

      if (!message && !image) {
        return res.status(400).json({
          success: false,
          error: "Напиши сообщение или прикрепи изображение."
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
          error: "Изображение слишком большое или имеет неверный формат."
        });
      }

      if (
        !config.openRouterKey &&
        !config.geminiKey
      ) {
        return res.status(503).json({
          success: false,
          error: "AI-провайдеры не настроены."
        });
      }

      const result = await generateAIResponse(
        message,
        history,
        image
      );

      res.json({
        success: true,
        reply: result.reply,
        provider: result.provider,
        model: result.model,
        fallback: result.fallback
      });

    } catch (error) {
      console.error("Chat error:", error.message);

      res.status(503).json({
        success: false,
        error: "GeniusAI сейчас не может ответить. Попробуй ещё раз."
      });
    }
  }
);

// =============================================
// 27. IMAGE PROMPT PROTECTION
// =============================================

function prepareImagePrompt(originalPrompt) {
  const prompt = cleanText(originalPrompt, 2000);

  return [
    "Create exactly one image based on the user's description.",
    "Follow the user's requested subject, objects, colors, background,",
    "composition, and scene as accurately as possible.",
    "Do not invent additional objects, people, animals, furniture,",
    "windows, rooms, scenery, decorations, or text.",
    "Do not change the main subject.",
    "Do not reinterpret the user's request.",
    "Do not add anything that was not requested.",
    "If the user requests a simple background, keep it simple.",
    "",
    "USER DESCRIPTION:",
    prompt
  ].join(" ");
}

// =============================================
// 28. IMAGE GENERATION
// =============================================

app.post(
  "/api/generate-image",
  auth,
  rateLimit("image", 10, 60000),

  async (req, res) => {
    try {
      const config = getAIConfig();

      const originalPrompt = cleanText(
        req.body?.prompt,
        2000
      );

      if (!originalPrompt) {
        return res.status(400).json({
          success: false,
          error: "Напиши описание изображения."
        });
      }

      const prompt = prepareImagePrompt(originalPrompt);

      // OPENAI IMAGE

      if (config.openAIImageKey) {
        const response = await fetch(
          "https://api.openai.com/v1/images/generations",
          {
            method: "POST",

            headers: {
              Authorization:
                `Bearer ${config.openAIImageKey}`,

              "Content-Type": "application/json"
            },

            body: JSON.stringify({
              model: config.openAIImageModel,
              prompt,
              size: "1024x1024",
              n: 1
            }),

            signal: AbortSignal.timeout(120000)
          }
        );

        const data = await response.json().catch(() => ({}));

        if (!response.ok) {
          console.error(
            "OpenAI image error:",
            data.error?.message || response.status
          );

          return res.status(502).json({
            success: false,
            error:
              data.error?.message ||
              "OpenAI не смог создать изображение. Проверь API key, модель и доступ к API."
          });
        }

        const imageData = data.data?.[0];

        if (imageData?.b64_json) {
          return res.json({
            success: true,
            provider: "OpenAI",
            prompt: originalPrompt,
            image:
              "data:image/png;base64," +
              imageData.b64_json
          });
        }

        if (imageData?.url) {
          return res.json({
            success: true,
            provider: "OpenAI",
            prompt: originalPrompt,
            image: imageData.url
          });
        }

        return res.status(502).json({
          success: false,
          error: "OpenAI не вернул изображение."
        });
      }

      // CLOUDFLARE IMAGE

      if (config.imageURL) {
        const response = await fetch(
          config.imageURL,
          {
            method: "POST",

            headers: {
              "Content-Type": "application/json"
            },

            body: JSON.stringify({
              prompt
            }),

            signal: AbortSignal.timeout(90000)
          }
        );

        if (!response.ok) {
          return res.status(502).json({
            success: false,
            error: "Cloudflare image service временно недоступен."
          });
        }

        const type =
          response.headers.get("content-type") || "";

        if (type.startsWith("image/")) {
          const buffer = Buffer.from(
            await response.arrayBuffer()
          );

          return res.json({
            success: true,
            provider: "Cloudflare",
            prompt: originalPrompt,
            image:
              `data:${type};base64,` +
              buffer.toString("base64")
          });
        }

        if (type.includes("application/json")) {
          const data = await response.json();

          const image =
            data.image ||
            data.imageUrl ||
            data.url ||
            data.result;

          if (!image) {
            return res.status(502).json({
              success: false,
              error: "Cloudflare не вернул изображение."
            });
          }

          return res.json({
            ...data,
            success: true,
            provider: "Cloudflare",
            prompt: originalPrompt,
            image
          });
        }

        return res.status(502).json({
          success: false,
          error: "Неизвестный формат ответа генератора."
        });
      }

      return res.status(503).json({
        success: false,
        error: "Генерация изображений не настроена."
      });

    } catch (error) {
      console.error(
        "Image generation error:",
        error.message
      );

      res.status(502).json({
        success: false,
        error: "Не удалось создать изображение."
      });
    }
  }
);

// =============================================
// 29. ELEVENLABS TEXT TO SPEECH
// =============================================

app.post(
  "/api/tts",
  auth,
  rateLimit("tts", 20, 60000),

  async (req, res) => {
    try {
      const config = getAIConfig();

      const text = cleanText(
        req.body?.text,
        5000
      );

      if (!text) {
        return res.status(400).json({
          success: false,
          error: "Нет текста для озвучивания."
        });
      }

      if (
        !config.elevenLabsKey ||
        !config.elevenLabsVoiceId
      ) {
        return res.status(503).json({
          success: false,
          error: "ElevenLabs API key или Voice ID не настроен."
        });
      }

      const response = await fetch(
        "https://api.elevenlabs.io/v1/text-to-speech/" +
        encodeURIComponent(config.elevenLabsVoiceId),

        {
          method: "POST",

          headers: {
            "xi-api-key": config.elevenLabsKey,
            "Content-Type": "application/json",
            "Accept": "audio/mpeg"
          },

          body: JSON.stringify({
            text,
            model_id: config.elevenLabsModel,
            output_format: "mp3_44100_128"
          }),

          signal: AbortSignal.timeout(90000)
        }
      );

      if (!response.ok) {
        const errorText = await response.text();

        console.error(
          "ElevenLabs error:",
          response.status,
          errorText.slice(0, 500)
        );

        return res.status(502).json({
          success: false,
          error: "ElevenLabs не смог озвучить текст."
        });
      }

      const audioBuffer = Buffer.from(
        await response.arrayBuffer()
      );

      if (!audioBuffer.length) {
        return res.status(502).json({
          success: false,
          error: "ElevenLabs вернул пустое аудио."
        });
      }

      res.json({
        success: true,
        provider: "ElevenLabs",

        audio:
          "data:audio/mpeg;base64," +
          audioBuffer.toString("base64")
      });

    } catch (error) {
      console.error("TTS error:", error.message);

      res.status(502).json({
        success: false,
        error: "Ошибка озвучивания текста."
      });
    }
  }
);

// =============================================
// 30. TEXT READING
// =============================================

app.post("/api/read-text", auth, (req, res) => {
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
});

// =============================================
// 31. ACCOUNT STATISTICS
// =============================================

app.get("/api/account", auth, (req, res) => {
  const ownChats = userChats(req.user.id);

  res.json({
    success: true,

    account: {
      ...publicUser(req.user),

      chatCount: ownChats.length,

      messageCount: ownChats.reduce(
        (total, chat) =>
          total + (chat.messages?.length || 0),
        0
      )
    }
  });
});

// =============================================
// 32. SERVER STATUS
// =============================================

app.get("/api/status", (req, res) => {
  res.json({
    name: "GeniusAI",
    status: "online",
    uptime: process.uptime(),
    memory: process.memoryUsage().rss,
    timestamp: Date.now()
  });
});

// =============================================
// 33. NOT FOUND
// =============================================

app.use((req, res) => {
  res.status(404).json({
    success: false,
    error: "API endpoint не найден.",
    path: req.path
  });
});

// =============================================
// 34. GLOBAL ERROR HANDLER
// =============================================

app.use((error, req, res, next) => {
  console.error("Unhandled error:", error);

  if (res.headersSent) {
    return next(error);
  }

  res.status(500).json({
    success: false,
    error: "Внутренняя ошибка GeniusAI."
  });
});

// =============================================
// 35. CLEANUP
// =============================================

setInterval(() => {
  const now = Date.now();

  for (const [token, session] of sessions) {
    if (session.expiresAt < now) {
      sessions.delete(token);
    }
  }

  for (const [key, entry] of rateLimits) {
    if (entry.resetAt < now) {
      rateLimits.delete(key);
    }
  }
}, 10 * 60 * 1000).unref();

// =============================================
// 36. START SERVER
// =============================================

app.listen(PORT, "0.0.0.0", () => {
  console.log("");
  console.log("================================");
  console.log("        GENIUSAI ONLINE");
  console.log("================================");

  console.log("Port:", PORT);
  console.log("Registered users:", users.length);
  console.log("Stored chats:", chats.length);
  console.log("Owner activated:", hasOwner());

  console.log("Environment Manager: enabled");
  console.log("Encrypted settings: enabled");

  const config = getAIConfig();

  console.log(
    "OpenRouter:",
    Boolean(config.openRouterKey)
  );

  console.log(
    "Gemini:",
    Boolean(config.geminiKey)
  );

  console.log(
    "OpenAI Image:",
    Boolean(config.openAIImageKey)
  );

  console.log(
    "Cloudflare Image:",
    Boolean(config.imageURL)
  );

  console.log(
    "ElevenLabs:",
    Boolean(
      config.elevenLabsKey &&
      config.elevenLabsVoiceId
    )
  );

  console.log("================================");

  if (!hasOwner()) {
    createOwnerSetupCode();
  }
});

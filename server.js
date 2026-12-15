
const express = require("express");
const cors = require("cors");
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const app = express();
app.use(cors());
app.use(express.json({ limit: "20mb" }));

const PORT = process.env.PORT || 3000;
const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-3.8-flash";
const CLOUDFLARE_IMAGE_URL = process.env.CLOUDFLARE_IMAGE_URL;

const DATA_DIR = process.env.DATA_DIR || __dirname;
const USERS_FILE = path.join(DATA_DIR, "geniusai-users.json");

let users = [];

try {
  if (fs.existsSync(USERS_FILE)) {
    users = JSON.parse(fs.readFileSync(USERS_FILE, "utf8"));
  }
  if (!Array.isArray(users)) users = [];
} catch (err) {
  console.error("Database error:", err.message);
}

const tokens = new Map();

function saveUsers() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2));
}

function passwordHash(password, salt) {
  return crypto.scryptSync(password, salt, 64).toString("hex");
}

function makeToken(userId) {
  const token = crypto.randomBytes(32).toString("hex");
  tokens.set(token, userId);
  return token;
}

function auth(req, res, next) {
  const token = (req.headers.authorization || "")
    .replace(/^Bearer\s+/i, "");

  const userId = tokens.get(token);
  const user = users.find(u => u.id === userId);

  if (!user) {
    return res.status(401).json({
      error: "Сессия закончилась. Войди снова."
    });
  }

  req.user = user;
  req.token = token;
  next();
}

app.get("/", (req, res) => {
  res.json({
    name: "GeniusAI",
    status: "online"
  });
});

app.get("/api/health", (req, res) => {
  res.json({
    status: "ok",
    chat: Boolean(GEMINI_API_KEY),
    image: Boolean(CLOUDFLARE_IMAGE_URL),
    accounts: true,
    model: GEMINI_MODEL
  });
});

// РЕГИСТРАЦИЯ
app.post("/api/register", (req, res) => {
  try {
    const username = String(req.body.username || "").trim();
    const password = String(req.body.password || "");

    if (!/^[a-zA-Z0-9_]{3,24}$/.test(username)) {
      return res.status(400).json({
        error: "Имя: 3–24 символа, английские буквы, цифры или _."
      });
    }

    if (password.length < 8 || password.length > 128) {
      return res.status(400).json({
        error: "Пароль должен содержать от 8 до 128 символов."
      });
    }

    if (users.some(u =>
      u.username.toLowerCase() === username.toLowerCase()
    )) {
      return res.status(409).json({
        error: "Это имя уже занято."
      });
    }

    const salt = crypto.randomBytes(16).toString("hex");

    const user = {
      id: crypto.randomUUID(),
      username,
      salt,
      passwordHash: passwordHash(password, salt),
      createdAt: new Date().toISOString()
    };

    users.push(user);
    saveUsers();

    return res.json({
      token: makeToken(user.id),
      user: {
        id: user.id,
        username
      }
    });

  } catch (err) {
    console.error("Register error:", err);

    return res.status(500).json({
      error: "Не удалось создать аккаунт."
    });
  }
});

// ВХОД
app.post("/api/login", (req, res) => {
  const username = String(req.body.username || "").trim();
  const password = String(req.body.password || "");

  const user = users.find(u =>
    u.username.toLowerCase() === username.toLowerCase()
  );

  if (!user) {
    return res.status(401).json({
      error: "Неверное имя или пароль."
    });
  }

  const actual = Buffer.from(
    passwordHash(password, user.salt),
    "hex"
  );

  const expected = Buffer.from(user.passwordHash, "hex");

  if (
    actual.length !== expected.length ||
    !crypto.timingSafeEqual(actual, expected)
  ) {
    return res.status(401).json({
      error: "Неверное имя или пароль."
    });
  }

  return res.json({
    token: makeToken(user.id),
    user: {
      id: user.id,
      username: user.username
    }
  });
});

// ПРОВЕРКА АККАУНТА
app.get("/api/me", auth, (req, res) => {
  res.json({
    user: {
      id: req.user.id,
      username: req.user.username
    }
  });
});

// ВЫХОД
app.post("/api/logout", auth, (req, res) => {
  tokens.delete(req.token);
  res.json({ success: true });
});

// ЧАТ GEMINI
app.post("/api/chat", auth, async (req, res) => {
  if (!GEMINI_API_KEY) {
    return res.status(503).json({
      error: "Не настроен GEMINI_API_KEY."
    });
  }

  const { message, history = [], image } = req.body || {};

  if ((!message || !String(message).trim()) && !image) {
    return res.status(400).json({
      error: "Напиши сообщение или прикрепи изображение."
    });
  }

  const contents = [];

  if (Array.isArray(history)) {
    for (const item of history.slice(-10)) {
      if (!item || !item.content) continue;

      contents.push({
        role:
          item.role === "assistant" || item.role === "model"
            ? "model"
            : "user",
        parts: [{
          text: String(item.content).slice(0, 5000)
        }]
      });
    }
  }

  const parts = [];

  if (message) {
    parts.push({
      text: String(message).slice(0, 12000)
    });
  }

  if (image && typeof image === "string" && image.startsWith("data:")) {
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

  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent?key=${encodeURIComponent(GEMINI_API_KEY)}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          contents,
          generationConfig: {
            maxOutputTokens: 1200,
            temperature: 0.7
          }
        }),
        signal: AbortSignal.timeout(45000)
      }
    );

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      console.error("Gemini error:", response.status, data);

      if (response.status === 429) {
        return res.status(429).json({
          error: "Лимит Gemini исчерпан. Попробуй позже."
        });
      }

      if (response.status === 503) {
        return res.status(503).json({
          error: "Gemini сейчас перегружен. Попробуй позже."
        });
      }

      return res.status(response.status).json({
        error: data.error?.message || "Ошибка Gemini."
      });
    }

    const reply = data.candidates?.[0]?.content?.parts
      ?.map(p => p.text || "")
      .join("")
      .trim();

    if (!reply) {
      return res.status(502).json({
        error: "Gemini не вернул ответ."
      });
    }

    return res.json({ reply });

  } catch (err) {
    console.error("Chat error:", err);

    if (
      err.name === "TimeoutError" ||
      err.name === "AbortError"
    ) {
      return res.status(504).json({
        error: "Gemini не ответил за 45 секунд. Попробуй ещё раз."
      });
    }

    return res.status(500).json({
      error: "Ошибка соединения с Gemini."
    });
  }
});

// ГЕНЕРАЦИЯ ИЗОБРАЖЕНИЙ
app.post("/api/generate-image", auth, async (req, res) => {
  if (!CLOUDFLARE_IMAGE_URL) {
    return res.status(503).json({
      error: "Не настроен CLOUDFLARE_IMAGE_URL."
    });
  }

  const prompt = String(req.body?.prompt || "").trim();

  if (!prompt) {
    return res.status(400).json({
      error: "Напиши описание изображения."
    });
  }

  try {
    const response = await fetch(CLOUDFLARE_IMAGE_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ prompt }),
      signal: AbortSignal.timeout(90000)
    });

    const type = response.headers.get("content-type") || "";

    if (!response.ok) {
      const detail = await response.text();
      console.error("Cloudflare error:", response.status, detail);

      return res.status(response.status).json({
        error: "Не удалось создать изображение."
      });
    }

    if (type.startsWith("image/")) {
      const buffer = Buffer.from(await response.arrayBuffer());

      return res.json({
        image: `data:${type};base64,${buffer.toString("base64")}`
      });
    }

    if (type.includes("application/json")) {
      return res.json(await response.json());
    }

    return res.status(502).json({
      error: "Cloudflare вернул неизвестный формат."
    });

  } catch (err) {
    console.error("Image error:", err);

    return res.status(500).json({
      error: "Ошибка генерации изображения."
    });
  }
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`GeniusAI online on port ${PORT}`);
  console.log(`Chat model: ${GEMINI_MODEL}`);
});


const express = require("express");
const cors = require("cors");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: "25mb" }));

// ===============================
// НАСТРОЙКИ
// ===============================

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const GEMINI_MODEL = process.env.GEMINI_MODEL || "gemini-2.5-flash";

const CLOUDFLARE_IMAGE_URL = process.env.CLOUDFLARE_IMAGE_URL;

const DATA_DIR = path.join(__dirname, "data");
const USERS_FILE = path.join(DATA_DIR, "users.json");

const PUBLIC_DIR = path.join(__dirname, "public");

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

if (!fs.existsSync(USERS_FILE)) {
  fs.writeFileSync(USERS_FILE, "[]");
}

// ===============================
// СТАТИЧЕСКИЕ ФАЙЛЫ
// ===============================

if (fs.existsSync(PUBLIC_DIR)) {
  app.use(express.static(PUBLIC_DIR));
}

app.get("/", (req, res) => {
  const publicIndex = path.join(PUBLIC_DIR, "index.html");
  const rootIndex = path.join(__dirname, "index.html");

  if (fs.existsSync(publicIndex)) {
    return res.sendFile(publicIndex);
  }

  if (fs.existsSync(rootIndex)) {
    return res.sendFile(rootIndex);
  }

  res.status(404).send("GeniusAI index.html not found");
});

app.get("/geniusai-logo.png", (req, res) => {
  const publicLogo = path.join(PUBLIC_DIR, "geniusai-logo.png");
  const rootLogo = path.join(__dirname, "geniusai-logo.png");

  if (fs.existsSync(publicLogo)) {
    return res.sendFile(publicLogo);
  }

  if (fs.existsSync(rootLogo)) {
    return res.sendFile(rootLogo);
  }

  res.status(404).send("Logo not found");
});

// ===============================
// ПОЛЬЗОВАТЕЛИ
// ===============================

function readUsers() {
  try {
    return JSON.parse(fs.readFileSync(USERS_FILE, "utf8"));
  } catch {
    return [];
  }
}

function saveUsers(users) {
  fs.writeFileSync(USERS_FILE, JSON.stringify(users, null, 2));
}

function createToken() {
  return crypto.randomBytes(32).toString("hex");
}

function hashPassword(password, salt) {
  return new Promise((resolve, reject) => {
    crypto.scrypt(password, salt, 64, (err, key) => {
      if (err) return reject(err);
      resolve(key.toString("hex"));
    });
  });
}

const sessions = new Map();

app.post("/api/register", async (req, res) => {
  try {
    const { name, email, password } = req.body;

    if (!name || !email || !password) {
      return res.status(400).json({
        error: "Заполни все поля"
      });
    }

    if (password.length < 6) {
      return res.status(400).json({
        error: "Пароль должен содержать минимум 6 символов"
      });
    }

    const users = readUsers();

    if (users.some(u => u.email === email.toLowerCase())) {
      return res.status(409).json({
        error: "Этот email уже зарегистрирован"
      });
    }

    const salt = crypto.randomBytes(16).toString("hex");
    const passwordHash = await hashPassword(password, salt);

    const user = {
      id: crypto.randomUUID(),
      name: String(name).trim().slice(0, 40),
      email: email.toLowerCase().trim(),
      salt,
      passwordHash,
      createdAt: new Date().toISOString()
    };

    users.push(user);
    saveUsers(users);

    const token = createToken();

    sessions.set(token, {
      id: user.id,
      name: user.name,
      email: user.email
    });

    res.json({
      success: true,
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email
      }
    });

  } catch (error) {
    console.error("REGISTER ERROR:", error);
    res.status(500).json({ error: "Ошибка регистрации" });
  }
});

app.post("/api/login", async (req, res) => {
  try {
    const { email, password } = req.body;

    if (!email || !password) {
      return res.status(400).json({
        error: "Введи email и пароль"
      });
    }

    const users = readUsers();

    const user = users.find(
      u => u.email === email.toLowerCase().trim()
    );

    if (!user) {
      return res.status(401).json({
        error: "Неверный email или пароль"
      });
    }

    const passwordHash = await hashPassword(password, user.salt);

    if (passwordHash !== user.passwordHash) {
      return res.status(401).json({
        error: "Неверный email или пароль"
      });
    }

    const token = createToken();

    sessions.set(token, {
      id: user.id,
      name: user.name,
      email: user.email
    });

    res.json({
      success: true,
      token,
      user: {
        id: user.id,
        name: user.name,
        email: user.email
      }
    });

  } catch (error) {
    console.error("LOGIN ERROR:", error);
    res.status(500).json({ error: "Ошибка входа" });
  }
});

app.get("/api/me", (req, res) => {
  const token = (req.headers.authorization || "").replace("Bearer ", "");
  const user = sessions.get(token);

  if (!user) {
    return res.status(401).json({
      error: "Необходимо войти в аккаунт"
    });
  }

  res.json({ user });
});

// ===============================
// ВЫХОД
// ===============================

app.post("/api/logout", (req, res) => {
  const token = (req.headers.authorization || "").replace("Bearer ", "");
  sessions.delete(token);

  res.json({ success: true });
});

// ===============================
// GEMINI AI — ЧАТ
// ===============================

app.post("/api/chat", async (req, res) => {
  try {
    if (!GEMINI_API_KEY) {
      return res.status(500).json({
        error: "API-ключ Gemini не настроен в Render"
      });
    }

    const { message, history = [], image } = req.body;

    if ((!message || !String(message).trim()) && !image) {
      return res.status(400).json({
        error: "Напиши сообщение"
      });
    }

    const contents = [];

    // Предыдущие сообщения
    const previousMessages = Array.isArray(history)
      ? history.slice(-12)
      : [];

    for (const item of previousMessages) {
      if (!item || !item.content && !item.text) continue;

      const text = item.content || item.text;

      // Последнее сообщение пользователя отправим отдельно
      if (
        item.role === "user" &&
        text === message &&
        item === previousMessages[previousMessages.length - 1]
      ) {
        continue;
      }

      contents.push({
        role: item.role === "assistant" || item.role === "model"
          ? "model"
          : "user",
        parts: [{ text: String(text).slice(0, 12000) }]
      });
    }

    const parts = [];

    if (message) {
      parts.push({
        text: String(message).slice(0, 12000)
      });
    }

    // Анализ загруженного изображения
    if (image && typeof image === "string") {
      const match = image.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);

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

    const url =
      "https://generativelanguage.googleapis.com/v1beta/models/" +
      encodeURIComponent(GEMINI_MODEL) +
      ":generateContent?key=" +
      encodeURIComponent(GEMINI_API_KEY);

    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        contents,
        generationConfig: {
          temperature: 0.7,
          maxOutputTokens: 4096
        }
      }),
      signal: AbortSignal.timeout(120000)
    });

    const data = await response.json();

    if (!response.ok) {
      console.error("GEMINI ERROR:", data);

      const message =
        data.error?.message || "Ошибка Gemini API";

      return res.status(response.status).json({
        error: message
      });
    }

    const reply = data.candidates?.[0]?.content?.parts
      ?.map(part => part.text || "")
      .join("")
      .trim();

    if (!reply) {
      return res.status(502).json({
        error: "Gemini не вернул текстовый ответ"
      });
    }

    res.json({
      success: true,
      reply,
      model: GEMINI_MODEL
    });

  } catch (error) {
    console.error("CHAT ERROR:", error);

    res.status(500).json({
      error: error.name === "TimeoutError"
        ? "Превышено время ожидания ответа"
        : "Ошибка сервера: " + error.message
    });
  }
});

// ===============================
// CLOUDFLARE — ГЕНЕРАЦИЯ ИЗОБРАЖЕНИЙ
// ===============================

app.post("/api/generate-image", async (req, res) => {
  try {
    if (!CLOUDFLARE_IMAGE_URL) {
      return res.status(500).json({
        error: "CLOUDFLARE_IMAGE_URL не настроен в Render"
      });
    }

    const { prompt } = req.body;

    if (!prompt || !String(prompt).trim()) {
      return res.status(400).json({
        error: "Напиши описание изображения"
      });
    }

    const response = await fetch(CLOUDFLARE_IMAGE_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        prompt: String(prompt).slice(0, 1500)
      }),
      signal: AbortSignal.timeout(120000)
    });

    const contentType = response.headers.get("content-type") || "";

    if (!response.ok) {
      const errorText = await response.text();

      console.error("IMAGE ERROR:", errorText);

      return res.status(response.status).json({
        error: "Cloudflare не смог создать изображение"
      });
    }

    // Если Worker вернул JSON
    if (contentType.includes("application/json")) {
      const data = await response.json();

      const image =
        data.image ||
        data.imageUrl ||
        data.url ||
        data.result?.image ||
        data.result?.url;

      if (image) {
        let imageResult = image;

        // Если Worker вернул base64 без data URL
        if (
          typeof imageResult === "string" &&
          !imageResult.startsWith("data:") &&
          !imageResult.startsWith("http")
        ) {
          imageResult = "data:image/png;base64," + imageResult;
        }

        return res.json({
          success: true,
          image: imageResult
        });
      }

      return res.status(502).json({
        error: "Worker не вернул изображение в ожидаемом формате"
      });
    }

    // Если Worker вернул изображение напрямую
    const buffer = Buffer.from(await response.arrayBuffer());
    const mime = contentType.split(";")[0] || "image/png";

    res.json({
      success: true,
      image: "data:" + mime + ";base64," + buffer.toString("base64")
    });

  } catch (error) {
    console.error("IMAGE GENERATION ERROR:", error);

    res.status(500).json({
      error: error.name === "TimeoutError"
        ? "Генерация заняла слишком много времени"
        : "Ошибка генерации: " + error.message
    });
  }
});

// ===============================
// ПРОВЕРКА СЕРВЕРА
// ===============================

app.get("/api/health", (req, res) => {
  res.json({
    name: "GeniusAI",
    status: "online",
    chatConfigured: Boolean(GEMINI_API_KEY),
    imageConfigured: Boolean(CLOUDFLARE_IMAGE_URL),
    model: GEMINI_MODEL
  });
});

// ===============================
// ЗАПУСК
// ===============================

app.listen(PORT, "0.0.0.0", () => {
  console.log("GeniusAI is running on port " + PORT);
});

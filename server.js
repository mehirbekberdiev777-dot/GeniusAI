
const express = require("express");
const cors = require("cors");

const app = express();

app.use(cors());
app.use(express.json({ limit: "15mb" }));

// API KEYS
const API_KEY = process.env.GEMINI_API_KEY;
const CLOUDFLARE_IMAGE_URL = process.env.CLOUDFLARE_IMAGE_URL;

// CHAT MODEL
const CHAT_MODEL = "gemini-3.8-flash";

// HOME
app.get("/", (req, res) => {
  res.json({
    name: "GeniusAI",
    status: "online",
    chat: Boolean(API_KEY),
    imageGeneration: Boolean(CLOUDFLARE_IMAGE_URL)
  });
});

// HEALTH CHECK
app.get("/api/health", (req, res) => {
  res.json({
    status: "ok",
    chat: Boolean(API_KEY),
    image: Boolean(CLOUDFLARE_IMAGE_URL)
  });
});

// CHAT API
app.post("/api/chat", async (req, res) => {
  try {
    if (!API_KEY) {
      return res.status(500).json({
        error: "GEMINI_API_KEY не настроен."
      });
    }

    const message = String(req.body?.message || "").trim();
    const history = Array.isArray(req.body?.history)
      ? req.body.history
      : [];

    if (!message) {
      return res.status(400).json({
        error: "Напиши сообщение."
      });
    }

    const contents = [
      ...history
        .filter(item => item && item.content)
        .map(item => ({
          role:
            item.role === "assistant" || item.role === "model"
              ? "model"
              : "user",
          parts: [{ text: String(item.content) }]
        })),

      {
        role: "user",
        parts: [{ text: message }]
      }
    ];

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${CHAT_MODEL}:generateContent?key=${API_KEY}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ contents }),
        signal: AbortSignal.timeout(60000)
      }
    );

    const data = await response.json();

    if (!response.ok) {
      console.error("Gemini error:", data);

      return res.status(response.status).json({
        error:
          data.error?.message ||
          "Ошибка Gemini. Попробуй позже."
      });
    }

    const reply = data.candidates?.[0]?.content?.parts
      ?.map(part => part.text || "")
      .join("")
      .trim();

    if (!reply) {
      return res.status(502).json({
        error: "Gemini не вернул текстовый ответ."
      });
    }

    return res.json({ reply });

  } catch (error) {
    console.error("Chat error:", error);

    return res.status(500).json({
      error: "Ошибка сервера чата."
    });
  }
});

// IMAGE GENERATION API
app.post("/api/generate-image", async (req, res) => {
  try {
    if (!CLOUDFLARE_IMAGE_URL) {
      return res.status(500).json({
        error: "CLOUDFLARE_IMAGE_URL не настроен."
      });
    }

    const prompt = String(req.body?.prompt || "").trim();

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
      body: JSON.stringify({ prompt }),
      signal: AbortSignal.timeout(120000)
    });

    const responseText = await response.text();

    let data;

    try {
      data = JSON.parse(responseText);
    } catch {
      console.error("Cloudflare returned non-JSON:", responseText.slice(0, 500));

      return res.status(502).json({
        error: "Cloudflare вернул неправильный ответ."
      });
    }

    if (!response.ok) {
      console.error("Cloudflare error:", data);

      return res.status(response.status).json({
        error:
          data.error ||
          data.message ||
          "Ошибка генерации изображения."
      });
    }

    return res.json(data);

  } catch (error) {
    console.error("Image error:", error);

    return res.status(500).json({
      error:
        error.name === "TimeoutError"
          ? "Генерация заняла слишком много времени."
          : error.message || "Ошибка генерации изображения."
    });
  }
});

// 404
app.use((req, res) => {
  res.status(404).json({
    error: "Маршрут не найден."
  });
});

// START SERVER
const PORT = process.env.PORT || 3000;

app.listen(PORT, "0.0.0.0", () => {
  console.log("GeniusAI запущен на порту " + PORT);
});

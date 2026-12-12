
const express = require("express");
const cors = require("cors");

const app = express();

app.use(cors());
app.use(express.json({ limit: "15mb" }));

const API_KEY = process.env.GEMINI_API_KEY;
const CLOUDFLARE_IMAGE_URL = process.env.CLOUDFLARE_IMAGE_URL;

const CHAT_MODEL = "gemini-3.8-flash";

// Главная
app.get("/", (req, res) => {
  res.json({
    name: "GeniusAI",
    status: "online",
    imageGeneration: Boolean(CLOUDFLARE_IMAGE_URL)
  });
});

// Проверка сервера
app.get("/api/health", (req, res) => {
  res.json({
    status: "ok",
    chat: Boolean(API_KEY),
    image: Boolean(CLOUDFLARE_IMAGE_URL)
  });
});

// AI CHAT
app.post("/api/chat", async (req, res) => {
  try {
    if (!API_KEY) {
      return res.status(500).json({
        error: "GEMINI_API_KEY не настроен."
      });
    }

    const { message, history = [] } = req.body;

    if (!message) {
      return res.status(400).json({
        error: "Напиши сообщение."
      });
    }

    const contents = [
      ...history.map(item => ({
        role: item.role === "assistant" || item.role === "model"
          ? "model"
          : "user",
        parts: [{ text: String(item.content || item.text || "") }]
      })).filter(item => item.parts[0].text),

      {
        role: "user",
        parts: [{ text: String(message) }]
      }
    ];

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${CHAT_MODEL}:generateContent?key=${API_KEY}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ contents })
      }
    );

    const data = await response.json();

    if (!response.ok) {
      return res.status(response.status).json({
        error: data.error?.message || "Ошибка Gemini."
      });
    }

    const reply = data.candidates?.[0]?.content?.parts
      ?.map(part => part.text || "")
      .join("") || "Модель не вернула ответ.";

    res.json({ reply });

  } catch (error) {
    console.error("Chat error:", error);

    res.status(500).json({
      error: "Ошибка сервера чата."
    });
  }
});

// IMAGE GENERATION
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

    const data = await response.json();

    if (!response.ok) {
      return res.status(response.status).json({
        error: data.error || "Ошибка Cloudflare AI."
      });
    }

    res.json(data);

  } catch (error) {
    console.error("Image error:", error);

    res.status(500).json({
      error: error.message || "Ошибка генерации изображения."
    });
  }
});

// START SERVER
const PORT = process.env.PORT || 3000;

app.listen(PORT, "0.0.0.0", () => {
  console.log(`GeniusAI запущен на порту ${PORT}`);
});

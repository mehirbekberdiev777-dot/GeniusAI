
const express = require("express");
const cors = require("cors");

const app = express();

app.use(cors());
app.use(express.json({ limit: "20mb" }));

// ENVIRONMENT VARIABLES
const SAMBANOVA_API_KEY = process.env.SAMBANOVA_API_KEY;
const CLOUDFLARE_IMAGE_URL = process.env.CLOUDFLARE_IMAGE_URL;

// MODELS
const CHAT_MODEL = process.env.SAMBANOVA_MODEL || "GLM-5.3";
const VISION_MODEL =
  process.env.SAMBANOVA_VISION_MODEL || "MiniMax-M3.1-Flash";

const SAMBANOVA_URL =
  "https://api.sambanova.ai/v1/chat/completions";

// HOME
app.get("/", (req, res) => {
  res.json({
    name: "GeniusAI",
    status: "online",
    chat: Boolean(SAMBANOVA_API_KEY),
    images: Boolean(CLOUDFLARE_IMAGE_URL),
    provider: "SambaNova"
  });
});

// HEALTH
app.get("/api/health", (req, res) => {
  res.json({
    status: "ok",
    chat: Boolean(SAMBANOVA_API_KEY),
    image: Boolean(CLOUDFLARE_IMAGE_URL),
    provider: "SambaNova"
  });
});

// AVAILABLE BUILT-IN TOOLS
app.get("/api/tools", (req, res) => {
  res.json({
    tools: [
      "chat",
      "image-generation",
      "camera",
      "voice-input",
      "voice-output",
      "file-attachments",
      "chat-history",
      "export"
    ]
  });
});

// CHAT
app.post("/api/chat", async (req, res) => {
  try {
    if (!SAMBANOVA_API_KEY) {
      return res.status(500).json({
        error: "SAMBANOVA_API_KEY не настроен в Render."
      });
    }

    const message = String(req.body?.message || "").trim();
    const history = Array.isArray(req.body?.history)
      ? req.body.history
      : [];

    const image = req.body?.image || null;

    if (!message && !image) {
      return res.status(400).json({
        error: "Напиши сообщение или прикрепи изображение."
      });
    }

    const messages = [
      {
        role: "system",
        content:
          "You are GeniusAI, a helpful multilingual assistant. " +
          "Reply in the language used by the user. " +
          "Be clear, friendly, accurate and useful."
      },

      ...history.slice(-20).map(item => ({
        role:
          item.role === "assistant" ? "assistant" : "user",
        content: String(item.content || "")
      }))
    ];

    let userContent = message || "Опиши это изображение.";

    if (image) {
      if (
        typeof image !== "string" ||
        !image.startsWith("data:image/")
      ) {
        return res.status(400).json({
          error: "Неправильный формат изображения."
        });
      }

      userContent = [
        {
          type: "text",
          text: message || "Опиши изображение."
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
      content: userContent
    });

    const model = image ? VISION_MODEL : CHAT_MODEL;

    const response = await fetch(SAMBANOVA_URL, {
      method: "POST",
      headers: {
        "Authorization": `Bearer ${SAMBANOVA_API_KEY}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model,
        messages,
        temperature: 0.4,
        max_tokens: 2048,
        stream: false
      }),
      signal: AbortSignal.timeout(90000)
    });

    const data = await response.json();

    if (!response.ok) {
      console.error("SambaNova error:", data);

      return res.status(response.status).json({
        error:
          data.error?.message ||
          data.message ||
          "Ошибка SambaNova."
      });
    }

    const reply =
      data.choices?.[0]?.message?.content;

    if (!reply) {
      return res.status(502).json({
        error: "ИИ не вернул ответ."
      });
    }

    return res.json({
      reply:
        typeof reply === "string"
          ? reply
          : JSON.stringify(reply),
      model
    });

  } catch (error) {
    console.error("Chat error:", error);

    return res.status(500).json({
      error:
        error.name === "TimeoutError"
          ? "ИИ отвечает слишком долго. Попробуй ещё раз."
          : "Ошибка подключения к SambaNova."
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

    const raw = await response.text();

    let data;

    try {
      data = JSON.parse(raw);
    } catch {
      return res.status(502).json({
        error: "Cloudflare вернул неправильный ответ."
      });
    }

    if (!response.ok) {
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
          ? "Генерация изображения заняла слишком много времени."
          : "Ошибка генерации изображения."
    });
  }
});

// 404
app.use((req, res) => {
  res.status(404).json({
    error: "Маршрут не найден."
  });
});

// START
const PORT = process.env.PORT || 3000;

app.listen(PORT, "0.0.0.0", () => {
  console.log("GeniusAI запущен на порту " + PORT);
});

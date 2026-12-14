
const express = require("express");
const cors = require("cors");

const app = express();

app.use(cors());
app.use(express.json({ limit: "20mb" }));

const API_KEY = process.env.GEMINI_API_KEY;
const CHAT_MODEL = process.env.GEMINI_MODEL || "gemini-3.8-flash";
const CLOUDFLARE_IMAGE_URL = process.env.CLOUDFLARE_IMAGE_URL;

const TIMEOUT = 180000;

// Главная страница
app.get("/", (req, res) => {
  res.json({
    name: "GeniusAI",
    status: "online",
    provider: "Gemini"
  });
});

// Проверка сервера
app.get("/api/health", (req, res) => {
  res.json({
    status: "ok",
    chat: Boolean(API_KEY),
    image: Boolean(CLOUDFLARE_IMAGE_URL),
    provider: "Gemini",
    model: CHAT_MODEL
  });
});

// ЧАТ GENIUSAI
app.post("/api/chat", async (req, res) => {
  try {
    if (!API_KEY) {
      return res.status(500).json({
        error: "GEMINI_API_KEY не найден в Render Environment."
      });
    }

    const { message, history = [], image } = req.body;

    if (!message && !image) {
      return res.status(400).json({
        error: "Напиши сообщение."
      });
    }

    const contents = [];

    // История диалога
    if (Array.isArray(history)) {
      for (const item of history.slice(-12)) {
        if (!item.content) continue;

        contents.push({
          role:
            item.role === "assistant" || item.role === "model"
              ? "model"
              : "user",
          parts: [
            {
              text: String(item.content).slice(0, 5000)
            }
          ]
        });
      }
    }

    // Новое сообщение
    const parts = [];

    if (message) {
      parts.push({
        text: String(message)
      });
    }

    // Прикреплённое изображение
    if (image && image.includes(",")) {
      const [header, base64] = image.split(",", 2);
      const mimeType = header.match(/data:(.*?);base64/)?.[1];

      if (mimeType && base64) {
        parts.push({
          inline_data: {
            mime_type: mimeType,
            data: base64
          }
        });
      }
    }

    contents.push({
      role: "user",
      parts
    });

    console.log("GeniusAI: отправка запроса Gemini...");

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${CHAT_MODEL}:generateContent?key=${API_KEY}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          contents,
          generationConfig: {
            maxOutputTokens: 2048,
            temperature: 0.7
          }
        }),
        signal: AbortSignal.timeout(TIMEOUT)
      }
    );

    const data = await response.json();

    if (!response.ok) {
      console.error("Gemini error:", data);

      if (response.status === 429) {
        return res.status(429).json({
          error: "Лимит Gemini исчерпан. Попробуй позже."
        });
      }

      if (response.status === 503) {
        return res.status(503).json({
          error: "Gemini сейчас перегружен. Попробуй немного позже."
        });
      }

      return res.status(response.status).json({
        error: data.error?.message || "Ошибка Gemini."
      });
    }

    const reply = data.candidates?.[0]?.content?.parts
      ?.map(part => part.text || "")
      .join("")
      .trim();

    if (!reply) {
      console.error("Gemini returned no text:", data);

      return res.status(502).json({
        error: "Gemini не вернул ответ. Попробуй ещё раз."
      });
    }

    console.log("GeniusAI: ответ получен.");

    return res.json({
      reply
    });

  } catch (error) {
    console.error("Chat error:", error);

    if (error.name === "TimeoutError" || error.name === "AbortError") {
      return res.status(504).json({
        error: "Gemini отвечает слишком долго. Попробуй ещё раз позже."
      });
    }

    return res.status(500).json({
      error: "Ошибка сервера: " + error.message
    });
  }
});

// ГЕНЕРАЦИЯ ИЗОБРАЖЕНИЙ
app.post("/api/generate-image", async (req, res) => {
  try {
    if (!CLOUDFLARE_IMAGE_URL) {
      return res.status(500).json({
        error: "CLOUDFLARE_IMAGE_URL не найден."
      });
    }

    const { prompt } = req.body;

    if (!prompt) {
      return res.status(400).json({
        error: "Напиши описание изображения."
      });
    }

    console.log("GeniusAI: создание изображения...");

    const response = await fetch(CLOUDFLARE_IMAGE_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json"
      },
      body: JSON.stringify({ prompt }),
      signal: AbortSignal.timeout(TIMEOUT)
    });

    const contentType = response.headers.get("content-type") || "";

    if (!response.ok) {
      const errorText = await response.text();

      console.error("Cloudflare error:", errorText);

      return res.status(response.status).json({
        error: "Не удалось создать изображение."
      });
    }

    if (contentType.includes("application/json")) {
      const data = await response.json();
      return res.json(data);
    }

    if (contentType.startsWith("image/")) {
      const buffer = Buffer.from(await response.arrayBuffer());

      return res.json({
        image: `data:${contentType};base64,${buffer.toString("base64")}`
      });
    }

    return res.status(502).json({
      error: "Неизвестный формат ответа Cloudflare."
    });

  } catch (error) {
    console.error("Image error:", error);

    return res.status(500).json({
      error: "Ошибка генерации изображения: " + error.message
    });
  }
});

// ЗАПУСК
const PORT = process.env.PORT || 3000;

app.listen(PORT, "0.0.0.0", () => {
  console.log("================================");
  console.log("       GENIUSAI ONLINE");
  console.log("       Provider: Gemini");
  console.log("       Image: Cloudflare");
  console.log("================================");
});


const express = require("express");
const cors = require("cors");

const app = express();

app.use(cors());
app.use(express.json({ limit: "20mb" }));

const API_KEY = process.env.GEMINI_API_KEY;
const CHAT_MODEL = process.env.GEMINI_MODEL || "gemini-3.8-flash";
const CLOUDFLARE_IMAGE_URL = process.env.CLOUDFLARE_IMAGE_URL;

app.get("/", (req, res) => {
  res.json({
    name: "GeniusAI",
    status: "online",
    provider: "Gemini"
  });
});

app.get("/api/health", (req, res) => {
  res.json({
    status: "ok",
    chat: Boolean(API_KEY),
    image: Boolean(CLOUDFLARE_IMAGE_URL),
    provider: "Gemini"
  });
});

app.post("/api/chat", async (req, res) => {
  try {
    if (!API_KEY) {
      return res.status(500).json({
        error: "Не добавлен GEMINI_API_KEY в Render."
      });
    }

    const { message, history = [], image } = req.body;

    if (!message && !image) {
      return res.status(400).json({
        error: "Напиши сообщение."
      });
    }

    const contents = [];

    for (const item of history.slice(-20)) {
      if (!item.content) continue;

      contents.push({
        role: item.role === "assistant" || item.role === "model"
          ? "model"
          : "user",
        parts: [{ text: String(item.content) }]
      });
    }

    const parts = [];

    if (message) {
      parts.push({ text: String(message) });
    }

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

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${CHAT_MODEL}:generateContent?key=${API_KEY}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ contents }),
        signal: AbortSignal.timeout(90000)
      }
    );

    const data = await response.json();

    if (!response.ok) {
      console.error("Gemini error:", data);

      if (response.status === 429) {
        return res.status(429).json({
          error: "Бесплатная квота Gemini исчерпана. Попробуй позже, когда лимит обновится."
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
      return res.status(502).json({
        error: "Gemini не вернул текстовый ответ."
      });
    }

    res.json({ reply });

  } catch (error) {
    console.error("Chat error:", error);
    res.status(500).json({
      error: "Ошибка сервера: " + error.message
    });
  }
});

app.post("/api/generate-image", async (req, res) => {
  try {
    if (!CLOUDFLARE_IMAGE_URL) {
      return res.status(500).json({
        error: "Не добавлен CLOUDFLARE_IMAGE_URL."
      });
    }

    const { prompt } = req.body;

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
      signal: AbortSignal.timeout(90000)
    });

    const contentType = response.headers.get("content-type") || "";

    if (!response.ok) {
      const errorText = await response.text();
      console.error("Image error:", errorText);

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
      error: "Cloudflare вернул неизвестный формат."
    });

  } catch (error) {
    console.error("Image error:", error);
    res.status(500).json({
      error: "Ошибка генерации: " + error.message
    });
  }
});

const PORT = process.env.PORT || 3000;

app.listen(PORT, "0.0.0.0", () => {
  console.log("GeniusAI server running on port " + PORT);
});

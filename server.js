
const express = require("express");
const cors = require("cors");

const app = express();

app.use(cors());
app.use(express.json({ limit: "15mb" }));

const GEMINI_API_KEY = process.env.GEMINI_API_KEY;
const POLLINATIONS_API_KEY = process.env.POLLINATIONS_API_KEY;

const CHAT_MODEL = "gemini-3.8-flash";
const IMAGE_MODEL = "black-forest-labs/flux.1-schnell";

app.get("/", (req, res) => {
  res.json({
    name: "GeniusAI",
    status: "online",
    imageGenerator: "Pollinations"
  });
});

app.get("/api/health", (req, res) => {
  res.json({ status: "online" });
});

// ==========================
// GEMINI CHAT
// ==========================

app.post("/api/chat", async (req, res) => {
  try {
    if (!GEMINI_API_KEY) {
      return res.status(500).json({
        error: "GEMINI_API_KEY не настроен в Render."
      });
    }

    const { message, image, history } = req.body;

    let contents = Array.isArray(history)
      ? history.slice(-16).map(item => ({
          role: item.role === "assistant" ? "model" : "user",
          parts: [{ text: String(item.content || "") }]
        }))
      : [];

    const last = contents[contents.length - 1];

    if (last && last.role === "user") {
      last.parts = [{
        text: String(message || "Посмотри на изображение.")
      }];
    } else {
      contents.push({
        role: "user",
        parts: [{
          text: String(message || "Посмотри на изображение.")
        }]
      });
    }

    if (image && typeof image === "string" && image.startsWith("data:")) {
      const match = image.match(
        /^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/
      );

      if (match) {
        contents[contents.length - 1].parts.push({
          inlineData: {
            mimeType: match[1],
            data: match[2]
          }
        });
      }
    }

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${CHAT_MODEL}:generateContent?key=${GEMINI_API_KEY}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{
              text: "Ты GeniusAI — дружелюбный и умный помощник. Отвечай на языке пользователя. Если пользователь пишет на узбекском, отвечай на узбекском. Если на русском — на русском."
            }]
          },
          contents,
          generationConfig: {
            temperature: 0.8,
            maxOutputTokens: 4096
          }
        })
      }
    );

    const data = await response.json();

    if (!response.ok) {
      console.error("Gemini error:", data);

      return res.status(response.status).json({
        error: data.error?.message || "Ошибка Gemini."
      });
    }

    const reply = data.candidates?.[0]?.content?.parts
      ?.map(part => part.text || "")
      .join("")
      .trim();

    if (!reply) {
      return res.status(500).json({
        error: "Модель не вернула ответ."
      });
    }

    res.json({ reply });

  } catch (error) {
    console.error("Chat error:", error);

    res.status(500).json({
      error: error.message || "Ошибка чата."
    });
  }
});

// ==========================
// POLLINATIONS IMAGE GENERATOR
// ==========================

app.post("/api/generate-image", async (req, res) => {
  try {
    if (!POLLINATIONS_API_KEY) {
      return res.status(503).json({
        error: "Добавь POLLINATIONS_API_KEY в Render Environment."
      });
    }

    const prompt = String(req.body?.prompt || "").trim();

    if (!prompt) {
      return res.status(400).json({
        error: "Напиши описание изображения."
      });
    }

    if (prompt.length > 2000) {
      return res.status(400).json({
        error: "Максимум 2000 символов."
      });
    }

    console.log("Pollinations image request:", prompt);

    const url =
      "https://gen.pollinations.ai/image/" +
      encodeURIComponent(prompt) +
      "?model=" +
      encodeURIComponent(IMAGE_MODEL);

    const response = await fetch(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${POLLINATIONS_API_KEY}`
      },
      signal: AbortSignal.timeout(120000)
    });

    const contentType = response.headers.get("content-type") || "";

    if (!response.ok || !contentType.startsWith("image/")) {
      const errorText = await response.text();

      console.error("Pollinations error:", errorText.slice(0, 2000));

      let errorMessage = "Pollinations не смог создать изображение.";

      try {
        const errorData = JSON.parse(errorText);
        errorMessage =
          errorData.error?.message ||
          errorData.message ||
          errorMessage;
      } catch {}

      return res.status(response.status || 502).json({
        error: errorMessage
      });
    }

    const buffer = Buffer.from(await response.arrayBuffer());

    if (!buffer.length) {
      return res.status(502).json({
        error: "Сервис вернул пустое изображение."
      });
    }

    if (buffer.length > 10 * 1024 * 1024) {
      return res.status(502).json({
        error: "Изображение слишком большое."
      });
    }

    const mimeType = contentType.split(";")[0];

    console.log("Pollinations image generated!");

    return res.json({
      reply: "Готово! 🎨",
      image: `data:${mimeType};base64,${buffer.toString("base64")}`
    });

  } catch (error) {
    console.error("Image generation error:", error);

    res.status(
      error.name === "TimeoutError" ? 504 : 500
    ).json({
      error: error.name === "TimeoutError"
        ? "Генерация заняла слишком много времени."
        : error.message || "Ошибка генерации изображения."
    });
  }
});

// ==========================
// START SERVER
// ==========================

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log("GeniusAI server started on port " + PORT);
});

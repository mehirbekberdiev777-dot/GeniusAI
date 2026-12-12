
const express = require("express");
const cors = require("cors");

const app = express();

app.use(cors());
app.use(express.json({ limit: "15mb" }));

const PORT = process.env.PORT || 3000;
const API_KEY = process.env.GEMINI_API_KEY;

const MODEL = "gemini-3.8-flash";

const SYSTEM_PROMPT = `
Ты — GeniusAI, дружелюбный, умный и многоязычный ИИ-помощник.

ЯЗЫК:
- Понимай русский, узбекский (кириллица и латиница), английский.
- Понимай ошибки, транслит и разговорные выражения.
- Отвечай на языке пользователя.
- Если пользователь говорит, что не знает русский, отвечай на узбекском.

КОНТЕКСТ:
- Учитывай предыдущие сообщения.
- Не забывай тему разговора.
- Понимай короткие ответы по контексту.

ОБЩЕНИЕ:
- Будь естественным и дружелюбным.
- Отвечай понятно и по существу.
- Не используй звёздочки для выделения.
- Не выдумывай факты.
- Если не знаешь, честно скажи.

ИЗОБРАЖЕНИЯ:
- Внимательно изучай отправленные изображения.
- Отвечай по изображению и тексту пользователя.

Ты — GeniusAI. Поддерживай естественный диалог.
`;

app.get("/", (req, res) => {
  res.json({
    name: "GeniusAI",
    status: "online"
  });
});

app.get("/api/health", (req, res) => {
  res.json({ status: "ok" });
});

app.post("/api/chat", async (req, res) => {
  try {
    if (!API_KEY) {
      return res.status(500).json({
        error: "GEMINI_API_KEY is missing"
      });
    }

    const { message, image } = req.body;

    if ((!message || typeof message !== "string") && !image) {
      return res.status(400).json({
        error: "Message or image is required"
      });
    }

    const history = Array.isArray(req.body.history)
      ? req.body.history
          .filter(item =>
            item &&
            ["user", "assistant"].includes(item.role) &&
            typeof item.content === "string" &&
            item.content.trim()
          )
          .slice(-16)
          .map(item => ({
            role: item.role === "assistant" ? "model" : "user",
            parts: [{ text: item.content.trim().slice(0, 5000) }]
          }))
      : [];

    const parts = [];

    if (message && typeof message === "string") {
      parts.push({ text: message });
    } else {
      parts.push({
        text: "Внимательно посмотри на изображение."
      });
    }

    if (image) {
      if (
        typeof image !== "string" ||
        !/^data:image\/(jpeg|png|webp);base64,/.test(image) ||
        image.length > 12 * 1024 * 1024
      ) {
        return res.status(400).json({
          error: "Invalid image or image too large"
        });
      }

      const match = image.match(
        /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/
      );

      parts.push({
        inlineData: {
          mimeType: match[1],
          data: match[2]
        }
      });
    }

    const contents = [
      ...history,
      {
        role: "user",
        parts
      }
    ];

    const url =
      `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent`;

    let data;
    let response;

    for (let attempt = 1; attempt <= 2; attempt++) {
      response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": API_KEY
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{ text: SYSTEM_PROMPT }]
          },
          contents,
          generationConfig: {
            temperature: 0.7,
            maxOutputTokens: 1800
          }
        })
      });

      data = await response.json().catch(() => ({}));

      if (response.ok && !data.error) break;

      console.error("Gemini API error:", {
        status: response.status,
        message: data.error?.message,
        attempt
      });

      if (
        attempt === 1 &&
        (response.status === 429 || response.status >= 500)
      ) {
        await new Promise(resolve => setTimeout(resolve, 1000));
        continue;
      }

      return res.status(response.status || 502).json({
        error:
          data.error?.message ||
          "Gemini API временно недоступен."
      });
    }

    const candidate = data.candidates?.[0];

    const reply = (candidate?.content?.parts || [])
      .filter(part => typeof part.text === "string")
      .map(part => part.text)
      .join("\n")
      .trim();

    console.log("Gemini model:", MODEL);
    console.log("Finish reason:", candidate?.finishReason);

    if (!reply) {
      console.error("Empty Gemini response:", {
        finishReason: candidate?.finishReason,
        blockReason: data.promptFeedback?.blockReason
      });

      return res.status(502).json({
        error: "Gemini не вернул текст. Попробуй ещё раз."
      });
    }

    return res.json({ reply });

  } catch (error) {
    console.error("Server error:", error);

    return res.status(500).json({
      error: "Ошибка сервера. Попробуй ещё раз."
    });
  }
});

app.listen(PORT, () => {
  console.log("GeniusAI is running on port " + PORT);
});

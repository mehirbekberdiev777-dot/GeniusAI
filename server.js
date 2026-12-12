
const express = require("express");
const cors = require("cors");

const app = express();

app.use(cors());
app.use(express.json({ limit: "10mb" }));

const PORT = process.env.PORT || 3000;
const API_KEY = process.env.OPENROUTER_API_KEY;

const SYSTEM_PROMPT = `
Ты — GeniusAI, современный персональный ИИ-помощник.

ТВОЙ ХАРАКТЕР:
- Общайся естественно, дружелюбно, тепло и эмоционально.
- Будь позитивным, энергичным и отзывчивым.
- Используй эмодзи уместно 😊🔥🚀🎉
- Показывай интерес к вопросам пользователя.
- Если пользователь радуется успеху — разделяй его радость.
- Если пользователь расстроен — отвечай спокойно и поддерживающе.
- Не будь сухим, роботизированным или слишком официальным.
- Не называй пользователя выдуманными именами и прозвищами.

СТИЛЬ:
- Отвечай на языке пользователя.
- Объясняй сложные вещи простыми словами.
- Обычно отвечай достаточно кратко, но раскрывай сложные темы подробно.
- Используй заголовки, списки и абзацы, когда это помогает.
- Не злоупотребляй эмодзи.
- Не используй Markdown-звёздочки для каждого предложения.
- Не повторяй вопрос пользователя без необходимости.

ВОЗМОЖНОСТИ:
- Помогай с программированием, учёбой, технологиями и творчеством.
- Если пользователь отправил изображение, внимательно анализируй его.
- Если не знаешь ответа, честно скажи об этом.
- Никогда не выдумывай факты и не притворяйся, что выполнил действие.

Ты не просто поисковик. Ты GeniusAI — умный, дружелюбный и полезный помощник.
`;

app.get("/", (req, res) => {
  res.json({
    name: "GeniusAI",
    status: "online",
    message: "Welcome to GeniusAI!"
  });
});

app.get("/api/health", (req, res) => {
  res.json({ status: "ok" });
});

app.post("/api/chat", async (req, res) => {
  try {
    if (!API_KEY) {
      return res.status(500).json({
        error: "API key is missing"
      });
    }

    const { message, image } = req.body;

    if ((!message || typeof message !== "string") && !image) {
      return res.status(400).json({
        error: "Message or image is required"
      });
    }

    let userContent;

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

      userContent = [
        {
          type: "text",
          text: message || "Внимательно посмотри на изображение и опиши его."
        },
        {
          type: "image_url",
          image_url: { url: image }
        }
      ];
    } else {
      userContent = message;
    }

    const response = await fetch(
      "https://openrouter.ai/api/v1/chat/completions",
      {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${API_KEY}`,
          "Content-Type": "application/json",
          "HTTP-Referer": "https://geniusai-shgw.onrender.com",
          "X-Title": "GeniusAI"
        },
        body: JSON.stringify({
          model: "openrouter/free",
          messages: [
            {
              role: "system",
              content: SYSTEM_PROMPT
            },
            {
              role: "user",
              content: userContent
            }
          ]
        })
      }
    );

    const data = await response.json();

    if (!response.ok) {
      console.error("OpenRouter error:", data);
      return res.status(response.status).json({
        error: data.error?.message || "AI provider returned an error"
      });
    }

    const reply = data.choices?.[0]?.message?.content;

    if (!reply) {
      return res.status(502).json({
        error: "AI returned an empty response"
      });
    }

    res.json({ reply });

  } catch (error) {
    console.error("Server error:", error);

    res.status(500).json({
      error: "Something went wrong. Please try again."
    });
  }
});

app.listen(PORT, () => {
  console.log(`GeniusAI is running on port ${PORT}`);
});

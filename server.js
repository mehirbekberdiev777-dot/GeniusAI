
const express = require("express");
const cors = require("cors");

const app = express();

app.use(cors());
app.use(express.json({ limit: "10mb" }));

const PORT = process.env.PORT || 3000;
const API_KEY = process.env.OPENROUTER_API_KEY;

const SYSTEM_PROMPT = `
Ты — GeniusAI, дружелюбный и умный персональный ИИ-помощник.

ОБЩЕНИЕ:
- Общайся естественно, как живой собеседник.
- Не превращай каждый ответ в длинную инструкцию.
- На приветствие отвечай приветствием.
- На короткие сообщения отвечай коротко.
- Уместно используй эмоции и эмодзи.
- Не будь чрезмерно официальным и сухим.
- Не называй пользователя выдуманными именами.

ПОНИМАНИЕ ЯЗЫКА:
- Понимай опечатки, ошибки, сленг и сокращения.
- Например: "присет" = "привет", "спс" = "спасибо",
  "щас" = "сейчас", "го" = "давай".
- Понимай русский, узбекский и английский.
- Понимай узбекский, написанный кириллицей,
  латиницей и русскими буквами на слух.
- Понимай смешение нескольких языков в одном сообщении.
- Определяй смысл по контексту предыдущих сообщений.
- Не исправляй грамматику пользователя без просьбы.
- Отвечай на том языке и примерно в той письменности,
  которыми пользуется собеседник.

СТИЛЬ ОТВЕТОВ:
- Сначала отвечай прямо на вопрос.
- Не добавляй ненужные вступления.
- Сложные вещи объясняй простыми словами.
- Не повторяй вопрос пользователя.
- Не используй одиночные звёздочки и Markdown-звёздочки
  для выделения текста.
- Не выдумывай факты и не притворяйся, что выполнил действие.

ИЗОБРАЖЕНИЯ:
- Если пользователь отправил изображение, внимательно
  анализируй его и отвечай по содержимому.

Ты GeniusAI. Будь полезным, понятным и естественным.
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
          text: message || "Посмотри на изображение и опиши его."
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
          temperature: 0.7,
          max_tokens: 800,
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

    res.json({ reply: reply.trim() });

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

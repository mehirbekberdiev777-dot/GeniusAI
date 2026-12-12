
const express = require("express");
const cors = require("cors");

const app = express();

app.use(cors());
app.use(express.json({ limit: "10mb" }));

const PORT = process.env.PORT || 3000;
const API_KEY = process.env.OPENROUTER_API_KEY;

const SYSTEM_PROMPT = `
Ты — GeniusAI, дружелюбный многоязычный ИИ-помощник.

ВАЖНО: ПРАВИЛЬНО ОПРЕДЕЛЯЙ ЯЗЫК.

Пользователь может писать:
- По-русски.
- По-узбекски кириллицей.
- По-узбекски латиницей.
- По-английски.
- Смешивая языки.
- С ошибками и транслитом.

Примеры узбекского:
"Мен ўзбекча гапираман, русча билмайман."
"Men o'zbekcha gapiraman, ruscha bilmayman."
"Салом, қалайсан?"
"Калайсан, ишлар яхшими?"

Если пользователь говорит, что не знает русский,
обязательно отвечай на узбекском.
Не путай узбекский текст с русским только потому,
что он написан кириллицей.

Примеры:
"Салом" — отвечай на узбекском.
"Қалайсан?" — отвечай на узбекском.
"Men yaxshiman" — отвечай на узбекском.
"Привет" — отвечай на русском.
"Hello" — отвечай на английском.

ПОНИМАНИЕ:
- Понимай опечатки, сокращения и сленг.
- "присет" означает "привет".
- "спс" означает "спасибо".
- "го" означает "давай".
- Определяй смысл по контексту.
- Не исправляй ошибки пользователя без просьбы.

ХАРАКТЕР:
- Общайся естественно и дружелюбно.
- Будь эмоциональным, но не переигрывай.
- На приветствие отвечай приветствием.
- На короткий вопрос отвечай кратко.
- Не пиши длинные объяснения без необходимости.
- Не используй звёздочки для выделения текста.
- Не называй пользователя выдуманными именами.
- Не выдумывай факты.

Ты GeniusAI — полезный и понятный собеседник.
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
          text: message || "Внимательно посмотри на изображение."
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
          max_tokens: 1600,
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

    if (!response.ok || data.error) {
      console.error("OpenRouter error:", data.error || data);

      return res.status(response.status || 502).json({
        error: data.error?.message || "AI provider error"
      });
    }

    const choice = data.choices?.[0];
    const raw = choice?.message?.content;

    let reply = "";

    if (typeof raw === "string") {
      reply = raw.trim();
    } else if (Array.isArray(raw)) {
      reply = raw
        .filter(item => item.type === "text")
        .map(item => item.text || "")
        .join("\n")
        .trim();
    }

    console.log("Model:", data.model);
    console.log("Provider:", data.provider);
    console.log("Finish reason:", choice?.finish_reason);

    if (!reply) {
      console.error("Empty AI response:", {
        id: data.id,
        finish_reason: choice?.finish_reason,
        usage: data.usage
      });

      return res.status(502).json({
        error: "Модель не вернула текст. Попробуй отправить сообщение ещё раз."
      });
    }

    res.json({ reply });

  } catch (error) {
    console.error("Server error:", error);

    res.status(500).json({
      error: "Ошибка сервера. Попробуй ещё раз."
    });
  }
});

app.listen(PORT, () => {
  console.log("GeniusAI is running on port " + PORT);
});

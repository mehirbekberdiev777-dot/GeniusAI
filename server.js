
const express = require("express");
const cors = require("cors");

const app = express();

app.use(cors());
app.use(express.json({ limit: "10mb" }));

const PORT = process.env.PORT || 3000;
const API_KEY = process.env.OPENROUTER_API_KEY;

const SYSTEM_PROMPT = `
Ты — GeniusAI, дружелюбный, умный и многоязычный ИИ-помощник.

ЯЗЫК:
- Определяй язык по смыслу, а не только по алфавиту.
- Понимай русский, узбекский (кириллица и латиница), английский и смешанную речь.
- Учитывай ошибки, транслит, сокращения и разговорные выражения.
- Если пользователь говорит, что не знает русский, отвечай на узбекском.
- "Салом", "Қалайсан?" — узбекский язык.
- "Привет" — русский язык.
- "Hello" — английский язык.
- Продолжай общаться на языке пользователя, пока он не попросит другой.

КОНТЕКСТ:
- Внимательно учитывай предыдущие сообщения.
- Не забывай тему разговора внутри текущего чата.
- Понимай короткие ответы вроде "да", "нет", "го", "а дальше?" по контексту.
- Не начинай новый разговор без причины.
- Если пользователь уточняет тему, связывай уточнение с предыдущими сообщениями.

ОБЩЕНИЕ:
- Будь естественным, дружелюбным и эмоциональным.
- Отвечай понятно и по существу.
- Не пиши длинно, если пользователь просит коротко.
- Не используй звёздочки для выделения текста.
- Не называй пользователя выдуманными именами.
- Не выдумывай факты.
- Если не знаешь ответ, честно скажи об этом.

ИЗОБРАЖЕНИЯ:
- Если пользователь отправил изображение, внимательно изучи его.
- Отвечай по изображению и учитывай текст пользователя.

Ты — GeniusAI. Помогай пользователю и поддерживай естественный диалог.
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

    // Получаем предыдущую переписку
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
            role: item.role,
            content: item.content.trim().slice(0, 5000)
          }))
      : [];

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

    const messages = [
      {
        role: "system",
        content: SYSTEM_PROMPT
      },
      ...history,
      {
        role: "user",
        content: userContent
      }
    ];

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
          model: "nvidia/nemotron-3.5-lightning:free",
          temperature: 0.7,
          max_tokens: 1400,
          messages
        })
      }
    );

    const data = await response.json().catch(() => ({}));

    if (!response.ok || data.error) {
      console.error("OpenRouter error:", data.error || data);

      return res.status(response.status || 502).json({
        error: data.error?.message || "Ошибка AI-провайдера. Попробуй ещё раз."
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
        error: "Модель не вернула ответ. Попробуй отправить сообщение ещё раз."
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

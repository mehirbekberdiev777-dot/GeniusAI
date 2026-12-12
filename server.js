
const express = require("express");
const cors = require("cors");

const app = express();

app.use(cors());
app.use(express.json({ limit: "15mb" }));

const API_KEY = process.env.GEMINI_API_KEY;

const CHAT_MODEL = "gemini-3.8-flash";
const IMAGE_MODEL = "gemini-3.1-flash-image";

app.get("/", (req, res) => {
  res.json({
    name: "GeniusAI",
    status: "online"
  });
});

app.get("/api/health", (req, res) => {
  res.json({ status: "online" });
});

// ОБЫЧНЫЙ AI-ЧАТ
app.post("/api/chat", async (req, res) => {
  try {
    if (!API_KEY) {
      return res.status(500).json({
        error: "GEMINI_API_KEY не настроен на сервере."
      });
    }

    const { message, image, history } = req.body;

    if (!message && !image) {
      return res.status(400).json({
        error: "Сообщение пустое."
      });
    }

    const contents = Array.isArray(history)
      ? history.slice(-16).map(item => {
          const role = item.role === "assistant" ? "model" : "user";

          return {
            role,
            parts: [{ text: String(item.content || "") }]
          };
        }).filter(item => item.parts[0].text)
      : [];

    if (!contents.length) {
      contents.push({
        role: "user",
        parts: [{ text: String(message || "Посмотри на изображение.") }]
      });
    }

    if (image && contents.length) {
      const match = image.match(/^data:(image\/(?:png|jpeg|webp));base64,(.+)$/);

      if (!match) {
        return res.status(400).json({
          error: "Неподдерживаемый формат изображения."
        });
      }

      const last = contents[contents.length - 1];

      if (last.role === "user") {
        last.parts.push({
          inlineData: {
            mimeType: match[1],
            data: match[2]
          }
        });
      }
    }

    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${CHAT_MODEL}:generateContent?key=${API_KEY}`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          systemInstruction: {
            parts: [{
              text: "Ты GeniusAI — дружелюбный, умный и полезный персональный помощник. Отвечай естественно, понятно и на языке пользователя."
            }]
          },
          contents
        })
      }
    );

    const data = await response.json();

    if (!response.ok) {
      console.error("Chat API error:", data);
      return res.status(response.status).json({
        error: data.error?.message || "Ошибка Gemini API."
      });
    }

    const reply = data.candidates?.[0]?.content?.parts
      ?.map(part => part.text || "")
      .join("")
      .trim();

    if (!reply) {
      return res.status(502).json({
        error: "Модель не вернула текстовый ответ."
      });
    }

    res.json({ reply });

  } catch (error) {
    console.error("Chat error:", error);
    res.status(500).json({
      error: "Ошибка сервера при обработке сообщения."
    });
  }
});

// ГЕНЕРАЦИЯ ИЗОБРАЖЕНИЙ
app.post("/api/generate-image", async (req, res) => {
  try {
    if (!API_KEY) {
      return res.status(500).json({
        error: "GEMINI_API_KEY не настроен на сервере."
      });
    }

    const prompt = String(req.body.prompt || "").trim();

    if (!prompt) {
      return res.status(400).json({
        error: "Напиши, какое изображение создать."
      });
    }

    if (prompt.length > 2000) {
      return res.status(400).json({
        error: "Описание слишком длинное. Максимум 2000 символов."
      });
    }

    const response = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/interactions",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": API_KEY
        },
        body: JSON.stringify({
          model: IMAGE_MODEL,
          input: "Generate an image based on this description: " + prompt
        })
      }
    );

    const data = await response.json();

    if (!response.ok) {
      console.error("Image API error:", data);
      return res.status(response.status).json({
        error: data.error?.message || "Не удалось создать изображение."
      });
    }

    let generatedImage = data.output_image;
    let imageMime = generatedImage?.mime_type || "image/png";
    let imageBase64 = generatedImage?.data;

    if (!imageBase64 && Array.isArray(data.steps)) {
      for (const step of data.steps) {
        if (step.type !== "model_output") continue;

        for (const item of step.content || []) {
          if (item.type === "image" && item.data) {
            imageBase64 = item.data;
            imageMime = item.mime_type || "image/png";
            break;
          }
        }

        if (imageBase64) break;
      }
    }

    if (!imageBase64) {
      return res.status(502).json({
        error: "Модель не вернула изображение. Попробуй другое описание."
      });
    }

    res.json({
      reply: "Готово! Твоё изображение создано.",
      image: `data:${imageMime};base64,${imageBase64}`
    });

  } catch (error) {
    console.error("Image generation error:", error);
    res.status(500).json({
      error: "Ошибка при создании изображения."
    });
  }
});

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log(`GeniusAI running on port ${PORT}`);
});

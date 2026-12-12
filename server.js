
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

    // Обновляем последнее сообщение пользователя
    const last = contents[contents.length - 1];

    if (last && last.role === "user") {
      last.parts = [{ text: String(message || "Посмотри на изображение.") }];
    } else {
      contents.push({
        role: "user",
        parts: [{ text: String(message || "Посмотри на изображение.") }]
      });
    }

    // Прикрепляем изображение, если пользователь отправил фото
    if (image && typeof image === "string" && image.startsWith("data:")) {
      const match = image.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);

      if (match) {
        const userMessage = contents[contents.length - 1];

        userMessage.parts.push({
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
              text: "Ты GeniusAI — дружелюбный, умный и эмоциональный помощник. Отвечай на языке пользователя. Если пользователь пишет на узбекском, отвечай на узбекском. Если на русском — на русском. Не используй лишние звёздочки и украшения."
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
      console.error("Chat API error:", data);
      return res.status(response.status).json({
        error: data.error?.message || "Ошибка Gemini Chat API."
      });
    }

    const reply = data.candidates?.[0]?.content?.parts
      ?.map(part => part.text || "")
      .join("")
      .trim();

    if (!reply) {
      return res.status(500).json({
        error: "Модель не вернула текстовый ответ."
      });
    }

    res.json({ reply });

  } catch (error) {
    console.error("Chat error:", error);
    res.status(500).json({
      error: error.message || "Ошибка сервера."
    });
  }
});

// ГЕНЕРАЦИЯ ИЗОБРАЖЕНИЙ
app.post("/api/generate-image", async (req, res) => {
  try {
    if (!API_KEY) {
      return res.status(500).json({
        error: "GEMINI_API_KEY не настроен в Render."
      });
    }

    const prompt = String(req.body.prompt || "").trim();

    if (!prompt) {
      return res.status(400).json({
        error: "Напиши описание изображения."
      });
    }

    if (prompt.length > 2000) {
      return res.status(400).json({
        error: "Описание слишком длинное. Максимум 2000 символов."
      });
    }

    console.log("Image generation started:", prompt);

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

          input: "Create an actual image based on this description: " + prompt,

          response_format: {
            type: "image",
            mime_type: "image/png",
            aspect_ratio: "16:9",
            image_size: "1K"
          }
        })
      }
    );

    const data = await response.json();

    if (!response.ok) {
      console.error("Image API error:", data);

      return res.status(response.status).json({
        error: data.error?.message || "Gemini не смог создать изображение."
      });
    }

    // Получаем изображение из ответа Gemini
    let generatedImage = data.output_image;

    // Дополнительный поиск в steps, если output_image отсутствует
    if (!generatedImage?.data && Array.isArray(data.steps)) {
      for (const step of data.steps) {
        if (Array.isArray(step.content)) {
          const found = step.content.find(
            item => item.type === "image" && item.data
          );

          if (found) {
            generatedImage = found;
            break;
          }
        }
      }
    }

    if (!generatedImage?.data) {
      console.error("Gemini returned no image:", JSON.stringify(data).slice(0, 3000));

      return res.status(500).json({
        error: "Gemini ответил, но не вернул изображение. Проверь доступность модели и квоту API."
      });
    }

    const mimeType = generatedImage.mime_type || "image/png";

    console.log("Image generated successfully!");

    return res.json({
      reply: data.output_text || "Готово! 🎨",
      image: `data:${mimeType};base64,${generatedImage.data}`
    });

  } catch (error) {
    console.error("Image generation error:", error);

    res.status(500).json({
      error: error.message || "Ошибка генерации изображения."
    });
  }
});

const PORT = process.env.PORT || 3000;

app.listen(PORT, () => {
  console.log("GeniusAI server started on port " + PORT);
});


const express = require("express");
const cors = require("cors");

const app = express();

app.use(cors());
app.use(express.json({ limit: "10mb" }));

app.get("/", (req, res) => {
  res.json({
    name: "GeniusAI",
    status: "online",
    message: "Welcome to GeniusAI!"
  });
});

app.get("/api/health", (req, res) => {
  res.json({
    status: "ok",
    ai: "GeniusAI",
    server: "running"
  });
});

app.post("/api/chat", async (req, res) => {
  try {
    const { message, image } = req.body;

    if (!message && !image) {
      return res.status(400).json({
        error: "Message or image is required"
      });
    }

    if (!process.env.OPENROUTER_API_KEY) {
      return res.status(500).json({
        error: "API key is missing"
      });
    }

    if (image) {
      if (
        typeof image !== "string" ||
        !/^data:image\/(jpeg|png|webp);base64,/.test(image) ||
        image.length > 8 * 1024 * 1024
      ) {
        return res.status(400).json({
          error: "Invalid image or image is too large"
        });
      }
    }

    const content = image
      ? [
          {
            type: "text",
            text: message || "Опиши эту фотографию подробно."
          },
          {
            type: "image_url",
            image_url: {
              url: image
            }
          }
        ]
      : message;

    const response = await fetch(
      "https://openrouter.ai/api/v1/chat/completions",
      {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${process.env.OPENROUTER_API_KEY}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          model: "openrouter/free",
          messages: [
            {
              role: "user",
              content
            }
          ]
        })
      }
    );

    const data = await response.json();

    if (!response.ok) {
      console.error("OpenRouter error:", data);

      return res.status(response.status).json({
        error: data.error?.message || "OpenRouter error"
      });
    }

    const reply = data.choices?.[0]?.message?.content;

    res.json({
      reply: typeof reply === "string"
        ? reply
        : "ИИ не прислал текстовый ответ."
    });

  } catch (error) {
    console.error("Server error:", error);

    res.status(500).json({
      error: "Ошибка сервера: " + error.message
    });
  }
});

const PORT = process.env.PORT || 3000;

app.listen(PORT, "0.0.0.0", () => {
  console.log(`GeniusAI server running on port ${PORT}`);
});

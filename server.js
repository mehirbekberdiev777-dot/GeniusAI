
const express = require("express");

const app = express();

app.use(express.json());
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

const PORT = process.env.PORT || 3000;

app.listen(PORT, "0.0.0.0", () => {
  console.log(`GeniusAI server running on port ${PORT}`);
});

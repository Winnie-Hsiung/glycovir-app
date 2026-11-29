const express = require("express");
const path = require("path");

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = "0.0.0.0";
const ROOT_DIR = __dirname;

app.disable("x-powered-by");

// Serve only the static web assets used by the client app
app.use("/js", express.static(path.join(ROOT_DIR, "js")));
app.use("/vendor", express.static(path.join(ROOT_DIR, "vendor")));
app.use("/config", express.static(path.join(ROOT_DIR, "config")));
app.use("/sample_data", express.static(path.join(ROOT_DIR, "sample_data")));
app.use("/src/assets", express.static(path.join(ROOT_DIR, "src", "assets")));

app.get("/styles.css", (_req, res) => {
  res.sendFile(path.join(ROOT_DIR, "styles.css"));
});

app.get(["/", "/index.html"], (_req, res) => {
  res.sendFile(path.join(ROOT_DIR, "index.html"));
});

app.use((_req, res) => {
  res.status(404).send("Not found");
});

app.listen(PORT, HOST, () => {
  console.log(`GlycoVir Annotator listening on http://${HOST}:${PORT}`);
});

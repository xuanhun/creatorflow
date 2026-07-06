const { spawnSync } = require("node:child_process");
const ffmpegPath = require("ffmpeg-static");

const result = spawnSync(ffmpegPath, process.argv.slice(2), {
  stdio: "inherit"
});

process.exit(result.status ?? 1);

import { config } from "dotenv";
import { createApp } from "./app.js";
import { logger } from "./utils/logger.js";

config();

const app = createApp();
const port = Number(process.env.PORT) || 3000;

app.listen(port).then((actualPort) => {
  logger.success(`🚀 Server running on http://localhost:${actualPort}`);
  logger.info(`CORS origin: ${app.config.corsOrigins.join(", ")}`);
  logger.info(`Node environment: ${process.env.NODE_ENV || "development"}`);
});

/** Encerra o servidor de forma limpa ao receber sinal do sistema. */
function shutdown(): void {
  logger.info("Shutting down gracefully...");
  app.close().then(() => {
    logger.success("Server closed");
    process.exit(0);
  });
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

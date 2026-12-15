// Capacitor loads dist/client/index.html. TanStack Start's SPA mode writes the
// prerendered shell to dist/client/_shell.html, so copy it into place.
import { copyFile, access, rm } from "node:fs/promises";

const shell = "dist/client/_shell.html";
const index = "dist/client/index.html";

try {
  await access(shell);
} catch {
  console.error(`Missing ${shell}. Run "vite build --mode android" first.`);
  process.exit(1);
}

await copyFile(shell, index);
await rm(shell);
console.log("Capacitor web assets ready in dist/client");

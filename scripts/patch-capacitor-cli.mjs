// @capacitor/cli 6 calls `require("tar").default.extract(...)`, assuming the
// old tar 6 CommonJS shape. package.json overrides tar to 8.x (which has the
// security fixes) and its CJS exports expose `extract` directly, so adjust the
// one call site after install. No-op if already patched or the call changed.
import { readFile, writeFile } from "node:fs/promises";

const file = new URL("../node_modules/@capacitor/cli/dist/util/template.js", import.meta.url);
const before = "tar_1.default.extract({ file: src, cwd: dir })";
const after = "(tar_1.default ?? tar_1).extract({ file: src, cwd: dir })";

try {
  const source = await readFile(file, "utf8");
  if (!source.includes(before)) process.exit(0);
  await writeFile(file, source.replace(before, after));
  console.log("Patched @capacitor/cli tar call for tar 8");
} catch {
  // The CLI is optional at runtime (for example, production-only installs).
  process.exit(0);
}

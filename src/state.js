// A tiny JSON file that remembers which chat to text. On Railway it lives on the volume.
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";

const file = () => join(process.env.STATE_DIR || "./data", "state.json");

export async function loadState() {
  try {
    return JSON.parse(await readFile(file(), "utf8"));
  } catch (err) {
    if (err.code === "ENOENT") return {};
    throw err;
  }
}

export async function saveState(state) {
  const path = file();
  await mkdir(process.env.STATE_DIR || "./data", { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  await writeFile(tmp, JSON.stringify(state, null, 2));
  await rename(tmp, path);
}

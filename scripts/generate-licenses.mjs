import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const output = join(root, "src-tauri", "licenses");
const scanner = "license-checker-rseidelsohn";

if (!process.env.npm_execpath) {
  throw new Error("Run npm run licenses:generate to generate Canopy's license notices.");
}

const npmPackages = JSON.parse(
  execFileSync(process.execPath, [
    process.env.npm_execpath, "exec", "--yes", `--package=${scanner}@4.4.2`, "--",
    scanner, "--production", "--json",
  ], { cwd: root, encoding: "utf8" }),
);

const notices = [];
for (const name of Object.keys(npmPackages).sort()) {
  const { path, licenses, licenseFile } = npmPackages[name];
  if (resolve(path) === resolve(root)) continue;
  if (!licenseFile) throw new Error(`Missing license text for ${name}`);

  // A package may ship multiple license texts and a separate attribution file.
  const files = new Set([licenseFile]);
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    if (entry.isFile() && /^(licen[cs]e|copying|notice|copyright)([._-]|$)/i.test(entry.name)) {
      files.add(join(path, entry.name));
    }
  }
  const texts = [...new Set([...files].sort().map((file) => readFileSync(file, "utf8").trim()))];
  notices.push(`${name} (${licenses})\n\n${texts.join("\n\n")}\n`);
}

if (notices.length === 0) throw new Error("No npm production dependencies were found. Run npm ci first.");

execFileSync("cargo", [
  "about", "generate", "--locked", "--fail",
  "--output-file", join(output, "THIRD_PARTY_LICENSES.html"),
  "--manifest-path", "src-tauri/Cargo.toml", "src-tauri/about.hbs",
], { cwd: root, stdio: "inherit" });

writeFileSync(join(output, "THIRD_PARTY_NPM.txt"), [
  "Canopy third-party npm licenses\n",
  ...notices,
].join("\n"), "utf8");
console.log(`Generated Rust notices and license texts for ${notices.length} npm production packages.`);

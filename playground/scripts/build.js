import { globSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { gzipSync } from "node:zlib";
import { build } from "esbuild";

async function download(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

async function loadGrammar(id, tag) {
  const repositoryName = `tree-sitter-${id}`;
  const repository = `https://github.com/konomanoasa/${repositoryName}`;
  const release = `${repository}/releases/download/${tag}`;
  const [wasm, license] = await Promise.all([
    download(`${release}/${repositoryName}.wasm`),
    download(`${release}/LICENSE`),
  ]);
  if (!WebAssembly.validate(wasm)) {
    throw new Error(`Invalid Wasm for ${repositoryName} ${tag}`);
  }
  return {
    notice: `${repositoryName}\n\n${license}`,
    repository,
    repositoryName,
    version: tag,
    grammar: gzipSync(wasm).toString("base64"),
  };
}

async function loadLanguage(file) {
  const id = basename(file, ".json");
  const { name, tag, target, sample } = JSON.parse(readFileSync(file, "utf8"));
  const { notice, ...grammar } = await loadGrammar(id, tag);
  const assets = { name, target, sample: sample.join("\n"), ...grammar };
  return { id, name, notice, assets };
}

const corpusTag = "v0.6.0";
const corpusRepo = "konomanoasa/tree-sitter-corpus";
const files = globSync("grammars/*.json").sort();
const [parser, highlights, unicode, entries] = await Promise.all([
  loadGrammar("corpus", corpusTag),
  download(
    `https://raw.githubusercontent.com/${corpusRepo}/${corpusTag}/queries/highlights.scm`,
  ),
  download(
    `https://github.com/${corpusRepo}/releases/download/${corpusTag}/LICENSE-UNICODE`,
  ),
  Promise.all(files.map(loadLanguage)),
]);
const corpus = { grammar: parser.grammar, highlights: highlights.toString() };
const notices = [parser.notice, unicode.toString()];
const languages = [];
mkdirSync("dist", { recursive: true });
for (const { id, name, notice, assets } of entries) {
  languages.push({ id, name });
  notices.push(notice);
  writeFileSync(
    `dist/${id}.js`,
    `const playgroundGrammar = ${JSON.stringify(assets)};\n`,
  );
}

const result = await build({
  stdin: {
    resolveDir: resolve("src"),
    contents: `
      import { start } from "./main.js";
      import runtime from "web-tree-sitter/web-tree-sitter.wasm";
      start(runtime, ${JSON.stringify({ corpus, languages })}, () => playgroundGrammar);
    `,
  },
  bundle: true,
  format: "iife",
  loader: { ".wasm": "binary" },
  define: { "import.meta.url": "document.baseURI" },
  minify: true,
  metafile: true,
  outfile: "dist/playground.js",
});

const packages = new Set();
for (const input of Object.keys(result.metafile.inputs)) {
  const name = input.match(/^node_modules\/((?:@[^/]+\/)?[^/]+)\//)?.[1];
  if (name) packages.add(name);
}
for (const name of Array.from(packages).sort()) {
  const license = readFileSync(`node_modules/${name}/LICENSE`, "utf8");
  notices.push(`${name}\n\n${license.trim()}\n`);
}
writeFileSync("LICENSE", notices.join("\n"));

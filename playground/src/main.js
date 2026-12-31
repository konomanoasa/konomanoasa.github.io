import { defaultKeymap } from "@codemirror/commands";
import { EditorState, StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, keymap, lineNumbers } from "@codemirror/view";
import { Language, Parser } from "web-tree-sitter";
import { createCorpusView, revealIn } from "./corpus.js";

const previewEffect = {
  map: (marks, changes) => marks.map(changes),
};
const showPreview = StateEffect.define(previewEffect);
const sourcePreview = StateField.define({
  create: () => Decoration.none,
  update(value, transaction) {
    for (const effect of transaction.effects) {
      if (effect.is(showPreview)) return effect.value;
    }
    return transaction.docChanged || transaction.selection
      ? Decoration.none
      : value;
  },
  provide: (field) => EditorView.decorations.from(field),
});

function element(id) {
  const node = document.getElementById(id);
  if (!node) throw new Error(`Missing element #${id}`);
  return node;
}

function showStatus(count, elapsed) {
  const status = element("status");
  status.style.color = count === 0 ? "#176b36" : "#b42318";
  if (count === null) status.textContent = "Parsing failed";
  else if (count === 0) status.textContent = "No syntax errors";
  else if (count === 1) status.textContent = "1 syntax error";
  else status.textContent = `${count} syntax errors`;

  const timing = document.getElementById("timing");
  if (timing) {
    const time = elapsed < 0.1 ? "< 0.1" : elapsed.toFixed(2);
    timing.textContent = count === null ? "" : `· Parsed in ${time} ms`;
  }
}

async function openEditor({ name, sample, grammar }, runtime, corpus) {
  await Parser.init({ wasmBinary: runtime.buffer });
  const parser = new Parser();
  parser.setLanguage(await Language.load(await decompress(grammar)));
  const output = element("tree");
  const treeView = await createCorpusView(
    output,
    await decompress(corpus.grammar),
    corpus.highlights,
    selectSource,
  );

  const finePointer = matchMedia("(pointer: fine)");
  const preview = Decoration.mark({ class: "source-preview" });

  function selectSource(from, to, pointerType) {
    if (finePointer.matches && (!pointerType || pointerType === "mouse")) {
      view.dispatch({
        selection: { anchor: from, head: to },
        userEvent: "select.tree",
      });
      view.focus();
    } else {
      output.focus({ preventScroll: true });
      const mark =
        from === to ? Decoration.none : Decoration.set(preview.range(from, to));
      view.dispatch({ effects: showPreview.of(mark) });
    }
    const panel = view.scrollDOM;
    const caret = view.coordsAtPos(to, -1);
    if (caret) revealIn(panel, caret, view.contentDOM.offsetLeft);
    else panel.scrollTop = view.lineBlockAt(to).top - panel.clientHeight / 2;
  }

  const clear = document.createElement("button");
  clear.textContent = "Clear";
  document.getElementById("source-heading")?.append(" ", clear);
  clear.addEventListener("click", () => {
    view.dispatch({ changes: { from: 0, to: view.state.doc.length } });
    view.focus();
  });

  const copy = document.createElement("button");
  copy.setAttribute("aria-live", "polite");
  element("tree-heading").append(" ", copy);
  let resetCopy;
  copy.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(output.textContent);
      copy.textContent = "Copied!";
    } catch {
      copy.textContent = "Copy failed";
    }
    clearTimeout(resetCopy);
    resetCopy = setTimeout(() => {
      copy.textContent = "Copy";
    }, 1500);
  });

  function update({ doc, selection }, docChanged) {
    if (docChanged) {
      const source = doc.toString();
      const start = performance.now();
      const tree = parser.parse(source);
      const elapsed = performance.now() - start;
      try {
        showStatus(treeView.render(tree), elapsed);
        copy.disabled = !tree;
        copy.textContent = "Copy";
      } finally {
        tree?.delete();
      }
    }
    const { head } = selection.main;
    const line = doc.lineAt(head);
    const preferLeft = head > line.from && (docChanged || head === line.to);
    treeView.followCursor(head, preferLeft);
  }

  const view = new EditorView({
    parent: element("editor"),
    doc: sample,
    extensions: [
      EditorState.tabSize.of(2),
      EditorView.contentAttributes.of({
        "aria-label": name,
        autocapitalize: "off",
        autocorrect: "off",
        spellcheck: "false",
      }),
      lineNumbers(),
      sourcePreview,
      EditorView.focusChangeEffect.of((_, focused) =>
        focused ? showPreview.of(Decoration.none) : null,
      ),
      keymap.of(defaultKeymap),
      EditorView.updateListener.of((change) => {
        const { docChanged, selectionSet, state, transactions } = change;
        if (!docChanged && !selectionSet) return;
        if (transactions.some((tr) => tr.isUserEvent("select.tree"))) return;
        update(state, docChanged);
      }),
    ],
  });
  update(view.state, true);
  if (finePointer.matches) view.focus();
}

async function decompress(grammar) {
  const compressed = new Blob([Uint8Array.fromBase64(grammar)]);
  const stream = compressed
    .stream()
    .pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function loadGrammar(id) {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = `dist/${id}.js`;
    script.onload = resolve;
    script.onerror = reject;
    document.head.append(script);
  });
}

function showMetadata(grammar) {
  const link = element("repository");
  link.textContent = grammar.repositoryName;
  link.setAttribute("href", grammar.repository);
  element("target").textContent = grammar.target;
  element("version").textContent = grammar.version;
  element("metadata").hidden = false;
  void showLatest(grammar.repository);
}

async function showLatest(repository) {
  const latest = element("latest");
  const { pathname } = new URL(repository);
  const url = `https://api.github.com/repos${pathname}/git/matching-refs/tags/v`;
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!response.ok) throw new Error(response.statusText);
    const refs = await response.json();
    const latestVersion = refs
      .map(({ ref }) => ref.slice("refs/tags/".length))
      .filter((tag) => /^v\d+\.\d+\.\d+$/.test(tag))
      .sort(new Intl.Collator("en", { numeric: true }).compare)
      .at(-1);
    latest.textContent = latestVersion ?? "No releases";
  } catch {
    latest.textContent = "Unavailable";
  }
}

function showLanguages(languages) {
  const list = element("languages");
  for (const { id, name } of languages) {
    const item = document.createElement("li");
    const link = document.createElement("a");
    link.href = `?lang=${id}`;
    link.textContent = name;
    item.append(link);
    list.append(item);
  }
}

export async function start(runtime, { corpus, languages }, getGrammar) {
  const id = new URLSearchParams(location.search).get("lang");
  const language = languages.find((language) => language.id === id);
  if (!language) return showLanguages(languages);

  document.title = `${language.name} · ${document.title}`;
  element("heading").textContent = language.name;
  element("catalog").hidden = true;
  element("workspace").hidden = false;
  try {
    await loadGrammar(id);
    const grammar = getGrammar();
    showMetadata(grammar);
    await openEditor(grammar, runtime, corpus);
  } catch (error) {
    console.error(error);
    element("status").textContent =
      "Unable to load the editor. Please reload the page.";
  }
}

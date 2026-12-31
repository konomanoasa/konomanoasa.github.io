import { Language, Parser, Query } from "web-tree-sitter";

const header = ["===", "Tree", "===", "", "---"];
const brackets = [
  "#6cb6ff",
  "#6bc46d",
  "#daaa3f",
  "#ff938a",
  "#fc8dc7",
  "#dcbdfb",
];

function treeRows(tree) {
  const cursor = tree.walk();
  const rows = [];
  const errors = new Set();
  try {
    for (;;) {
      const missing = cursor.nodeIsMissing;
      if (cursor.nodeIsNamed || missing) {
        const from = cursor.startIndex;
        const to = cursor.endIndex;
        const field = cursor.currentFieldName;
        const type = cursor.nodeType;
        const problem = type === "ERROR" || missing;
        if (problem) errors.add(`${from}:${to}`);

        let text = "  ".repeat(cursor.currentDepth);
        if (field) text += `${field}: `;
        text += missing ? cursor.currentNode.toString() : `(${type}`;
        const element = document.createElement("span");
        rows.push({ from, to, text, problem, element, offset: 0 });
        if (cursor.gotoFirstChild()) continue;
        if (!missing) rows.at(-1).text += ")";
      }
      while (!cursor.gotoNextSibling()) {
        if (!cursor.gotoParent()) return { rows, errorCount: errors.size };
        rows.at(-1).text += ")";
      }
    }
  } finally {
    cursor.delete();
  }
}

function paintRows(rows, captures) {
  let depth = 0;
  for (const { name, node } of captures) {
    const { row, column } = node.startPosition;
    const line = rows[row - header.length];
    if (!line || column < line.offset || name === "punctuation.delimiter")
      continue;

    const token = document.createElement("span");
    const end = node.endPosition.column;
    token.textContent = line.text.slice(column, end);
    if (name === "punctuation.bracket") {
      if (token.textContent === ")") depth--;
      token.style.color = brackets[depth % brackets.length];
      if (token.textContent === "(") depth++;
    } else {
      token.className = line.problem && name === "type" ? "error" : name;
    }
    line.element.append(line.text.slice(line.offset, column), token);
    line.offset = end;
  }
  const content = document.createDocumentFragment();
  for (const line of rows) {
    if (content.firstChild) content.append("\n");
    line.element.append(line.text.slice(line.offset));
    content.append(line.element);
  }
  return content;
}

export function revealIn(panel, rect, gutter = 0) {
  const box = panel.getBoundingClientRect();
  if (rect.top < box.top || rect.bottom > box.bottom) {
    panel.scrollTop += rect.top - box.top - panel.clientHeight / 2;
  }
  if (rect.left < box.left + gutter || rect.right > box.right) {
    panel.scrollLeft += rect.left - box.left - panel.clientWidth / 2;
  }
}

export async function createCorpusView(output, grammar, highlights, onSelect) {
  const language = await Language.load(grammar);
  const parser = new Parser();
  parser.setLanguage(language);
  const query = new Query(language, highlights);
  let rows = [];
  let active;

  function render(tree) {
    if (!tree) {
      rows = [];
      output.replaceChildren();
      return null;
    }
    const result = treeRows(tree);
    rows = result.rows;
    const text = rows.map((row) => row.text).join("\n");
    const corpus = parser.parse(`${header.join("\n")}\n${text}\n`);
    try {
      const captures = corpus ? query.captures(corpus.rootNode) : [];
      output.replaceChildren(paintRows(rows, captures));
      return result.errorCount;
    } finally {
      corpus?.delete();
    }
  }

  function reveal() {
    if (!active) return;
    const target = active.querySelector(".type, .error") ?? active;
    revealIn(output, target.getBoundingClientRect());
  }

  function activate(next) {
    if (next === active) return;
    active?.removeAttribute("aria-current");
    active = next;
    active?.setAttribute("aria-current", "true");
  }

  function followCursor(head, preferLeft) {
    const position = preferLeft && head > 0 ? head - 1 : head;
    const row = rows.findLast(({ from, to }) =>
      from === to ? from === head : from <= position && position < to,
    );
    activate((row ?? rows[0])?.element);
    reveal();
  }

  output.addEventListener("mousedown", (event) => {
    if (event.button === 0 && event.target !== output) event.preventDefault();
  });

  output.addEventListener("click", (event) => {
    const row = rows.find(({ element }) => element.contains(event.target));
    if (!row) return;
    activate(row.element);
    onSelect(row.from, row.to, event.pointerType);
  });

  new ResizeObserver(reveal).observe(output);
  return { render, followCursor };
}

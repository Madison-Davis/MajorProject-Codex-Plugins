import type { Text } from "@codemirror/state";

interface Run {
  text: string;
  underlined: boolean;
}

interface UnderlineChange {
  from: number;
  to: number;
  insert: string;
}

interface SelectedLine {
  from: number;
  to: number;
  before: Run[];
  selected: Run[];
  after: Run[];
}

function sliceRuns(runs: Run[], from: number, to: number): Run[] {
  let offset = 0;
  const result: Run[] = [];
  for (const run of runs) {
    const start = Math.max(from, offset);
    const end = Math.min(to, offset + run.text.length);
    if (start < end) {
      result.push({ text: run.text.slice(start - offset, end - offset), underlined: run.underlined });
    }
    offset += run.text.length;
  }
  return result;
}

function formatRuns(runs: Run[]): string {
  let output = "";
  let underlined = false;
  for (const run of runs) {
    if (!run.text) continue;
    if (run.underlined !== underlined) {
      underlined = run.underlined;
      output += underlined ? "<u>" : "</u>";
    }
    output += run.text;
  }
  return underlined ? output + "</u>" : output;
}

function getSelectedLine(text: string, lineStart: number, from: number, to: number): SelectedLine | undefined {
  const prefix = text.match(/^(?:[ \t]*>[ \t]?)*[ \t]*(?:(?:[-+*]|\d+[.)])[ \t]+(?:\[[ xX-]\][ \t]+)?|#{1,6}[ \t]+)?/);
  from = Math.max(from, prefix?.[0].length ?? 0);
  if (from >= to) return;
  const tags = Array.from(text.matchAll(/<u>(.*?)<\/u>/gi)).filter((match) =>
    match.index! < to && match.index! + match[0].length > from
  );
  const start = tags.length ? Math.min(from, tags[0].index!) : from;
  const lastTag = tags[tags.length - 1];
  const end = lastTag ? Math.max(to, lastTag.index! + lastTag[0].length) : to;
  const runs: Run[] = [];
  let visibleFrom = 0;
  let visibleTo = 0;
  let cursor = start;

  const append = (start: number, end: number, underlined: boolean) => {
    runs.push({ text: text.slice(start, end), underlined });
    visibleFrom += Math.max(0, Math.min(from, end) - start);
    visibleTo += Math.max(0, Math.min(to, end) - start);
  };

  for (const tag of tags) {
    const tagStart = tag.index!;
    append(cursor, tagStart, false);
    append(tagStart + 3, tagStart + 3 + tag[1].length, true);
    cursor = tagStart + tag[0].length;
  }
  append(cursor, end, false);

  const selection = sliceRuns(runs, visibleFrom, visibleTo).map(({ text }) => text).join("");
  if (!selection.trim()) return;
  visibleFrom += selection.length - selection.trimStart().length;
  visibleTo -= selection.length - selection.trimEnd().length;

  return {
    from: lineStart + start,
    to: lineStart + end,
    before: sliceRuns(runs, 0, visibleFrom),
    selected: sliceRuns(runs, visibleFrom, visibleTo),
    after: sliceRuns(runs, visibleTo, Infinity),
  };
}

export function planUnderline(doc: Text, from: number, to: number): { remove: boolean; changes: UnderlineChange[] } | undefined {
  const lines: SelectedLine[] = [];
  const lastLine = doc.lineAt(to).number;
  for (let number = doc.lineAt(from).number; number <= lastLine; number++) {
    const line = doc.line(number);
    const selected = getSelectedLine(line.text, line.from, Math.max(from - line.from, 0), Math.min(to - line.from, line.length));
    if (selected) lines.push(selected);
  }
  if (!lines.length) return;

  const remove = lines.every(({ selected }) => selected.every((run) => run.underlined || !run.text.trim()));
  const changes = lines.map(({ from, to, before, selected, after }) => ({
    from,
    to,
    insert: formatRuns([
      ...before,
      ...selected.map(({ text }) => ({ text, underlined: !remove })),
      ...after,
    ]),
  }));
  return { remove, changes };
}

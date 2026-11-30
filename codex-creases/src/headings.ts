export interface HeadingPolicy {
  readonly keepOpen: ReadonlySet<number>;
  readonly startClosed: ReadonlySet<number>;
}

const atxHeading = /^ {0,3}(#{1,6})(?:[ \t]|$)/;
const fenceStart = /^ {0,3}(`{3,}|~{3,})/;

export function policyForHeadings(headings: Iterable<{ line: number; level: number }>): HeadingPolicy {
  const fourth = new Set<number>();
  const fifth = new Set<number>();
  let hasOtherHeading = false;
  for (const { line, level } of headings) {
    if (level === 4) fourth.add(line);
    else if (level === 5) fifth.add(line);
    else hasOtherHeading = true;
  }

  if (fourth.size && fifth.size) return { keepOpen: fourth, startClosed: fifth };
  return { keepOpen: new Set(), startClosed: hasOtherHeading ? new Set() : fourth };
}

export function headingPolicy(markdown: string): HeadingPolicy {
  const lines = markdown.split(/\r?\n/);
  const frontmatterEnd = lines[0]?.trim() === "---"
    ? lines.findIndex((line, index) => index > 0 && /^(---|\.\.\.)[ \t]*$/.test(line))
    : -1;
  const headings: { line: number; level: number }[] = [];
  let inFence: string | undefined;
  let commentEnd: string | undefined;
  let previousText = false;

  for (let index = frontmatterEnd + 1; index < lines.length; index++) {
    const raw = lines[index];
    const fence = raw.match(fenceStart)?.[1];
    if (inFence) {
      if (fence && fence[0] === inFence[0] && fence.length >= inFence.length
        && !raw.trim().slice(fence.length).trim()) {
        inFence = undefined;
      }
      continue;
    }
    if (!commentEnd && fence) {
      inFence = fence;
      previousText = false;
      continue;
    }

    // Obsidian and HTML comments can both span lines.
    let visible = "";
    let cursor = 0;
    while (cursor < raw.length) {
      if (commentEnd) {
        const close = raw.indexOf(commentEnd, cursor);
        if (close < 0) break;
        cursor = close + commentEnd.length;
        commentEnd = undefined;
      } else {
        const marker = /%%|<!--/g;
        marker.lastIndex = cursor;
        const open = marker.exec(raw);
        if (!open) {
          visible += raw.slice(cursor);
          break;
        }
        visible += raw.slice(cursor, open.index);
        cursor = open.index + open[0].length;
        commentEnd = open[0] === "%%" ? "%%" : "-->";
      }
    }

    const level = visible.match(atxHeading)?.[1].length;
    if (level) headings.push({ line: index, level });
    else if (previousText && /^ {0,3}(?:=+|-+)[ \t]*$/.test(visible)) {
      headings.push({ line: index - 1, level: 1 });
    }
    previousText = !level && /\S/.test(visible) && !/^ {0,3}(?:=+|-+)[ \t]*$/.test(visible);
  }

  return policyForHeadings(headings);
}

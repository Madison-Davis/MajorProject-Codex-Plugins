export type Point = { x: number; y: number };
export type Box = { minX: number; minY: number; maxX: number; maxY: number };
export type Side = "top" | "right" | "bottom" | "left";

const outward: Record<Side, Point> = {
  top: { x: 0, y: -1 },
  right: { x: 1, y: 0 },
  bottom: { x: 0, y: 1 },
  left: { x: -1, y: 0 },
};
const cornerRadius = 16;
const sameSideClearance = 24;
const distance = (first: Point, second: Point) =>
  Math.abs(first.x - second.x) + Math.abs(first.y - second.y);
const towards = (start: Point, end: Point, length: number): Point => {
  const fraction = length / distance(start, end);
  return { x: start.x + (end.x - start.x) * fraction, y: start.y + (end.y - start.y) * fraction };
};
const coordinate = ({ x, y }: Point) => `${x},${y}`;

function bendPoints(start: Point, end: Point, from: Side, to: Side): Point[] | undefined {
  const first = outward[from];
  const last = outward[to];
  if (!first || !last) return;
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const forward = dx * first.x + dy * first.y;
  const backward = -(dx * last.x + dy * last.y);
  if (from === to) {
    if (first.y && dx !== 0) {
      const y = (first.y > 0 ? Math.max(start.y, end.y) : Math.min(start.y, end.y)) + first.y * sameSideClearance;
      return [{ x: start.x, y }, { x: end.x, y }];
    }
    if (first.x && dy !== 0) {
      const x = (first.x > 0 ? Math.max(start.x, end.x) : Math.min(start.x, end.x)) + first.x * sameSideClearance;
      return [{ x, y: start.y }, { x, y: end.y }];
    }
    return;
  }
  if (forward <= 0 || backward <= 0) return;
  if (first.y && last.y) {
    if (!dx) return [];
    // Separate horizontal runs when cards on the same row point at a shared card.
    const offset = Math.round(Math.min(30, Math.abs(dy) / 3) * Math.abs(dx) / (Math.abs(dx) + 180));
    const y = (start.y + end.y) / 2 + offset;
    return [{ x: start.x, y }, { x: end.x, y }];
  }
  if (first.x && last.x) {
    if (!dy) return [];
    const x = (start.x + end.x) / 2;
    return [{ x, y: start.y }, { x, y: end.y }];
  }
  return [first.y ? { x: start.x, y: end.y } : { x: end.x, y: start.y }];
}

function crossesCard(start: Point, end: Point, card: Box): boolean {
  if (start.x === end.x) {
    return start.x > card.minX && start.x < card.maxX &&
      Math.max(start.y, end.y) > card.minY && Math.min(start.y, end.y) < card.maxY;
  }
  return start.y > card.minY && start.y < card.maxY &&
    Math.max(start.x, end.x) > card.minX && Math.min(start.x, end.x) < card.maxX;
}

export function roundedRoute(
  start: Point, end: Point, from: Side, to: Side, cards: Box[],
): string | undefined {
  const bends = bendPoints(start, end, from, to);
  if (!bends) return;
  const points = [start, ...bends, end];
  if (points.some((point, index) => index > 0 && cards.some((card) => crossesCard(points[index - 1], point, card)))) return;
  let path = `M${coordinate(start)}`;
  for (let index = 1; index < points.length - 1; index++) {
    const [previous, corner, next] = points.slice(index - 1, index + 2);
    const radius = Math.min(cornerRadius, distance(corner, previous) / 3, distance(corner, next) / 3);
    path += ` L${coordinate(towards(corner, previous, radius))} Q${coordinate(corner)} ${coordinate(towards(corner, next, radius))}`;
  }
  return `${path} L${coordinate(end)}`;
}

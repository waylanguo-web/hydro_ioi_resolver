interface StageTarget {
  team: number | null;
  problem: number | null;
  movingTeam: number | null;
  edge: 'top' | 'bottom' | null;
  instant: boolean;
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const ease = (t: number) => t * t * (3 - 2 * t);

export function animateStage(
  panel: HTMLDivElement,
  rows: Map<number, HTMLDivElement>,
  previous: number[],
  next: number[],
  target: StageTarget,
  speed: number,
  showRow: (row: number | null) => void,
  finish: () => void,
) {
  const rowHeight = rows.values().next().value?.getBoundingClientRect().height ?? 1;
  const headerHeight = panel.querySelector('.resolver-columns')?.getBoundingClientRect().height ?? 0;
  const maxTop = panel.scrollHeight - panel.clientHeight;
  const maxLeft = panel.scrollWidth - panel.clientWidth;
  const topFor = (row: number) => clamp(rowHeight * (row + 0.5) + (headerHeight - panel.clientHeight) / 2, 0, maxTop);
  const startTop = panel.scrollTop;
  const startLeft = panel.scrollLeft;
  const targetIndex = target.team === null ? -1 : next.indexOf(target.team);
  const endTop = target.edge === 'top' ? 0 : target.edge === 'bottom' ? maxTop : targetIndex < 0 ? startTop : topFor(targetIndex);
  const cell = target.team !== null && target.problem !== null
    ? rows.get(target.team)?.querySelector(`[data-problem="${target.problem}"]`) : null;
  let endLeft = target.edge === 'top' ? 0 : startLeft;
  if (cell) {
    const bounds = panel.getBoundingClientRect();
    const tile = cell.getBoundingClientRect();
    if (tile.left < bounds.left) endLeft += tile.left - bounds.left - 6;
    else if (tile.right > bounds.left + panel.clientWidth) endLeft += tile.right - bounds.left - panel.clientWidth + 6;
    endLeft = clamp(endLeft, 0, maxLeft);
  }

  const positions = new Map(previous.map((team, index) => [team, index]));
  const changed = next.flatMap((team, to) => {
    const from = positions.get(team);
    const element = rows.get(team);
    return from === undefined || from === to || !element ? [] : [{ team, element, from, to, last: from }];
  });
  const lead = changed.find(({ team }) => team === target.movingTeam);
  const distance = lead ? Math.abs(lead.to - lead.from) : 0;
  const cameraDistance = Math.max(Math.abs(endTop - startTop), Math.abs(endLeft - startLeft));
  if (target.instant || window.matchMedia('(prefers-reduced-motion: reduce)').matches
    || (!changed.length && cameraDistance < 1)) {
    panel.scrollTop = endTop;
    panel.scrollLeft = endLeft;
    showRow(null);
    finish();
    return undefined;
  }

  const duration = (lead ? Math.min(3400, 640 + distance * 112) : Math.min(1600, 460 + cameraDistance / rowHeight * 75)) / speed;
  const cameraOffset = lead ? startTop - topFor(lead.from) : 0;
  const direction = lead ? Math.sign(lead.to - lead.from) : 0;
  for (const item of changed) item.element.style.transform = `translateY(${item.from * rowHeight}px)`;

  let frame = 0;
  let start: number | undefined;
  let lastRow = lead?.from ?? -1;
  showRow(lead ? lead.from + 1 : null);

  const clearTransforms = () => {
    for (const { element } of changed) element.style.removeProperty('transform');
  };
  function tick(time: number) {
    start ??= time;
    const fraction = clamp((time - start) / duration, 0, 1);
    const progress = ease(fraction);
    const leadPosition = lead ? lead.from + (lead.to - lead.from) * progress : 0;
    for (const item of changed) {
      let portion = progress;
      if (lead && item !== lead) {
        // A displaced row moves as the highlighted row passes it.
        const crossing = direction < 0 ? item.from + 1 - leadPosition : leadPosition - (item.from - 1);
        portion = ease(clamp(crossing, 0, 1));
      }
      const position = item.from + (item.to - item.from) * portion;
      if (position !== item.last) {
        item.element.style.transform = `translateY(${position * rowHeight}px)`;
        item.last = position;
      }
    }

    panel.scrollTop = lead ? topFor(leadPosition) + cameraOffset * (1 - progress) : startTop + (endTop - startTop) * progress;
    panel.scrollLeft = startLeft + (endLeft - startLeft) * progress;
    if (lead && Math.round(leadPosition) !== lastRow) {
      lastRow = Math.round(leadPosition);
      showRow(lastRow + 1);
    }
    if (fraction < 1) frame = requestAnimationFrame(tick);
    else {
      clearTransforms();
      panel.scrollTop = endTop;
      panel.scrollLeft = endLeft;
      showRow(null);
      finish();
    }
  }
  frame = requestAnimationFrame(tick);
  return () => {
    cancelAnimationFrame(frame);
    clearTransforms();
  };
}

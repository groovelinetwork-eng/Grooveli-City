'use client';

/**
 * Keyboard movement across a board's squares (one tab stop for the whole
 * board, arrow keys between squares, Home/End along a row). Works on any
 * grid of focusable cells in screen order, so it serves the 8×8 chess board
 * and the 50 playable squares of the 10×10 draughts board alike.
 */
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';

export interface NavCell {
  key: string;
  /** Screen row and column (0 = top/left), after orientation. */
  row: number;
  col: number;
}

function nextCell(cells: readonly NavCell[], from: NavCell, key: string): NavCell | null {
  const inRow = (r: number) => cells.filter((c) => c.row === r);
  const nearest = (list: NavCell[]) => list.sort((a, b) => Math.abs(a.col - from.col) - Math.abs(b.col - from.col) || a.col - b.col)[0] ?? null;
  switch (key) {
    case 'ArrowRight':
      return inRow(from.row).filter((c) => c.col > from.col).sort((a, b) => a.col - b.col)[0] ?? null;
    case 'ArrowLeft':
      return inRow(from.row).filter((c) => c.col < from.col).sort((a, b) => b.col - a.col)[0] ?? null;
    case 'ArrowUp':
      return nearest(inRow(from.row - 1));
    case 'ArrowDown':
      return nearest(inRow(from.row + 1));
    case 'Home':
      return inRow(from.row).sort((a, b) => a.col - b.col)[0] ?? null;
    case 'End':
      return inRow(from.row).sort((a, b) => b.col - a.col)[0] ?? null;
    default:
      return null;
  }
}

/**
 * Roving focus for a board. `initial` is where the tab stop starts (e.g. a
 * piece of the player's side). Returns the active key, a ref setter per cell
 * and the board's keydown handler.
 */
export function useBoardNavigation(cells: readonly NavCell[], initial: string | null) {
  const [active, setActive] = useState<string | null>(initial);
  const refs = useRef(new Map<string, HTMLElement>());
  // Keep the tab stop on a square that exists (orientation or board changes).
  const current = active && cells.some((c) => c.key === active) ? active : (initial ?? cells[0]?.key ?? null);
  useEffect(() => {
    if (current !== active) setActive(current);
  }, [current, active]);

  const cellRef = useCallback(
    (key: string) => (el: HTMLElement | null) => {
      if (el) refs.current.set(key, el);
      else refs.current.delete(key);
    },
    [],
  );

  const onKeyDown = useCallback(
    (e: KeyboardEvent<HTMLElement>) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      const from = cells.find((c) => c.key === current);
      if (!from) return;
      const to = nextCell(cells, from, e.key);
      if (!to) {
        if (e.key.startsWith('Arrow')) e.preventDefault(); // edge of the board: don't scroll the page
        return;
      }
      e.preventDefault();
      setActive(to.key);
      refs.current.get(to.key)?.focus();
    },
    [cells, current],
  );

  return { active: current, setActive, cellRef, onKeyDown };
}

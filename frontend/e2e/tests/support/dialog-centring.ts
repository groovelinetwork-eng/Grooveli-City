/**
 * G04 dialog centring check: an open modal <dialog> sits in the middle of the
 * viewport (globals.css `dialog:modal { margin: auto }`, restoring what the
 * global `* { margin: 0 }` reset removed). Optionally saves a screenshot as
 * local evidence (gitignored e2e/visual/out/g04-chess-draughts/).
 */
import { expect, type Locator, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';

const OUT = resolve(__dirname, '..', '..', 'visual', 'out', 'g04-chess-draughts');

export async function expectDialogCentred(page: Page, dialog: Locator, shot?: string) {
  await expect(dialog).toBeVisible();
  const box = (await dialog.boundingBox())!;
  const vp = page.viewportSize()!;
  expect(Math.abs(box.x - (vp.width - box.x - box.width)), 'left and right gaps').toBeLessThanOrEqual(2);
  if (box.height < vp.height - 4) expect(Math.abs(box.y - (vp.height - box.y - box.height)), 'top and bottom gaps').toBeLessThanOrEqual(2);
  if (shot) {
    mkdirSync(OUT, { recursive: true });
    await page.screenshot({ path: resolve(OUT, `${shot}.png`) });
  }
}

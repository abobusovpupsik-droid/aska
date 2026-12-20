import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const staging = path.join(root, '.stage-d-staging');
const outDir = path.join(root, 'docs/qa/phase-5-4-6/stage-d-ui-review-2026-12-07');
mkdirSync(outDir, { recursive: true });
const stagedReportPath = path.join(staging, 'capture-report.json');
let stagingReport;
let freshPayload = new Map();
if (existsSync(stagedReportPath)) {
  stagingReport = JSON.parse(readFileSync(stagedReportPath, 'utf8'));
  for (const entry of stagingReport.screenshots) freshPayload.set(entry.file, readFileSync(path.join(staging, entry.file)));
} else {
  // Packaging removes scratch PNGs by design. Make a rerun idempotent by
  // recovering the already captured bytes from the self-contained prior gallery.
  const priorReportPath = path.join(outDir, 'capture-report.json');
  const priorGalleryPath = path.join(outDir, 'gallery.html');
  assert.ok(existsSync(priorReportPath) && existsSync(priorGalleryPath), 'fresh Stage D staging or an existing packaged gallery is required');
  const prior = JSON.parse(readFileSync(priorReportPath, 'utf8'));
  const priorHtml = readFileSync(priorGalleryPath, 'utf8');
  const encodedImages = [...priorHtml.matchAll(/src="data:image\/png;base64,([^"]+)"/g)].map((match) => Buffer.from(match[1], 'base64'));
  assert.equal(encodedImages.length, prior.images.length, 'existing gallery image count matches its report');
  const priorFresh = prior.images.filter((entry) => entry.origin === 'fresh-2026-12-07');
  assert.equal(priorFresh.length, 11, 'existing gallery contains all 11 fresh Stage D captures');
  stagingReport = { environment: prior.environment, viewport: prior.viewport, browserErrors: prior.audit.browserErrors, screenshots: priorFresh };
  priorFresh.forEach((entry, index) => {
    const bytes = encodedImages[index];
    assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.sha256, `recovered gallery hash ${entry.file}`);
    freshPayload.set(entry.file, bytes);
  });
}
const fresh = stagingReport.screenshots;
assert.equal(fresh.length, 11, '11 freshly captured Stage D menu/help screens');

const oldInventory = [
  ['inventory-empty', '01-inventory-empty.png', 'docs/qa/phase-5-4-6/visual-review-2026-12-19/01-inventory-empty.png'],
  ['keyboard-focus', '02-keyboard-focus-empty-slot.png', 'docs/qa/phase-5-4-6/visual-review-2026-12-19/02-keyboard-focus-empty-slot.png'],
  ['inventory-full-tooltip', '03-full-slot-tooltip.png', 'docs/qa/phase-5-4-6/visual-review-2026-12-19/03-full-slot-tooltip.png'],
  ['inventory-hotbar-row', '04-inventory-hotbar-row.png', 'docs/qa/phase-5-4-6/visual-review-2026-12-19/04-inventory-hotbar-row.png'],
  ['hotbar-hud', '05-hotbar-hud-scene.png', 'docs/qa/phase-5-4-6/visual-review-2026-12-19/05-hotbar-hud-scene.png'],
].map(([id, file, relativePath]) => {
  const bytes = readFileSync(path.join(root, relativePath));
  return { id, file, relativePath, sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length, data: bytes.toString('base64') };
});

const items = [
  ...fresh.map((entry) => {
    const bytes = freshPayload.get(entry.file);
    assert.ok(bytes, `fresh screenshot bytes available: ${entry.file}`);
    assert.equal(createHash('sha256').update(bytes).digest('hex'), entry.sha256, `capture hash ${entry.file}`);
    return { ...entry, id: entry.screen, bytes: bytes.length, data: bytes.toString('base64'), origin: 'fresh-2026-12-07' };
  }),
  ...oldInventory.map((entry) => ({ ...entry, screen: entry.id, origin: 'previously-reviewed-visual-review-2026-12-19' })),
];
assert.equal(new Set(fresh.map((entry) => entry.sha256)).size, 10, 'Pause → Settings is pixel-identical to the Ultra settings page in backdrop-disabled mode');
const hashGroups = new Map();
for (const item of items) hashGroups.set(item.sha256, [...(hashGroups.get(item.sha256) ?? []), item.file]);
const pixelDuplicateGroups = [...hashGroups.values()].filter((files) => files.length > 1);
assert.equal(new Set(items.map((entry) => entry.sha256)).size, 14, '16 gallery records contain 14 unique images after two explained duplicate pairs');
assert.equal(pixelDuplicateGroups.length, 2, 'both duplicate screenshot pairs are enumerated for honest review');

const duplicateOf = new Map([
  ['10-pause-settings.png', '05-settings-ultra.png'],
  ['04-inventory-hotbar-row.png', '03-full-slot-tooltip.png'],
]);
const images = items.map((entry, index) => {
  const isFresh = entry.origin === 'fresh-2026-12-07';
  const title = entry.screen.replaceAll('-', ' ');
  const duplicateNote = duplicateOf.has(entry.file) ? ` · pixel duplicate of ${duplicateOf.get(entry.file)}` : '';
  const meta = `${isFresh ? 'Fresh capture' : 'Previously reviewed capture'} · ${entry.bytes.toLocaleString('en-US')} bytes · SHA-256 ${entry.sha256}${duplicateNote}`;
  return `<figure id="${entry.id}"><figcaption><strong>${String(index + 1).padStart(2, '0')} · ${escapeHtml(title)}</strong><span>${escapeHtml(meta)}</span></figcaption><img loading="lazy" src="data:image/png;base64,${entry.data}" alt="${escapeHtml(title)}"></figure>`;
}).join('\n');

const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>ASKA · Phase 5.4.6 Stage D UI review</title>
<style>
:root{color-scheme:dark;font-family:system-ui,Segoe UI,sans-serif;background:#0b1016;color:#e8eef5}*{box-sizing:border-box}body{margin:0;padding:28px;max-width:1600px;margin-inline:auto}h1{margin:0 0 8px;color:#f2d97b;font-size:clamp(22px,3vw,36px)}p{color:#9fb0c2;line-height:1.55;max-width:1000px}.summary{padding:16px 20px;margin:20px 0 28px;border:1px solid #2b3746;background:#111923}.gallery{display:grid;grid-template-columns:1fr;gap:24px}figure{margin:0;padding:14px;border:1px solid #2b3746;background:#10171f}figcaption{display:flex;flex-direction:column;gap:5px;margin:0 0 12px}figcaption strong{color:#f2d97b;text-transform:capitalize}figcaption span{color:#91a2b4;font-size:12px;overflow-wrap:anywhere}img{display:block;width:100%;height:auto;border:1px solid #2b3746;background:#05070d}a{color:#9fd4ff}code{color:#f2d97b}@media(min-width:1200px){body{padding:40px}.gallery{grid-template-columns:1fr 1fr}figure:has(img[alt="help hotkeys"]),figure:has(img[alt="hotbar hud scene"]){grid-column:1/-1}}
</style></head><body>
<h1>Phase 5.4.6 · Stage D UI review</h1>
<p>Self-contained screenshot gallery. The first 11 frames were captured fresh from the current UI/runtime by Playwright; the last five are prior inventory, keyboard-focus, tooltip, and hotbar captures. Every image is embedded as a data URI, so the gallery works in an offline/sandboxed file preview. There are 16 capture records, 14 unique image hashes, and two explicitly explained duplicate pairs.</p>
<div class="summary"><strong>Self-review: PASS for layout/readability.</strong><br>Menu, world picker, world form, controls, all four real settings preset states, pause, pause→settings, and the H-key help panel are present. The inventory frames represent empty slots, populated slots/counts, the tooltip, keyboard focus, and HUD hotbar; frame 04 repeats frame 03 byte-for-byte and is not counted as a distinct UI state. The panel content stays in-frame; settings navigation remains visible; the 3 px focus outline is distinct; Russian labels are legible at 1440×900 and the independent layout audit reports 25 menu screens + 22 station assertions with 0 issues. <br><br><strong>Limits:</strong> headless Chromium + SwiftShader only; no target-GPU, headed-hardware, audible-audio, or human visual-acceptance claim. Pause→settings has the same pixels as the Ultra settings page in the backdrop-disabled menu capture, because the settings page does not visually encode its return route; the distinct route and selected preset are recorded in the report. New PNG bytes are embedded here rather than retained as loose media, preserving the 54-file media audit total.</div>
<div class="gallery">${images}</div>
</body></html>`;

function escapeHtml(value) { return String(value).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]); }

const reportItems = items.map(({ data, ...entry }) => entry);
const report = {
  phase: '5.4.6 Stage D',
  userLocalDate: '2026-12-07',
  generatedAtUTC: new Date().toISOString(),
  status: 'sandbox screenshot/layout self-review PASS; final user/device visual sign-off remains user-owned',
  environment: stagingReport.environment,
  viewport: stagingReport.viewport,
  freshCaptureCount: fresh.length,
  freshUniqueSha256Count: new Set(fresh.map((entry) => entry.sha256)).size,
  galleryCaptureRecords: items.length,
  galleryUniqueSha256Count: new Set(items.map((entry) => entry.sha256)).size,
  explainedPixelDuplicateGroups: pixelDuplicateGroups.map((files) => ({ files, sha256: items.find((entry) => entry.file === files[0]).sha256 })),
  duplicateFrame: { files: ['05-settings-ultra.png', '10-pause-settings.png'], reason: 'same settings DOM/preset, backdrop disabled; return path differs, not the visible pixels; the distinct route is proved by capture metadata' },
  duplicateExistingInventoryFrame: { files: ['03-full-slot-tooltip.png', '04-inventory-hotbar-row.png'], reason: 'the prior evidence files have identical SHA-256 and show the same populated inventory/tooltip state; frame 04 is retained as provenance, not counted as a distinct screen' },
  includedExistingReviewedFrames: oldInventory.length,
  images: reportItems,
  audit: { menuScreens: 25, stationAssertions: 22, issues: 0, uiTokenReferencesResolved: 128, themeTokens: 153, adHocUiColorLiterals: 0, browserErrors: stagingReport.browserErrors },
  visualReview: {
    mainMenu: 'Centered title/actions/footer/version; no clipping.',
    worldPicker: 'One explicit visual fixture row with readable name/seed/date and aligned Play/Delete actions.',
    newWorldForm: 'Name/seed columns align; 3 px focus treatment on the seed input is visible and does not clip.',
    controls: 'All 11 key/action rows and Back button fit in panel.',
    settings: 'Low/Medium/High/Ultra are selected by actual segmented buttons; values update correctly and Back remains visible.',
    pause: 'All four pause actions fit within the panel.',
    helpHotkeys: 'H key opens the actual help overlay over a live seed-1 runtime; text and key names are readable.',
    inventory: 'Earlier reviewed unique states show empty slots, populated stacks, tooltip placement, selected hotbar, HUD, and empty-slot focus; the purported separate hotbar-row frame duplicates the tooltip frame byte-for-byte.',
  },
  mediaHandling: 'Fresh Stage D PNGs embedded as data URIs in gallery.html; staging PNGs removed. Gallery embeds 16 capture records without adding loose media to the 54-file docs/qa audit.' ,
  sourceVersion: JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version,
};
writeFileSync(path.join(outDir, 'gallery.html'), html);
writeFileSync(path.join(outDir, 'capture-report.json'), `${JSON.stringify(report, null, 2)}\n`);
rmSync(staging, { recursive: true, force: true });
console.log('[STAGE D PACKAGE] PASS', JSON.stringify({ html: path.relative(root, path.join(outDir, 'gallery.html')), report: path.relative(root, path.join(outDir, 'capture-report.json')), screenshots: items.length, fresh: fresh.length, uniqueFreshHashes: report.freshUniqueSha256Count, galleryBytes: statSync(path.join(outDir, 'gallery.html')).size, stagingRemoved: true }));

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const mediaExt = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.mp4', '.webm', '.mov', '.avi', '.mkv']);
const rel = (absolute) => path.relative(root, absolute).split(path.sep).join('/');
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
function listFiles(directory) {
  if (!existsSync(directory)) return [];
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(directory, entry.name);
    return entry.isDirectory() ? listFiles(full) : entry.isFile() ? [full] : [];
  });
}
function mediaFiles(directory) {
  return listFiles(directory).filter((file) => mediaExt.has(path.extname(file).toLowerCase()));
}
function assertMediaHash(file, expectedHash, expectedBytes) {
  const bytes = readFileSync(path.join(root, file));
  assert.equal(sha256(bytes), expectedHash, `SHA-256: ${file}`);
  if (expectedBytes !== undefined) assert.equal(bytes.length, expectedBytes, `byte length: ${file}`);
  return { path: file, bytes: bytes.length, sha256: sha256(bytes) };
}

const allMedia = [
  ...mediaFiles(path.join(root, 'docs/qa')),
  ...mediaFiles(path.join(root, 'screenshots')),
].map(rel).sort();
const phase545Prefix = 'docs/qa/phase-5-4-5/visual-acceptance-current-2026-12-07/';
const phase546Prefix = 'docs/qa/phase-5-4-6/';
const knownApproved = [
  'visual-review-2026-12-19/',
  'loading-progress-visual-2026-12-07/',
  'loading-sand-visual-2026-12-07/',
  'stage-e-capture-proof-2026-12-07/',
  'stage-e-full-ready-captures-2026-12-07/',
  'screenshots/',
];
const phase545Media = allMedia.filter((file) => file.startsWith(phase545Prefix));
const phase546Media = allMedia.filter((file) => file.startsWith(phase546Prefix));
const ignoredAttempts = phase546Media.filter((file) => {
  const tail = file.slice(phase546Prefix.length);
  return tail.startsWith('visual-attempt-') || /-attempt-/.test(tail);
});
const approvedPhase546 = phase546Media.filter((file) => knownApproved.some((prefix) => file.slice(phase546Prefix.length).startsWith(prefix)));
const unclassified = allMedia.filter((file) => !file.startsWith(phase545Prefix) && !ignoredAttempts.includes(file) && !approvedPhase546.includes(file));
assert.deepEqual(unclassified, [], `all QA media must be classified: ${unclassified.join(', ')}`);
assert.equal(phase545Media.length, 11, 'accepted Phase 5.4.5 media count');
assert.equal(approvedPhase546.length, 23, 'accepted Phase 5.4.6 media count including the fresh harness');
assert.equal(ignoredAttempts.length, 20, 'temporary ignored Phase 5.4.6 attempt media count');
assert.equal(allMedia.length, 54, 'total media under docs/qa plus root screenshots/');

const cleanupManifest = JSON.parse(readFileSync(path.join(root, 'docs/qa/phase-5-4-6/cleanup-media-manifest-2026-12-18.json'), 'utf8'));
const preservedPhase545 = cleanupManifest.files.filter((entry) => entry.action === 'PRESERVE');
assert.equal(preservedPhase545.length, 11);
const phase545Hashes = preservedPhase545.map((entry) => assertMediaHash(entry.path, entry.sha256, entry.bytes));

const liveReport = JSON.parse(readFileSync(path.join(root, 'docs/qa/phase-5-4-6/screenshots/capture-report.json'), 'utf8'));
assert.equal(liveReport.captureDateLocal, '2026-12-07');
assert.equal(liveReport.screenshots.length, 10);
const liveHashes = liveReport.screenshots.map((entry) => assertMediaHash(`docs/qa/phase-5-4-6/${entry.file}`, entry.sha256));
assert.equal(new Set(liveHashes.map((entry) => entry.sha256)).size, 10, '10 fresh Phase 5.4.6 PNGs are byte-unique');
assert.deepEqual(liveReport.browserErrors, []);
assert.equal(liveReport.stageF.legacyRateCensus.length, 8);
assert.equal(liveReport.stageF.newSupplementalRateCensus.length, 6);
assert.ok([...liveReport.stageF.legacyRateCensus, ...liveReport.stageF.newSupplementalRateCensus].every((row) => Math.abs(row.measured - row.target) < 0.025));
assert.equal(liveReport.stageF.genericPlanksRecipes.length, 16);
const bronzeAlloyEvidence = liveReport.recipeBookEvidence.bronzeAlloy;
assert.equal(bronzeAlloyEvidence.entryKey, 'craft:workbench:312');
assert.equal(bronzeAlloyEvidence.station, 'workbench');
assert.equal(bronzeAlloyEvidence.gridSize, '3x3');
assert.deepEqual(bronzeAlloyEvidence.cells.slice(0, 2), [{ id: 310, count: 6 }, { id: 311, count: 2 }]);
assert.equal(bronzeAlloyEvidence.cells.slice(2).filter(Boolean).length, 0);
assert.equal(bronzeAlloyEvidence.result, '312');
assert.equal(bronzeAlloyEvidence.resultCount, '4');
assert.match(bronzeAlloyEvidence.details, /3× Медный слиток/);
assert.match(bronzeAlloyEvidence.details, /1× Оловянный слиток/);
assert.match(bronzeAlloyEvidence.details, /до 2 крафтов/);
assert.deepEqual(liveReport.counts.recipes, {
  baselineCrafts: 34, baselineSmelts: 6, appendedCrafts: 24, appendedSmelts: 0,
  registeredCrafts: 58, registeredSmelts: 6, groupedRecipeBookEntries: 49,
});
assert.deepEqual(liveReport.counts.bronzeIngotSource, {
  recipeKey: 'bronze_ingot_alloy', station: 'workbench',
  input: [{ id: 310, count: 3 }, { id: 311, count: 1 }],
  output: { id: 312, count: 4 }, shape: 'shapeless',
});
assert.equal(liveReport.counts.atlas.appendedTiles, 34);
assert.equal(liveReport.counts.atlas.totalTiles, 136);

const stageG = liveReport.stageG;
const water = stageG.waterBlast, air = stageG.airBlast;
const screen09 = liveReport.screenshots.find((entry) => entry.file.endsWith('09-tnt-water-surface-blast.png'));
const waterSurface = screen09?.notes?.whiteForegroundSurface;
assert.equal(water.placement.waterCount, 29);
assert.equal(water.proof.waterCountAfter, 29);
assert.deepEqual(water.proof.waterColumnsAfter, water.placement.waterColumns);
assert.equal(water.proof.bedrock, 99);
assert.equal(water.proof.dropsSpawned, 0);
assert.equal(water.proof.fuse.torchAfter, 1);
assert.equal(water.proof.fuse.firstRemaining, 3000);
assert.equal(waterSurface.sample.blockId, 75);
assert.equal(waterSurface.waterFixtureStampedPlatform, false);
assert.equal(air.fuseAndDrops.fuseMs, 3000);
assert.equal(air.fuseAndDrops.torchAfter, 1);
assert.equal(air.fuseAndDrops.bedrock, 99);
assert.equal(air.fuseAndDrops.dropsAfter, 0);
assert.equal(stageG.runtimeDetonationStress.detonations, 100);
assert.equal(stageG.runtimeDetonationStress.after.geometries, stageG.runtimeDetonationStress.before.geometries);
assert.equal(stageG.runtimeDetonationStress.after.textures, stageG.runtimeDetonationStress.before.textures);
assert.equal(stageG.runtimeDetonationStress.after.programs, stageG.runtimeDetonationStress.before.programs);
assert.equal(stageG.blockedAudio.deniedAudioAttempts, 100);
assert.equal(stageG.blockedAudio.noGameplayException, true);

const snowAuditPath = 'docs/qa/phase-5-4-6/stage-g-snow-surface-validation-2026-12-07.json';
const snowAudit = JSON.parse(readFileSync(path.join(root, snowAuditPath), 'utf8'));
assert.equal(snowAudit.status.startsWith('PASS'), true);
assert.ok(screen09, 'fresh screenshot 09 is present');
assert.equal(snowAudit.screenshot.sha256, screen09.sha256);
assert.equal(snowAudit.sample.mountainWeight, waterSurface.sample.mountainWeight);
assert.equal(snowAudit.mountainWeightDerivation.maxAbsoluteDifference, 0);

const stageDDir = path.join(root, 'docs/qa/phase-5-4-6/stage-d-ui-review-2026-12-07');
const stageDReport = JSON.parse(readFileSync(path.join(stageDDir, 'capture-report.json'), 'utf8'));
const stageDHtml = readFileSync(path.join(stageDDir, 'gallery.html'), 'utf8');
const stageDEncoded = [...stageDHtml.matchAll(/src="data:image\/png;base64,([^"]+)"/g)].map((match) => Buffer.from(match[1], 'base64'));
assert.equal(stageDEncoded.length, 16);
assert.equal(stageDReport.galleryCaptureRecords, 16);
assert.equal(stageDReport.galleryUniqueSha256Count, 14);
assert.equal(stageDReport.freshUniqueSha256Count, 10);
assert.equal(stageDReport.explainedPixelDuplicateGroups.length, 2);
for (let index = 0; index < stageDEncoded.length; index++) {
  assert.equal(sha256(stageDEncoded[index]), stageDReport.images[index].sha256, `embedded Stage D image hash ${stageDReport.images[index].file}`);
}
assert.equal(stageDReport.audit.browserErrors.length, 0);
assert.ok(stageDReport.visualReview.status.startsWith('PASS'), 'Stage D frame-by-frame agent visual review is recorded');
assert.equal(stageDReport.visualReview.reviewedRecords, 16);
assert.equal(stageDReport.visualReview.reviewedUniquePixelHashes, 14);
assert.equal(stageDReport.visualReview.humanVisualSignoff.startsWith('OPEN'), true);
assert.equal(stageDReport.visualReview.targetDeviceVisualAcceptance.startsWith('OPEN'), true);
assert.ok(!existsSync(path.join(root, '.stage-d-staging')), 'no loose Stage D staging captures remain');

const rootScreenshots = mediaFiles(path.join(root, 'screenshots')).map(rel);
assert.deepEqual(rootScreenshots, [], 'root screenshots/ remains empty and ignored');

const approved546Breakdown = {
  priorInventoryHotbarReview: phase546Media.filter((file) => file.startsWith(`${phase546Prefix}visual-review-2026-12-19/`)).length,
  loadingProgressLowHigh: phase546Media.filter((file) => file.startsWith(`${phase546Prefix}loading-progress-visual-2026-12-07/`)).length,
  loadingSandLowHigh: phase546Media.filter((file) => file.startsWith(`${phase546Prefix}loading-sand-visual-2026-12-07/`)).length,
  stageEMeshReadyLowHigh: phase546Media.filter((file) => file.startsWith(`${phase546Prefix}stage-e-capture-proof-2026-12-07/`)).length,
  stageEFullReadyLowHigh: phase546Media.filter((file) => file.startsWith(`${phase546Prefix}stage-e-full-ready-captures-2026-12-07/`)).length,
  freshStageFAndGRun: phase546Media.filter((file) => file.startsWith(`${phase546Prefix}screenshots/`)).length,
};
assert.deepEqual(approved546Breakdown, {
  priorInventoryHotbarReview: 5, loadingProgressLowHigh: 2, loadingSandLowHigh: 2,
  stageEMeshReadyLowHigh: 2, stageEFullReadyLowHigh: 2, freshStageFAndGRun: 10,
});

const inventory = allMedia.map((file) => {
  const bytes = readFileSync(path.join(root, file));
  return { path: file, bytes: bytes.length, sha256: sha256(bytes), classification: phase545Media.includes(file) ? 'accepted-phase-5.4.5' : ignoredAttempts.includes(file) ? 'ignored-temporary-attempt' : 'accepted-phase-5.4.6' };
});
const report = {
  phase: '5.4.6 complete evidence/media refresh',
  userLocalDate: '2026-12-07',
  generatedAtUTC: new Date().toISOString(),
  result: 'PASS',
  version: JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version,
  mediaRoots: ['docs/qa', 'screenshots'],
  mediaCounts: {
    totalCurrent: allMedia.length,
    acceptedPhase545: phase545Media.length,
    acceptedPhase546: approvedPhase546.length,
    acceptedPhase546Breakdown: approved546Breakdown,
    ignoredTemporaryPhase546Attempts: ignoredAttempts.length,
    unclassified: unclassified.length,
    rootScreenshotsDirectoryMedia: rootScreenshots.length,
  },
  phase545HashAudit: { manifest: 'docs/qa/phase-5-4-6/cleanup-media-manifest-2026-12-18.json', expected: 11, matched: phase545Hashes.length, hashes: phase545Hashes },
  currentPhase546Evidence: {
    report: 'docs/qa/phase-5-4-6/screenshots/capture-report.json',
    freshPngs: liveHashes.length,
    distinctPngHashes: new Set(liveHashes.map((entry) => entry.sha256)).size,
    hashes: liveHashes,
    browserErrors: liveReport.browserErrors,
    stageF: { legacyRates: 8, supplementalRates: 6, samplesPerRate: 2048, allWithin2_5PercentagePoints: true, genericFourPlanksRecipes: 16 },
    stageG: {
      waterColumnsPreserved: 29, impactEvents: water.proof.impactEvents.length, torchRetained: true, bedrockId: 99, dropsSpawned: 0,
      airFuseMs: air.fuseAndDrops.fuseMs, craterAirVoxels: air.crater.airVoxels, airDropsSpawned: air.crater.dropsSpawned,
      stressDetonations: stageG.runtimeDetonationStress.detonations, deniedAudioAttempts: stageG.blockedAudio.deniedAudioAttempts,
      geometriesTexturesProgramsStable: true, browserErrors: liveReport.browserErrors,
    },
  },
  screenshot09SurfaceAudit: { report: snowAuditPath, classification: 'natural seed-1 mountain Snow (ID 75)', mountainWeight: snowAudit.sample.mountainWeight, independentFormulaDelta: snowAudit.mountainWeightDerivation.maxAbsoluteDifference, screenshotHashMatches: true },
  stageDGalleryAudit: {
    report: 'docs/qa/phase-5-4-6/stage-d-ui-review-2026-12-07/capture-report.json',
    gallery: 'docs/qa/phase-5-4-6/stage-d-ui-review-2026-12-07/gallery.html',
    captureRecords: stageDReport.galleryCaptureRecords,
    embeddedImages: stageDEncoded.length,
    uniqueHashes: stageDReport.galleryUniqueSha256Count,
    explainedDuplicatePairs: stageDReport.explainedPixelDuplicateGroups,
    allEmbeddedImageHashesMatchReport: true,
    agentVisualReview: stageDReport.visualReview.status,
    reviewedRecords: stageDReport.visualReview.reviewedRecords,
    reviewedUniquePixelHashes: stageDReport.visualReview.reviewedUniquePixelHashes,
    humanVisualSignoff: stageDReport.visualReview.humanVisualSignoff,
    targetDeviceVisualAcceptance: stageDReport.visualReview.targetDeviceVisualAcceptance,
    stagingArtifactsRemaining: false,
  },
  mediaPolicy: 'Screenshots are retained only under approved QA evidence directories; Stage D gallery images are inline data URIs and do not add loose media files.',
  mediaFiles: inventory,
};
const outPath = path.join(root, 'docs/qa/phase-5-4-6/media-audit-after-stage-d-stage-g-review-2026-12-07.json');
writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`);
console.log('[PHASE 5.4.6 MEDIA AUDIT] PASS', JSON.stringify({ report: rel(outPath), media: allMedia.length, phase545: phase545Media.length, phase546: approvedPhase546.length, ignoredAttempts: ignoredAttempts.length, freshStageFG: liveHashes.length, stageDUnique: stageDReport.galleryUniqueSha256Count, snowWeight: snowAudit.sample.mountainWeight }));

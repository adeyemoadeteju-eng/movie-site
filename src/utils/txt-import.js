import { classifyTorrentSource } from './anime-media-organizer.js';
import { parseTorrentBatch, queueTorrentSources } from './torrent-library.js';

export async function importTxtFilesSequentially({
  files,
  checkEntries,
  refreshItems = () => {},
  onProgress = () => {},
  queueSources = queueTorrentSources,
  maxMagnetsPerFile = 30
}) {
  let added = 0;
  let duplicates = 0;
  let rejected = 0;
  let detected = 0;
  let skipped = 0;
  let checked = 0;
  let processedFiles = 0;
  let readErrors = 0;
  let stopped = false;
  let stopReason = '';
  let availabilityPaused = false;
  let availabilityFailureCount = 0;

  for (let index = 0; index < files.length; index += 1) {
    const file = files[index];
    onProgress({
      fileNumber: index + 1,
      totalFiles: files.length,
      fileName: file.name,
      added,
      checked
    });

    let contents;
    try {
      contents = await file.text();
    } catch {
      readErrors += 1;
      processedFiles += 1;
      continue;
    }

    const allSources = parseTorrentBatch(contents);
    detected += allSources.length;
    const sources = allSources.slice(0, maxMagnetsPerFile);
    skipped += Math.max(0, allSources.length - maxMagnetsPerFile);
    const records = sources.map(source => {
      const parsed = classifyTorrentSource(source);
      return {
        source,
        label: parsed.title || parsed.releaseName,
        organization: { ...parsed, languageHints: parsed.audioLanguages || [] }
      };
    });
    const queued = queueSources(records);
    if (!queued.ok) {
      stopped = true;
      stopReason = queued.reason || 'The library could not save more magnets.';
      break;
    }

    added += queued.added.length;
    duplicates += queued.duplicates.length;
    rejected += queued.rejected;
    processedFiles += 1;
    refreshItems();
    onProgress({
      fileNumber: index + 1,
      totalFiles: files.length,
      fileName: file.name,
      magnetsInFile: sources.length,
      added,
      checked
    });

    // A failed availability request pauses further checks for this import,
    // but never prevents later TXT files from being read and saved.
    if (checkEntries && queued.pending.length && !availabilityPaused) {
      let ok = false;
      try {
        ok = await checkEntries(queued.pending, file, index);
      } catch {
        ok = false;
      }
      if (!ok) {
        availabilityPaused = true;
        availabilityFailureCount = queued.pending.length;
      } else {
        checked += queued.pending.length;
      }
    }
  }

  return {
    added,
    duplicates,
    rejected,
    detected,
    skipped,
    checked,
    processedFiles,
    readErrors,
    stopped,
    stopReason,
    availabilityPaused,
    availabilityFailureCount
  };
}

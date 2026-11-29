#!/usr/bin/env node
// Convert a saved Microsoft To Do JSON dump into Local-First ToDo PWA v2.4 repository files.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

import { convertMsTodoDump } from "./converter.js";

const DEFAULT_IN_PATH = "tmp/ms_todo_dump.json";
const DEFAULT_OUT_DIR = "tmp/ms_todo_converted";

function parseArgs(argv) {
  let inPath = DEFAULT_IN_PATH;
  let outDir = DEFAULT_OUT_DIR;
  let timeZone = "Asia/Tokyo";
  let keepCompleted = false;
  let preserveDefaultListName = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--in" && argv[i + 1]) {
      inPath = argv[i + 1];
      i += 1;
    } else if (arg === "--out" && argv[i + 1]) {
      outDir = argv[i + 1];
      i += 1;
    } else if (arg === "--tz" && argv[i + 1]) {
      timeZone = argv[i + 1];
      i += 1;
    } else if (arg === "--keep-completed") {
      keepCompleted = true;
    } else if (arg === "--preserve-default-name") {
      preserveDefaultListName = true;
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: node tools/ms-todo-migrate/convert_to_app_format.mjs [options]\n" +
          "  --in <file>               Input JSON dump (default: tmp/ms_todo_dump.json)\n" +
          "  --out <dir>               Output directory (default: tmp/ms_todo_converted)\n" +
          "  --tz <IANA timeZone>      Target timeZone for UTC due dates (default: Asia/Tokyo)\n" +
          "  --keep-completed          Keep completed tasks in tasks/*.md instead of archive/*.md\n" +
          "  --preserve-default-name   Keep the original MS To Do default list display name",
      );
      process.exit(0);
    }
  }

  return { inPath, outDir, timeZone, keepCompleted, preserveDefaultListName };
}

async function writeRelativeFile(baseDir, relPath, content) {
  const target = path.join(baseDir, ...relPath.split("/"));
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, content);
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const resolvedIn = path.resolve(opts.inPath);
  const resolvedOut = path.resolve(opts.outDir);

  const rawJson = await readFile(resolvedIn, "utf8");
  const dump = JSON.parse(rawJson);

  const result = convertMsTodoDump(dump, {
    timeZone: opts.timeZone,
    keepCompleted: opts.keepCompleted,
    preserveDefaultListName: opts.preserveDefaultListName,
  });

  await mkdir(resolvedOut, { recursive: true });
  await writeRelativeFile(resolvedOut, "groups.json", result.groupsJsonText);

  for (const file of result.taskFiles) {
    await writeRelativeFile(resolvedOut, file.path, file.content);
  }
  for (const file of result.archiveFiles) {
    await writeRelativeFile(resolvedOut, file.path, file.content);
  }
  for (const asset of result.assetFiles) {
    await writeRelativeFile(resolvedOut, asset.path, asset.bytes);
  }
  for (const att of result.unconvertedAttachments) {
    await writeRelativeFile(resolvedOut, att.path, att.bytes);
  }
  await writeRelativeFile(resolvedOut, "migration_report.md", result.reportMarkdown);

  console.log(`Converted files written to: ${resolvedOut}`);
  console.log(
    `Summary: ${result.stats.groupCount} group(s), ${result.stats.activeTaskCount} active task(s), ` +
      `${result.stats.archivedTaskCount} archived task(s), ${result.stats.subtaskCount} subtask(s), ` +
      `${result.stats.jpegAssetCount} JPEG asset(s), ${result.stats.otherAttachmentCount} other attachment(s), ` +
      `${result.stats.noteCount} preserved note(s), ${result.stats.unsupportedRecurrenceCount} unsupported recurrence(s).`,
  );
  console.log(`See ${path.join(resolvedOut, "migration_report.md")} for details.`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});

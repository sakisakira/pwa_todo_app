// Pure conversion logic from Microsoft Graph To Do JSON dump to Local-First ToDo PWA v2.4 format.

import {
  buildAssetMarkdownPath,
  generateAssetFilename,
  sanitizeImageAlt,
} from "../../html/js/domain/assets.js";
import {
  allocateGroupEntry,
  buildArchiveFilePath,
  buildTaskFilePath,
  sanitizeSlug,
  serializeGroupsJson,
} from "../../html/js/domain/groups.js";
import { serializeTask, serializeTaskDocument } from "../../html/js/domain/markdown.js";

/**
 * Collapse multiline text into a clean single-line title while preserving UTF-8 / emoji characters.
 * @param {unknown} value
 * @returns {string}
 */
export function normalizeSingleLineText(value) {
  return String(value ?? "")
    .replace(/\r?\n+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Format a UTC Date into YYYY-MM-DD in the specified IANA timeZone using Intl.DateTimeFormat.
 * @param {Date} date
 * @param {string} timeZone
 * @returns {string}
 */
function formatDateInTimeZone(date, timeZone) {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const parts = formatter.formatToParts(date);
  const year = parts.find((p) => p.type === "year")?.value ?? "";
  const month = parts.find((p) => p.type === "month")?.value ?? "";
  const day = parts.find((p) => p.type === "day")?.value ?? "";
  return `${year}-${month}-${day}`;
}

/**
 * Convert a Microsoft Graph dateTimeTimeZone object (or ISO timestamp string) into a YYYY-MM-DD date string.
 * Microsoft To Do commonly stores local calendar due dates as UTC midnight-shifted timestamps
 * (e.g. 2026-11-28T15:00:00.0000000 UTC for 2026-11-29 in Asia/Tokyo), so UTC values are converted
 * into the target timeZone before extracting the calendar date.
 * @param {{ dateTime?: string, timeZone?: string } | string | null | undefined} value
 * @param {string} [targetTimeZone="Asia/Tokyo"]
 * @returns {string | null}
 */
export function convertGraphDateToLocalDate(value, targetTimeZone = "Asia/Tokyo") {
  if (!value) {
    return null;
  }

  let rawDateTime = "";
  let sourceTz = "UTC";

  if (typeof value === "string") {
    rawDateTime = value.trim();
  } else if (typeof value === "object" && typeof value.dateTime === "string") {
    rawDateTime = value.dateTime.trim();
    sourceTz = typeof value.timeZone === "string" && value.timeZone.trim() ? value.timeZone.trim() : "UTC";
  }

  if (!rawDateTime) {
    return null;
  }

  // If the payload is already expressed in a non-UTC local time zone without an explicit offset,
  // extract the calendar date directly to avoid double-shifting.
  const hasExplicitOffset = /(?:Z|[+-]\d{2}:?\d{2})$/i.test(rawDateTime);
  if (!hasExplicitOffset && sourceTz.toUpperCase() !== "UTC" && sourceTz.toUpperCase() !== "ETC/UTC") {
    const directMatch = /^(\d{4}-\d{2}-\d{2})/.exec(rawDateTime);
    return directMatch ? directMatch[1] : null;
  }

  // Normalize 7-digit fractional seconds from .NET/Graph timestamps to 3-digit milliseconds.
  const normalizedIso = rawDateTime.replace(/(\.\d{3})\d+/, "$1") + (hasExplicitOffset ? "" : "Z");
  const parsed = new Date(normalizedIso);
  if (Number.isNaN(parsed.getTime())) {
    const fallbackMatch = /^(\d{4}-\d{2}-\d{2})/.exec(rawDateTime);
    return fallbackMatch ? fallbackMatch[1] : null;
  }

  return formatDateInTimeZone(parsed, targetTimeZone);
}

/**
 * Map a Microsoft Graph patternedRecurrence object to this app's spec v2.4 repeat rule.
 * Unsupported patterns are returned with an explanation so they are logged in migration_report.md.
 * @param {{ pattern?: { type?: string, interval?: number, daysOfWeek?: string[] } } | null | undefined} recurrence
 * @returns {{ repeat: string | null, unsupportedReason: string | null }}
 */
export function mapGraphRecurrence(recurrence) {
  if (!recurrence || typeof recurrence !== "object" || !recurrence.pattern) {
    return { repeat: null, unsupportedReason: null };
  }

  const pattern = recurrence.pattern;
  const type = String(pattern.type ?? "");
  const interval = Number(pattern.interval ?? 1);

  if (interval === 1) {
    if (type === "daily") {
      return { repeat: "daily", unsupportedReason: null };
    }
    if (type === "weekly") {
      const days = Array.isArray(pattern.daysOfWeek) ? pattern.daysOfWeek : [];
      if (days.length <= 1) {
        return { repeat: "weekly", unsupportedReason: null };
      }
    }
    if (type === "absoluteMonthly") {
      return { repeat: "monthly", unsupportedReason: null };
    }
    if (type === "absoluteYearly") {
      return { repeat: "yearly", unsupportedReason: null };
    }
  }

  const daysInfo =
    Array.isArray(pattern.daysOfWeek) && pattern.daysOfWeek.length > 0
      ? `, daysOfWeek=[${pattern.daysOfWeek.join(",")}]`
      : "";
  return {
    repeat: null,
    unsupportedReason: `${type || "unknown"} (interval=${interval}${daysInfo})`,
  };
}

/**
 * Extract plain text from a Microsoft Graph itemBody ({ content, contentType }).
 * @param {{ content?: string, contentType?: string } | null | undefined} body
 * @returns {string}
 */
export function extractNoteText(body) {
  if (!body || typeof body.content !== "string") {
    return "";
  }
  const raw = body.content;
  if (!raw.trim()) {
    return "";
  }
  if (String(body.contentType ?? "").toLowerCase() === "html") {
    return raw
      .replace(/<br\s*\/?>/gi, "\n")
      .replace(/<\/(?:p|div|li|h[1-6])>/gi, "\n")
      .replace(/<[^>]+>/g, "")
      .replace(/&nbsp;/gi, " ")
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, '"')
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }
  return raw.trim();
}

/**
 * Sanitize a raw filename segment for saving unconverted attachments safely.
 * @param {string} name
 * @returns {string}
 */
function sanitizeExportFilename(name) {
  const cleaned = String(name ?? "attachment")
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, "_")
    .trim();
  return cleaned || "attachment";
}

/**
 * Check whether a Graph attachment is a JPEG image with inline base64 contentBytes.
 * @param {{ name?: string, contentType?: string, contentBytes?: string }} att
 */
function isInlineJpegAttachment(att) {
  if (!att || typeof att.contentBytes !== "string" || !att.contentBytes) {
    return false;
  }
  const ct = String(att.contentType ?? "").toLowerCase();
  const name = String(att.name ?? "").toLowerCase();
  return ct === "image/jpeg" || ct === "image/jpg" || name.endsWith(".jpg") || name.endsWith(".jpeg");
}

/**
 * Convert a Microsoft To Do raw dump object into Local-First ToDo PWA v2.4 repository files.
 * @param {{ lists?: Array<any> }} dump
 * @param {{
 *   timeZone?: string,
 *   keepCompleted?: boolean,
 *   preserveDefaultListName?: boolean,
 *   defaultYear?: number,
 *   todayDate?: string,
 *   randomFn?: () => number
 * }} [options={}]
 */
export function convertMsTodoDump(dump, options = {}) {
  const timeZone = options.timeZone ?? "Asia/Tokyo";
  const keepCompleted = Boolean(options.keepCompleted);
  const preserveDefaultListName = Boolean(options.preserveDefaultListName);
  const defaultYear = options.defaultYear ?? new Date().getFullYear();
  const todayDate = options.todayDate ?? formatDateInTimeZone(new Date(), timeZone);
  const randomFn = options.randomFn;

  const rawLists = Array.isArray(dump?.lists) ? dump.lists : [];

  // Place the default list ("defaultList") first so it always maps to 0001_inbox.
  const defaultList = rawLists.find((l) => l?.wellknownListName === "defaultList") ?? null;
  const otherLists = rawLists.filter((l) => l !== defaultList);

  /** @type {Array<{ id: string, name: string, file: string }>} */
  const groupEntries = [];
  /** @type {Array<{ path: string, content: string }>} */
  const taskFiles = [];
  /** @type {Array<{ path: string, content: string }>} */
  const archiveFiles = [];
  /** @type {Array<{ path: string, bytes: Uint8Array }>} */
  const assetFiles = [];
  /** @type {Array<{ path: string, bytes: Uint8Array, groupName: string, taskTitle: string, name: string, contentType: string }>} */
  const unconvertedAttachments = [];

  /** @type {Array<{ groupName: string, taskTitle: string, note: string }>} */
  const preservedNotes = [];
  /** @type {Array<{ groupName: string, taskTitle: string, reason: string }>} */
  const unsupportedRecurrences = [];
  /** @type {Set<string>} */
  const allocatedAssetNames = new Set();

  let activeTaskCount = 0;
  let archivedTaskCount = 0;
  let subtaskCount = 0;

  let nextId = 2;

  /** @type {Array<{ entry: { id: string, name: string, file: string }, rawList: any }>} */
  const plannedGroups = [];

  const inboxName =
    defaultList && preserveDefaultListName && normalizeSingleLineText(defaultList.displayName)
      ? normalizeSingleLineText(defaultList.displayName)
      : "インボックス";

  plannedGroups.push({
    entry: {
      id: "0001_inbox",
      name: inboxName,
      file: buildTaskFilePath("0001_inbox"),
    },
    rawList: defaultList,
  });

  for (const list of otherLists) {
    const name = normalizeSingleLineText(list?.displayName) || `リスト ${nextId}`;
    const slug = sanitizeSlug(name);
    const allocated = allocateGroupEntry(nextId, name, slug);
    nextId = allocated.nextId;
    plannedGroups.push({
      entry: allocated.entry,
      rawList: list,
    });
  }

  for (const { entry, rawList } of plannedGroups) {
    groupEntries.push(entry);

    const rawTasks = Array.isArray(rawList?.tasks) ? rawList.tasks : [];
    const activeTasks = [];
    /** @type {Map<number, Array<any>>} */
    const archivedByYear = new Map();

    for (const rawTask of rawTasks) {
      const title = normalizeSingleLineText(rawTask?.title) || "(無題のタスク)";
      const completed = String(rawTask?.status ?? "").toLowerCase() === "completed";
      const due = convertGraphDateToLocalDate(rawTask?.dueDateTime, timeZone);

      const recurrenceInfo = mapGraphRecurrence(rawTask?.recurrence);
      if (recurrenceInfo.unsupportedReason) {
        unsupportedRecurrences.push({
          groupName: entry.name,
          taskTitle: title,
          reason: recurrenceInfo.unsupportedReason,
        });
      }

      const rawSteps = Array.isArray(rawTask?.checklistItems) ? rawTask.checklistItems : [];
      const subtasks = rawSteps
        .map((step) => ({
          title: normalizeSingleLineText(step?.displayName),
          completed: Boolean(step?.isChecked),
        }))
        .filter((step) => step.title.length > 0);
      subtaskCount += subtasks.length;

      const noteText = extractNoteText(rawTask?.body);
      if (noteText) {
        preservedNotes.push({
          groupName: entry.name,
          taskTitle: title,
          note: noteText,
        });
      }

      const images = [];
      const rawAttachments = Array.isArray(rawTask?.attachments) ? rawTask.attachments : [];
      for (const att of rawAttachments) {
        if (!att || typeof att.contentBytes !== "string" || !att.contentBytes) {
          continue;
        }
        const buf = Buffer.from(att.contentBytes, "base64");
        const bytes = new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);

        if (isInlineJpegAttachment(att)) {
          const attDate =
            convertGraphDateToLocalDate(rawTask?.createdDateTime, timeZone) ?? todayDate;
          let filename = generateAssetFilename(attDate, randomFn);
          let guard = 0;
          while (allocatedAssetNames.has(filename) && guard < 20) {
            filename = generateAssetFilename(attDate, randomFn);
            guard += 1;
          }
          allocatedAssetNames.add(filename);
          assetFiles.push({
            path: `assets/${filename}`,
            bytes,
          });
          images.push({
            alt: sanitizeImageAlt(att.name || "添付画像"),
            path: buildAssetMarkdownPath(filename),
          });
        } else {
          const safeName = sanitizeExportFilename(att.name || "file");
          const outName = `${entry.id}_${unconvertedAttachments.length + 1}_${safeName}`;
          unconvertedAttachments.push({
            path: `attachments_unconverted/${outName}`,
            bytes,
            groupName: entry.name,
            taskTitle: title,
            name: String(att.name ?? safeName),
            contentType: String(att.contentType ?? "application/octet-stream"),
          });
        }
      }

      const taskObj = {
        title,
        completed,
        due,
        repeat: completed ? null : recurrenceInfo.repeat,
        subtasks,
        images,
      };

      if (completed && !keepCompleted) {
        const completedDate =
          convertGraphDateToLocalDate(rawTask?.completedDateTime, timeZone) ??
          convertGraphDateToLocalDate(rawTask?.lastModifiedDateTime, timeZone);
        const year = completedDate ? Number.parseInt(completedDate.slice(0, 4), 10) : defaultYear;
        const safeYear = Number.isInteger(year) && year >= 1970 ? year : defaultYear;
        if (!archivedByYear.has(safeYear)) {
          archivedByYear.set(safeYear, []);
        }
        archivedByYear.get(safeYear).push(taskObj);
        archivedTaskCount += 1;
      } else {
        activeTasks.push(taskObj);
        activeTaskCount += 1;
      }
    }

    const mdContent = serializeTaskDocument({
      title: entry.name,
      sections: [{ type: "main", heading: null, tasks: activeTasks }],
    });
    taskFiles.push({
      path: entry.file,
      content: mdContent,
    });

    const sortedYears = [...archivedByYear.keys()].sort((a, b) => a - b);
    for (const year of sortedYears) {
      const yearTasks = archivedByYear.get(year);
      const archivePath = buildArchiveFilePath(entry.id, year);
      const block = yearTasks.map((task) => serializeTask(task)).join("\n");
      archiveFiles.push({
        path: archivePath,
        content: `# ${entry.name} (${year} アーカイブ)\n\n${block}\n`,
      });
    }
  }

  const groupsJsonText = serializeGroupsJson({
    nextId,
    groups: groupEntries,
  });

  const stats = {
    groupCount: groupEntries.length,
    activeTaskCount,
    archivedTaskCount,
    subtaskCount,
    noteCount: preservedNotes.length,
    unsupportedRecurrenceCount: unsupportedRecurrences.length,
    jpegAssetCount: assetFiles.length,
    otherAttachmentCount: unconvertedAttachments.length,
  };

  const reportLines = [
    "# Microsoft To Do 移行レポート",
    "",
    "## 変換サマリー",
    `- グループ数: ${stats.groupCount}`,
    `- アクティブタスク数（\`tasks/*.md\`）: ${stats.activeTaskCount}`,
    `- アーカイブ振り分け数（\`archive/*.md\`）: ${stats.archivedTaskCount}`,
    `- サブタスク（ステップ）数: ${stats.subtaskCount}`,
    `- JPEG 添付画像数（\`assets/*.jpg\`）: ${stats.jpegAssetCount}`,
    `- 非 JPEG 添付ファイル数（\`attachments_unconverted/\`）: ${stats.otherAttachmentCount}`,
    `- 退避したタスクメモ数: ${stats.noteCount}`,
    `- 手動確認が必要な繰り返しルール数: ${stats.unsupportedRecurrenceCount}`,
    "",
  ];

  if (unsupportedRecurrences.length > 0) {
    reportLines.push("## 手動確認が必要な繰り返しルール", "");
    for (const item of unsupportedRecurrences) {
      reportLines.push(`- **${item.groupName}** / ${item.taskTitle}: \`${item.reason}\``);
    }
    reportLines.push("");
  }

  if (unconvertedAttachments.length > 0) {
    reportLines.push(
      "## 非 JPEG 添付ファイル（手動確認・アプリから再添付が必要）",
      "",
      "本アプリ仕様（v2.4）では添付画像を JPEG へ一本化しているため、PNG 等の画像は `attachments_unconverted/` に原本を退避しています。",
      "",
    );
    for (const item of unconvertedAttachments) {
      reportLines.push(
        `- **${item.groupName}** / ${item.taskTitle}: \`${item.name}\` (${item.contentType}) -> \`${item.path}\``,
      );
    }
    reportLines.push("");
  }

  if (preservedNotes.length > 0) {
    reportLines.push(
      "## 退避したタスクメモ（MS To Do Notes）",
      "",
      "本アプリの厳格 Markdown サブセットには本文メモ欄がないため、消失防止として以下に退避しています。",
      "",
    );
    for (const item of preservedNotes) {
      reportLines.push(`### ${item.groupName} / ${item.taskTitle}`, "", item.note, "");
    }
  }

  return {
    groupsJsonText,
    taskFiles,
    archiveFiles,
    assetFiles,
    unconvertedAttachments,
    reportMarkdown: `${reportLines.join("\n").trimEnd()}\n`,
    stats,
  };
}

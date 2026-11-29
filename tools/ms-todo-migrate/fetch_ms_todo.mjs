#!/usr/bin/env node
// Fetch all Microsoft To Do lists, tasks, checklistItems (subtasks), and attachments
// via Microsoft Graph API using a temporary Graph Explorer token from MS_GRAPH_TOKEN.

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const GRAPH_BASE = "https://graph.microsoft.com/v1.0";
const DEFAULT_OUT_PATH = "tmp/ms_todo_dump.json";

function parseArgs(argv) {
  let outPath = DEFAULT_OUT_PATH;
  let skipAttachments = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--out" && argv[i + 1]) {
      outPath = argv[i + 1];
      i += 1;
    } else if (arg === "--skip-attachments") {
      skipAttachments = true;
    } else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: node tools/ms-todo-migrate/fetch_ms_todo.mjs [--out tmp/ms_todo_dump.json] [--skip-attachments]\n" +
          "Set MS_GRAPH_TOKEN environment variable with a Graph Explorer Access Token (Tasks.Read).",
      );
      process.exit(0);
    }
  }

  return { outPath, skipAttachments };
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Perform a single authenticated GET request to Microsoft Graph with basic 429 retry handling.
 * @param {string} url
 * @param {string} token
 */
async function graphGetJson(url, token) {
  const maxRetries = 4;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const response = await fetch(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/json",
      },
    });

    if (response.status === 401) {
      throw new Error(
        "Microsoft Graph API returned 401 Unauthorized. " +
          "Graph Explorer の一時トークンが期限切れ（約1時間）か、Tasks.Read 権限が未同意の可能性があります。",
      );
    }

    if (response.status === 429 && attempt < maxRetries) {
      const retryAfterSec = Number.parseInt(response.headers.get("retry-after") ?? "3", 10);
      const waitMs = Math.max(1000, (Number.isFinite(retryAfterSec) ? retryAfterSec : 3) * 1000);
      console.warn(`Rate limited (429). Retrying after ${waitMs}ms...`);
      await sleep(waitMs);
      continue;
    }

    if (!response.ok) {
      const bodyText = await response.text().catch(() => "");
      throw new Error(`Graph API request failed (${response.status}) for ${url}: ${bodyText}`);
    }

    return response.json();
  }

  throw new Error(`Graph API request failed after retries: ${url}`);
}

/**
 * Follow @odata.nextLink pagination links until every item in a collection is retrieved.
 * @param {string} initialUrl
 * @param {string} token
 * @returns {Promise<Array<any>>}
 */
async function fetchAllPages(initialUrl, token) {
  const items = [];
  let nextUrl = initialUrl;

  while (nextUrl) {
    const page = await graphGetJson(nextUrl, token);
    if (Array.isArray(page.value)) {
      items.push(...page.value);
    }
    nextUrl = typeof page["@odata.nextLink"] === "string" ? page["@odata.nextLink"] : null;
  }

  return items;
}

async function main() {
  const { outPath, skipAttachments } = parseArgs(process.argv.slice(2));
  const token = String(process.env.MS_GRAPH_TOKEN ?? "").trim();

  if (!token) {
    console.error(
      "Error: 環境変数 MS_GRAPH_TOKEN が設定されていません。\n" +
        "Graph Explorer (https://developer.microsoft.com/graph/graph-explorer) でサインイン＆ Tasks.Read 同意後、\n" +
        'Access token をコピーして PowerShell で `$env:MS_GRAPH_TOKEN = "..."` を設定してから実行してください。',
    );
    process.exit(1);
  }

  console.log("Fetching Microsoft To Do lists...");
  const rawLists = await fetchAllPages(`${GRAPH_BASE}/me/todo/lists`, token);
  console.log(`Found ${rawLists.length} list(s).`);

  const exportedLists = [];
  let totalTasks = 0;
  let totalChecklistItems = 0;
  let totalAttachments = 0;

  for (let li = 0; li < rawLists.length; li += 1) {
    const list = rawLists[li];
    const encodedListId = encodeURIComponent(list.id);
    console.log(`[${li + 1}/${rawLists.length}] Fetching tasks for "${list.displayName}"...`);

    const tasks = await fetchAllPages(
      `${GRAPH_BASE}/me/todo/lists/${encodedListId}/tasks?$top=100`,
      token,
    );

    const enrichedTasks = [];
    for (const task of tasks) {
      const encodedTaskId = encodeURIComponent(task.id);
      const checklistItems = await fetchAllPages(
        `${GRAPH_BASE}/me/todo/lists/${encodedListId}/tasks/${encodedTaskId}/checklistItems`,
        token,
      );
      totalChecklistItems += checklistItems.length;

      let attachments = [];
      if (!skipAttachments && task.hasAttachments === true) {
        const attSummaries = await fetchAllPages(
          `${GRAPH_BASE}/me/todo/lists/${encodedListId}/tasks/${encodedTaskId}/attachments`,
          token,
        );
        for (const summary of attSummaries) {
          if (typeof summary.contentBytes === "string" && summary.contentBytes) {
            attachments.push(summary);
          } else if (summary.id) {
            const detail = await graphGetJson(
              `${GRAPH_BASE}/me/todo/lists/${encodedListId}/tasks/${encodedTaskId}/attachments/${encodeURIComponent(summary.id)}`,
              token,
            );
            attachments.push(detail);
          }
        }
        totalAttachments += attachments.length;
      }

      enrichedTasks.push({
        ...task,
        checklistItems,
        attachments,
      });
    }

    totalTasks += enrichedTasks.length;
    exportedLists.push({
      ...list,
      tasks: enrichedTasks,
    });
  }

  const dump = {
    exportedAt: new Date().toISOString(),
    source: "microsoft-graph-v1.0",
    lists: exportedLists,
  };

  const resolvedOut = path.resolve(outPath);
  await mkdir(path.dirname(resolvedOut), { recursive: true });
  await writeFile(resolvedOut, `${JSON.stringify(dump, null, 2)}\n`, "utf8");

  console.log("");
  console.log(`Dump saved to: ${resolvedOut}`);
  console.log(
    `Summary: ${exportedLists.length} list(s), ${totalTasks} task(s), ${totalChecklistItems} subtask(s), ${totalAttachments} attachment(s).`,
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
});

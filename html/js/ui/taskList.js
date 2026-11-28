// Task list, subtask list, parse warning banner, and task edit/move dialogs.

import { isOverdueTask } from "../domain/recurrence.js";

/**
 * Format the device's local calendar date as YYYY-MM-DD.
 * @param {Date} [date=new Date()]
 * @returns {string}
 */
export function getLocalTodayDateString(date = new Date()) {
  const y = String(date.getFullYear()).padStart(4, "0");
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Bind handle-only drag-and-drop reorder to prevent accidental mobile scroll drags.
 * @param {HTMLElement} itemEl
 * @param {HTMLElement} handleEl
 * @param {string} scopeKey
 * @param {number} index
 * @param {{ getDrag: () => { scopeKey: string, index: number } | null, setDrag: (v: { scopeKey: string, index: number } | null) => void, onReorder: (from: number, to: number) => void }} dragCtx
 */
function attachScopedHandleDrag(itemEl, handleEl, scopeKey, index, dragCtx) {
  itemEl.draggable = false;

  handleEl.addEventListener("pointerdown", () => {
    itemEl.draggable = true;
  });

  const resetDraggable = () => {
    itemEl.draggable = false;
  };
  handleEl.addEventListener("pointerup", resetDraggable);
  handleEl.addEventListener("pointercancel", resetDraggable);

  itemEl.addEventListener("dragstart", (event) => {
    event.stopPropagation();
    dragCtx.setDrag({ scopeKey, index });
    itemEl.classList.add("is-dragging");
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", `${scopeKey}:${index}`);
    }
  });

  itemEl.addEventListener("dragover", (event) => {
    const active = dragCtx.getDrag();
    if (!active || active.scopeKey !== scopeKey) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    itemEl.classList.add("is-drag-over");
  });

  itemEl.addEventListener("dragleave", () => {
    itemEl.classList.remove("is-drag-over");
  });

  itemEl.addEventListener("drop", (event) => {
    const active = dragCtx.getDrag();
    if (!active || active.scopeKey !== scopeKey) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    itemEl.classList.remove("is-drag-over");
    dragCtx.setDrag(null);
    if (active.index !== index) {
      dragCtx.onReorder(active.index, index);
    }
  });

  itemEl.addEventListener("dragend", () => {
    itemEl.draggable = false;
    itemEl.classList.remove("is-dragging");
    dragCtx.setDrag(null);
  });
}

/**
 * Initialize the main task list UI, quick-add form, and edit/move modals.
 * @param {{
 *   doc: Document,
 *   store: ReturnType<import("../storage/todoStore.js").createTodoStore>,
 *   onError?: (err: unknown) => void
 * }} params
 */
export function initTaskList({ doc, store, onError }) {
  const addTaskFormEl = /** @type {HTMLFormElement | null} */ (doc.getElementById("add-task-form"));
  const addTaskTitleEl = /** @type {HTMLInputElement | null} */ (doc.getElementById("new-task-title"));
  const addTaskDueEl = /** @type {HTMLInputElement | null} */ (doc.getElementById("new-task-due"));
  const taskListRegionEl = doc.getElementById("task-list-region");
  const alertBannerEl = doc.getElementById("alert-banner-region");

  const editDialogEl = /** @type {HTMLDialogElement | null} */ (doc.getElementById("task-edit-dialog"));
  const editFormEl = /** @type {HTMLFormElement | null} */ (doc.getElementById("task-edit-form"));
  const editTitleEl = /** @type {HTMLInputElement | null} */ (doc.getElementById("task-edit-title"));
  const editDueEl = /** @type {HTMLInputElement | null} */ (doc.getElementById("task-edit-due"));
  const editClearDueBtn = doc.getElementById("task-edit-clear-due");
  const editCancelBtn = doc.getElementById("task-edit-cancel");

  const moveDialogEl = /** @type {HTMLDialogElement | null} */ (doc.getElementById("task-move-dialog"));
  const moveFormEl = /** @type {HTMLFormElement | null} */ (doc.getElementById("task-move-form"));
  const moveTaskLabelEl = doc.getElementById("task-move-label");
  const moveTargetSelectEl = /** @type {HTMLSelectElement | null} */ (
    doc.getElementById("task-move-target")
  );
  const moveCancelBtn = doc.getElementById("task-move-cancel");

  if (!taskListRegionEl) {
    return { render() {} };
  }

  /** @type {{ groupId: string, sectionIndex: number, taskIndex: number } | null} */
  let editTarget = null;
  /** @type {{ groupId: string, sectionIndex: number, taskIndex: number } | null} */
  let moveTarget = null;
  /** @type {{ scopeKey: string, index: number } | null} */
  let activeDrag = null;
  /** @type {Set<string>} */
  const openSubtaskForms = new Set();

  const runSafe = async (fn) => {
    try {
      await fn();
    } catch (error) {
      if (onError) {
        onError(error);
      } else {
        console.error(error);
      }
    }
  };

  if (addTaskFormEl && addTaskTitleEl && addTaskDueEl) {
    addTaskFormEl.addEventListener("submit", (event) => {
      event.preventDefault();
      const state = store.getState();
      if (!state.selectedGroupId) {
        return;
      }
      const title = addTaskTitleEl.value.trim();
      if (!title) {
        return;
      }
      const due = addTaskDueEl.value || null;
      addTaskTitleEl.value = "";
      addTaskDueEl.value = "";

      void runSafe(() => store.addTask(state.selectedGroupId, { title, due }));
    });
  }

  if (editClearDueBtn && editDueEl) {
    editClearDueBtn.addEventListener("click", () => {
      editDueEl.value = "";
    });
  }

  if (editCancelBtn && editDialogEl) {
    editCancelBtn.addEventListener("click", () => editDialogEl.close());
  }

  if (editFormEl && editDialogEl && editTitleEl && editDueEl) {
    editFormEl.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!editTarget) {
        return;
      }
      const title = editTitleEl.value.trim();
      if (!title) {
        return;
      }
      const due = editDueEl.value || null;
      const target = editTarget;
      editDialogEl.close();

      void runSafe(() =>
        store.updateTask(target.groupId, target.sectionIndex, target.taskIndex, { title, due }),
      );
    });
  }

  if (moveCancelBtn && moveDialogEl) {
    moveCancelBtn.addEventListener("click", () => moveDialogEl.close());
  }

  if (moveFormEl && moveDialogEl && moveTargetSelectEl) {
    moveFormEl.addEventListener("submit", (event) => {
      event.preventDefault();
      if (!moveTarget) {
        return;
      }
      const toGroupId = moveTargetSelectEl.value;
      const target = moveTarget;
      moveDialogEl.close();
      if (!toGroupId || toGroupId === target.groupId) {
        return;
      }

      void runSafe(() =>
        store.moveTaskToGroup(target.groupId, target.sectionIndex, target.taskIndex, toGroupId),
      );
    });
  }

  /**
   * Render Markdown parse warnings in the top banner region.
   * @param {Array<{ line: number, kind: string, text: string }>} warnings
   */
  function renderWarningsBanner(warnings) {
    if (!alertBannerEl) {
      return;
    }
    if (!warnings || warnings.length === 0) {
      alertBannerEl.hidden = true;
      alertBannerEl.replaceChildren();
      return;
    }

    const lineSummary = warnings
      .slice(0, 5)
      .map((w) => `L${w.line}`)
      .join(", ");
    const suffix = warnings.length > 5 ? " ほか" : "";

    const msgEl = doc.createElement("span");
    msgEl.textContent = `⚠️ Markdown に書式外の記述が ${warnings.length} 件あります（${lineSummary}${suffix}）。このグループを編集・保存すると認識外の行は除外されます。`;

    alertBannerEl.replaceChildren(msgEl);
    alertBannerEl.hidden = false;
  }

  /**
   * Open the task edit modal populated with the selected task.
   */
  function openEditDialog(groupId, sectionIndex, taskIndex, task) {
    if (!editDialogEl || !editTitleEl || !editDueEl) {
      return;
    }
    editTarget = { groupId, sectionIndex, taskIndex };
    editTitleEl.value = task.title;
    editDueEl.value = task.due ?? "";
    editDialogEl.showModal();
    editTitleEl.focus();
    editTitleEl.select();
  }

  /**
   * Open the move-to-group modal populated with all other groups.
   */
  function openMoveDialog(groupId, sectionIndex, taskIndex, task, allGroups) {
    if (!moveDialogEl || !moveTargetSelectEl || !moveTaskLabelEl) {
      return;
    }
    const candidates = allGroups.filter((group) => group.id !== groupId);
    if (candidates.length === 0) {
      return;
    }

    moveTarget = { groupId, sectionIndex, taskIndex };
    moveTaskLabelEl.textContent = `移動するタスク: ${task.title}`;

    const optionsFragment = doc.createDocumentFragment();
    for (const group of candidates) {
      const optionEl = doc.createElement("option");
      optionEl.value = group.id;
      optionEl.textContent = `${group.name} (${group.id})`;
      optionsFragment.appendChild(optionEl);
    }
    moveTargetSelectEl.replaceChildren(optionsFragment);
    moveDialogEl.showModal();
    moveTargetSelectEl.focus();
  }

  /**
   * Build the subtask list and inline subtask-add row for a task card.
   */
  function buildSubtaskArea(groupId, sectionIndex, taskIndex, task) {
    const taskKey = `${groupId}:${sectionIndex}:${taskIndex}`;
    const containerEl = doc.createElement("div");
    containerEl.className = "subtask-area";

    const subtaskDragCtx = {
      getDrag: () => activeDrag,
      setDrag: (v) => {
        activeDrag = v;
      },
      onReorder: (from, to) => {
        void runSafe(() => store.reorderSubtask(groupId, sectionIndex, taskIndex, from, to));
      },
    };

    if (task.subtasks.length > 0) {
      const listEl = doc.createElement("ul");
      listEl.className = "subtask-list";

      task.subtasks.forEach((subtask, subtaskIndex) => {
        const itemEl = doc.createElement("li");
        itemEl.className = "subtask-item";
        if (subtask.completed) {
          itemEl.classList.add("is-completed");
        }

        const handleEl = doc.createElement("span");
        handleEl.className = "drag-handle drag-handle-sm";
        handleEl.textContent = "≡";
        handleEl.title = "ドラッグして並び替え";
        handleEl.setAttribute("aria-hidden", "true");
        attachScopedHandleDrag(itemEl, handleEl, `sub:${taskKey}`, subtaskIndex, subtaskDragCtx);

        const checkboxEl = doc.createElement("input");
        checkboxEl.type = "checkbox";
        checkboxEl.className = "task-checkbox";
        checkboxEl.checked = subtask.completed;
        checkboxEl.setAttribute("aria-label", `サブタスク「${subtask.title}」を完了切替`);
        checkboxEl.addEventListener("change", () => {
          void runSafe(() => store.toggleSubtask(groupId, sectionIndex, taskIndex, subtaskIndex));
        });

        const titleSpan = doc.createElement("span");
        titleSpan.className = "subtask-title";
        titleSpan.textContent = subtask.title;

        const actionsEl = doc.createElement("div");
        actionsEl.className = "item-actions";

        const upBtn = doc.createElement("button");
        upBtn.type = "button";
        upBtn.className = "mini-btn";
        upBtn.textContent = "↑";
        upBtn.title = "上へ移動";
        upBtn.disabled = subtaskIndex === 0;
        upBtn.addEventListener("click", () => {
          void runSafe(() =>
            store.reorderSubtask(groupId, sectionIndex, taskIndex, subtaskIndex, subtaskIndex - 1),
          );
        });

        const downBtn = doc.createElement("button");
        downBtn.type = "button";
        downBtn.className = "mini-btn";
        downBtn.textContent = "↓";
        downBtn.title = "下へ移動";
        downBtn.disabled = subtaskIndex === task.subtasks.length - 1;
        downBtn.addEventListener("click", () => {
          void runSafe(() =>
            store.reorderSubtask(groupId, sectionIndex, taskIndex, subtaskIndex, subtaskIndex + 1),
          );
        });

        const editBtn = doc.createElement("button");
        editBtn.type = "button";
        editBtn.className = "mini-btn";
        editBtn.textContent = "✎";
        editBtn.title = "サブタスクを編集";
        editBtn.addEventListener("click", () => {
          if (typeof window === "undefined") {
            return;
          }
          const updated = window.prompt("サブタスクを編集", subtask.title);
          if (updated === null || updated.trim() === "" || updated.trim() === subtask.title) {
            return;
          }
          void runSafe(() =>
            store.updateSubtask(groupId, sectionIndex, taskIndex, subtaskIndex, updated),
          );
        });

        const delBtn = doc.createElement("button");
        delBtn.type = "button";
        delBtn.className = "mini-btn danger";
        delBtn.textContent = "×";
        delBtn.title = "サブタスクを削除";
        delBtn.addEventListener("click", () => {
          void runSafe(() => store.deleteSubtask(groupId, sectionIndex, taskIndex, subtaskIndex));
        });

        actionsEl.append(upBtn, downBtn, editBtn, delBtn);
        itemEl.append(handleEl, checkboxEl, titleSpan, actionsEl);
        listEl.appendChild(itemEl);
      });

      containerEl.appendChild(listEl);
    }

    if (openSubtaskForms.has(taskKey)) {
      const formEl = doc.createElement("form");
      formEl.className = "subtask-add-form";

      const inputEl = doc.createElement("input");
      inputEl.type = "text";
      inputEl.className = "text-input subtask-input";
      inputEl.placeholder = "サブタスクを入力...";
      inputEl.required = true;

      const submitBtn = doc.createElement("button");
      submitBtn.type = "submit";
      submitBtn.className = "text-btn primary-btn";
      submitBtn.textContent = "追加";

      const closeBtn = doc.createElement("button");
      closeBtn.type = "button";
      closeBtn.className = "text-btn";
      closeBtn.textContent = "閉じる";
      closeBtn.addEventListener("click", () => {
        openSubtaskForms.delete(taskKey);
        render(store.getState());
      });

      formEl.addEventListener("submit", (event) => {
        event.preventDefault();
        const title = inputEl.value.trim();
        if (!title) {
          return;
        }
        inputEl.value = "";
        void runSafe(() => store.addSubtask(groupId, sectionIndex, taskIndex, title));
      });

      formEl.append(inputEl, submitBtn, closeBtn);
      containerEl.appendChild(formEl);
      queueMicrotask(() => inputEl.focus());
    }

    return containerEl;
  }

  /**
   * Render all task sections for the currently selected group.
   * @param {ReturnType<typeof store.getState>} state
   */
  function render(state) {
    const selectedGroup = state.selectedGroup;
    const documentModel = state.selectedDocument;

    if (!selectedGroup || !documentModel) {
      renderWarningsBanner([]);
      const hintEl = doc.createElement("p");
      hintEl.className = "empty-hint";
      hintEl.textContent = "グループを選択してください。";
      taskListRegionEl.replaceChildren(hintEl);
      return;
    }

    renderWarningsBanner(documentModel.warnings);

    const today = getLocalTodayDateString();
    const fragment = doc.createDocumentFragment();
    let totalRenderedTasks = 0;
    const canMoveToOtherGroup = state.groups.length > 1;

    documentModel.sections.forEach((section, sectionIndex) => {
      if (section.type === "conflict") {
        const conflictHeaderEl = doc.createElement("div");
        conflictHeaderEl.className = "conflict-section-header";
        conflictHeaderEl.textContent = section.heading ?? "⚠️ 競合した変更";
        fragment.appendChild(conflictHeaderEl);
      }

      const sectionListEl = doc.createElement("div");
      sectionListEl.className =
        section.type === "conflict" ? "task-section task-section-conflict" : "task-section";

      const taskDragCtx = {
        getDrag: () => activeDrag,
        setDrag: (v) => {
          activeDrag = v;
        },
        onReorder: (from, to) => {
          void runSafe(() => store.reorderTask(selectedGroup.id, sectionIndex, from, to));
        },
      };

      section.tasks.forEach((task, taskIndex) => {
        totalRenderedTasks += 1;
        const taskKey = `${selectedGroup.id}:${sectionIndex}:${taskIndex}`;

        const cardEl = doc.createElement("article");
        cardEl.className = "task-card";
        if (task.completed) {
          cardEl.classList.add("is-completed");
        }
        const overdue = isOverdueTask(task, today);
        if (overdue) {
          cardEl.classList.add("is-overdue");
        }

        const mainRowEl = doc.createElement("div");
        mainRowEl.className = "task-main-row";

        const handleEl = doc.createElement("span");
        handleEl.className = "drag-handle";
        handleEl.textContent = "≡";
        handleEl.title = "ドラッグして並び替え";
        handleEl.setAttribute("aria-hidden", "true");
        attachScopedHandleDrag(
          cardEl,
          handleEl,
          `task:${selectedGroup.id}:${sectionIndex}`,
          taskIndex,
          taskDragCtx,
        );

        const checkboxEl = doc.createElement("input");
        checkboxEl.type = "checkbox";
        checkboxEl.className = "task-checkbox";
        checkboxEl.checked = task.completed;
        checkboxEl.setAttribute("aria-label", `タスク「${task.title}」を完了切替`);
        checkboxEl.addEventListener("change", () => {
          void runSafe(() => store.toggleTask(selectedGroup.id, sectionIndex, taskIndex));
        });

        const bodyEl = doc.createElement("div");
        bodyEl.className = "task-body";

        const titleEl = doc.createElement("span");
        titleEl.className = "task-title";
        titleEl.textContent = task.title;
        bodyEl.appendChild(titleEl);

        if (task.due || task.repeat || task.images.length > 0) {
          const metaRowEl = doc.createElement("div");
          metaRowEl.className = "task-meta-row";

          if (task.due) {
            const dueBadge = doc.createElement("span");
            dueBadge.className = overdue ? "meta-badge meta-due is-overdue" : "meta-badge meta-due";
            dueBadge.textContent = overdue ? `期限切れ: ${task.due}` : `期限: ${task.due}`;
            metaRowEl.appendChild(dueBadge);
          }

          if (task.repeat) {
            const repeatBadge = doc.createElement("span");
            repeatBadge.className = "meta-badge meta-repeat";
            repeatBadge.textContent = `🔁 ${task.repeat}`;
            metaRowEl.appendChild(repeatBadge);
          }

          if (task.images.length > 0) {
            const imgBadge = doc.createElement("span");
            imgBadge.className = "meta-badge";
            imgBadge.textContent = `🖼 ${task.images.length}`;
            metaRowEl.appendChild(imgBadge);
          }

          bodyEl.appendChild(metaRowEl);
        }

        const actionsEl = doc.createElement("div");
        actionsEl.className = "item-actions";

        const upBtn = doc.createElement("button");
        upBtn.type = "button";
        upBtn.className = "mini-btn";
        upBtn.textContent = "↑";
        upBtn.title = "上へ移動";
        upBtn.disabled = taskIndex === 0;
        upBtn.addEventListener("click", () => {
          void runSafe(() =>
            store.reorderTask(selectedGroup.id, sectionIndex, taskIndex, taskIndex - 1),
          );
        });

        const downBtn = doc.createElement("button");
        downBtn.type = "button";
        downBtn.className = "mini-btn";
        downBtn.textContent = "↓";
        downBtn.title = "下へ移動";
        downBtn.disabled = taskIndex === section.tasks.length - 1;
        downBtn.addEventListener("click", () => {
          void runSafe(() =>
            store.reorderTask(selectedGroup.id, sectionIndex, taskIndex, taskIndex + 1),
          );
        });

        const addSubBtn = doc.createElement("button");
        addSubBtn.type = "button";
        addSubBtn.className = "mini-btn";
        addSubBtn.textContent = "+子";
        addSubBtn.title = "サブタスクを追加";
        addSubBtn.addEventListener("click", () => {
          if (openSubtaskForms.has(taskKey)) {
            openSubtaskForms.delete(taskKey);
          } else {
            openSubtaskForms.add(taskKey);
          }
          render(store.getState());
        });

        const editBtn = doc.createElement("button");
        editBtn.type = "button";
        editBtn.className = "mini-btn";
        editBtn.textContent = "✎";
        editBtn.title = "タスクを編集";
        editBtn.addEventListener("click", () => {
          openEditDialog(selectedGroup.id, sectionIndex, taskIndex, task);
        });

        const moveBtn = doc.createElement("button");
        moveBtn.type = "button";
        moveBtn.className = "mini-btn";
        moveBtn.textContent = "⇄";
        moveBtn.title = "別グループへ移動";
        moveBtn.disabled = !canMoveToOtherGroup;
        moveBtn.addEventListener("click", () => {
          openMoveDialog(selectedGroup.id, sectionIndex, taskIndex, task, state.groups);
        });

        const deleteBtn = doc.createElement("button");
        deleteBtn.type = "button";
        deleteBtn.className = "mini-btn danger";
        deleteBtn.textContent = "×";
        deleteBtn.title = "タスクを削除";
        deleteBtn.addEventListener("click", () => {
          void runSafe(() => store.deleteTask(selectedGroup.id, sectionIndex, taskIndex));
        });

        actionsEl.append(upBtn, downBtn, addSubBtn, editBtn, moveBtn, deleteBtn);
        mainRowEl.append(handleEl, checkboxEl, bodyEl, actionsEl);
        cardEl.appendChild(mainRowEl);

        if (task.subtasks.length > 0 || openSubtaskForms.has(taskKey)) {
          cardEl.appendChild(buildSubtaskArea(selectedGroup.id, sectionIndex, taskIndex, task));
        }

        sectionListEl.appendChild(cardEl);
      });

      if (section.tasks.length > 0 || section.type === "conflict") {
        fragment.appendChild(sectionListEl);
      }
    });

    if (totalRenderedTasks === 0) {
      const emptyEl = doc.createElement("p");
      emptyEl.className = "empty-hint";
      emptyEl.textContent = "タスクはまだありません。上の入力欄から追加してください。";
      fragment.appendChild(emptyEl);
    }

    taskListRegionEl.replaceChildren(fragment);
  }

  return { render };
}

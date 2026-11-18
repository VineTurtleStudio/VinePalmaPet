import { confirm } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { isTauri } from "../platform/desktop";

interface Task {
  id: string;
  text: string;
  remindAt: number | null;
  createdAt: number;
  done: boolean;
  doneAt: number | null;
  notified: boolean;
}

type ConnectionState = "connecting" | "ready" | "unavailable";
type Filter = "all" | "open" | "done";

const PLUGIN_ID = "task";

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function pad(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

/** Formats a reminder timestamp as a compact badge, e.g. `今天 14:30`. */
function formatDue(ts: number): string {
  const date = new Date(ts);
  const now = new Date();
  const hhmm = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  if (date.toDateString() === now.toDateString()) return `今天 ${hhmm}`;
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  if (
    date.getFullYear() === tomorrow.getFullYear() &&
    date.getMonth() === tomorrow.getMonth() &&
    date.getDate() === tomorrow.getDate()
  ) {
    return `明天 ${hhmm}`;
  }
  return `${date.getMonth() + 1}月${date.getDate()}日 ${hhmm}`;
}

/** Timestamp → value for `<input type="datetime-local">` (local time). */
function toLocalInput(ts: number): string {
  const date = new Date(ts);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(
    date.getMinutes(),
  )}`;
}

/** `<input type="datetime-local">` value → timestamp; empty/invalid → null. */
function fromLocalInput(value: string): number | null {
  if (!value) return null;
  const ts = new Date(value).getTime();
  return Number.isFinite(ts) ? ts : null;
}

function parseTasks(payload: unknown): Task[] {
  if (!isRecord(payload) || !Array.isArray(payload.tasks)) return [];
  const list: Task[] = [];
  for (const item of payload.tasks) {
    if (!isRecord(item)) continue;
    if (typeof item.id !== "string" || typeof item.text !== "string" || item.text.length === 0) continue;
    list.push({
      id: item.id,
      text: item.text,
      remindAt: typeof item.remindAt === "number" ? item.remindAt : null,
      createdAt: typeof item.createdAt === "number" ? item.createdAt : 0,
      done: item.done === true,
      doneAt: typeof item.doneAt === "number" ? item.doneAt : null,
      notified: item.notified === true,
    });
  }
  return list;
}

/**
 * The task list window is only a surface: tasks live inside the `task` plugin
 * (pet window iframe). Requests are relayed via `pet://plugin-event`, the full
 * list comes back as `plugin://task/task:sync` broadcasts.
 */
export function Tasks() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [connection, setConnection] = useState<ConnectionState>("connecting");
  const [error, setError] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [dueInput, setDueInput] = useState("");
  const [editing, setEditing] = useState<{ id: string; text: string; due: string } | null>(null);
  const [filter, setFilter] = useState<Filter>("all");

  const inputRef = useRef<HTMLInputElement | null>(null);
  const pending = tasks.filter((task) => !task.done);
  const doneCount = tasks.length - pending.length;

  const sendUiReady = useCallback(() => {
    if (!isTauri()) return;
    void emitTo("pet", "pet://plugin-event", {
      id: PLUGIN_ID,
      event: "task:ui-ready",
      payload: {},
    }).catch(() => undefined);
  }, []);

  // Subscribe to the plugin's events and re-handshake when we are focused,
  // because the plugin may have been (re)loaded while the window was closed.
  useEffect(() => {
    if (!isTauri()) {
      setConnection("unavailable");
      return;
    }
    let cancelled = false;
    const unlisteners: Array<() => void> = [];

    const on = (event: string, handler: (payload: unknown) => void) => {
      void listen<unknown>(event, ({ payload }) => handler(payload)).then((fn) => {
        if (cancelled) fn();
        else unlisteners.push(fn);
      });
    };

    on(`plugin://${PLUGIN_ID}/task:sync`, (payload) => {
      setConnection("ready");
      setTasks(parseTasks(payload));
    });

    on(`plugin://${PLUGIN_ID}/task:error`, (payload) => {
      const message =
        isRecord(payload) && typeof payload.message === "string" && payload.message
          ? payload.message
          : "任务助手出现错误";
      setError(message);
    });

    on(`plugin://${PLUGIN_ID}/plugin:unavailable`, (payload) => {
      const reason =
        isRecord(payload) && typeof payload.reason === "string" && payload.reason
          ? payload.reason
          : "任务助手插件未启用";
      setConnection("unavailable");
      setError(reason);
    });

    sendUiReady();

    void getCurrentWindow()
      .onFocusChanged(({ payload: focused }) => {
        if (focused) {
          sendUiReady();
          inputRef.current?.focus();
        }
      })
      .then((fn) => {
        if (cancelled) fn();
        else unlisteners.push(fn);
      });

    const timer = window.setTimeout(() => {
      setConnection((state) => (state === "connecting" ? "unavailable" : state));
    }, 2500);

    return () => {
      cancelled = true;
      unlisteners.forEach((fn) => fn());
      window.clearTimeout(timer);
    };
  }, [sendUiReady]);

  /** Sends one request into the plugin iframe via the pet window relay. */
  const relay = useCallback((event: string, payload: Record<string, unknown>) => {
    if (!isTauri()) return;
    setError(null);
    void emitTo("pet", "pet://plugin-event", { id: PLUGIN_ID, event, payload }).catch((err: unknown) =>
      setError(errorText(err)),
    );
  }, []);

  const handleAdd = useCallback(() => {
    const text = input.trim();
    if (!text || connection !== "ready") return;
    setInput("");
    setDueInput("");
    relay("task:add", { text, remindAt: fromLocalInput(dueInput) });
    inputRef.current?.focus();
  }, [connection, dueInput, input, relay]);

  const handleToggle = useCallback(
    (task: Task) => {
      relay("task:complete", { id: task.id, done: !task.done });
    },
    [relay],
  );

  const handleDelete = useCallback(
    (id: string) => {
      if (editing?.id === id) setEditing(null);
      relay("task:delete", { id });
    },
    [editing?.id, relay],
  );

  const startEdit = useCallback((task: Task) => {
    setEditing({
      id: task.id,
      text: task.text,
      due: task.remindAt !== null ? toLocalInput(task.remindAt) : "",
    });
  }, []);

  const saveEdit = useCallback(() => {
    if (!editing) return;
    const text = editing.text.trim();
    if (!text || connection !== "ready") return;
    relay("task:update", { id: editing.id, text, remindAt: fromLocalInput(editing.due) });
    setEditing(null);
  }, [connection, editing, relay]);

  const handleClearDone = useCallback(async () => {
    if (!isTauri() || doneCount === 0) return;
    const ok = await confirm(`确定清除 ${doneCount} 条已完成的任务吗？`, {
      title: "清除已完成",
      kind: "warning",
      okLabel: "清除",
      cancelLabel: "取消",
    });
    if (!ok) return;
    relay("task:clear-done", {});
  }, [doneCount, relay]);

  const openSettings = useCallback(() => {
    if (isTauri()) void invoke("open_settings").catch(() => undefined);
  }, []);

  const visible = useMemo(() => {
    const filtered = tasks.filter((task) =>
      filter === "all" ? true : filter === "open" ? !task.done : task.done,
    );
    // 未完成在前：有提醒时间的按时间升序，无时间的垫底；已完成的按完成时间倒序。
    const open = filtered
      .filter((task) => !task.done)
      .sort((a, b) => {
        const left = a.remindAt ?? Number.MAX_SAFE_INTEGER;
        const right = b.remindAt ?? Number.MAX_SAFE_INTEGER;
        if (left !== right) return left - right;
        return b.createdAt - a.createdAt;
      });
    const done = filtered
      .filter((task) => task.done)
      .sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0));
    return [...open, ...done];
  }, [filter, tasks]);

  if (!isTauri()) {
    return (
      <main className="tasks">
        <div className="tasks__empty tasks__empty--page">请在 VinePalmaPet 桌面应用中使用任务清单。</div>
      </main>
    );
  }

  const now = Date.now();

  return (
    <main className="tasks">
      <header className="tasks__head">
        <div className="tasks__title">
          <span aria-hidden="true">🌱</span>
          <span>任务清单</span>
          {tasks.length > 0 && <em className="tasks__count">{pending.length} 项待办</em>}
        </div>
        <div className="tasks__actions">
          <button className="button" type="button" onClick={() => void handleClearDone()} disabled={doneCount === 0}>
            清除已完成
          </button>
        </div>
      </header>

      {connection === "connecting" && <div className="tasks__banner">正在连接任务助手插件…</div>}
      {connection === "unavailable" && (
        <div className="tasks__banner tasks__banner--warn">
          <span>任务助手插件未启用或未就绪，请先到「设置 → 插件」启用「任务助手」。</span>
          <button className="button" type="button" onClick={openSettings}>
            打开设置
          </button>
        </div>
      )}
      {error && <div className="tasks__banner tasks__banner--error">{error}</div>}

      {connection === "ready" && (
        <>
          <form
            className="tasks__form"
            onSubmit={(event) => {
              event.preventDefault();
              handleAdd();
            }}
          >
            <input
              ref={inputRef}
              className="tasks__input"
              value={input}
              placeholder="要做什么？Enter 直接添加"
              maxLength={200}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                // Enter adds; the IME's Enter is ignored.
                if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  handleAdd();
                }
              }}
            />
            <div className="tasks__when">
              <input
                type="datetime-local"
                aria-label="提醒时间（可选）"
                value={dueInput}
                onChange={(event) => setDueInput(event.target.value)}
              />
              {dueInput && (
                <button
                  className="tasks__when-clear"
                  type="button"
                  title="清除提醒时间"
                  onClick={() => setDueInput("")}
                >
                  ×
                </button>
              )}
            </div>
            <button className="button button--primary" type="submit" disabled={!input.trim()}>
              添加
            </button>
          </form>

          <div className="tasks__filters">
            {(
              [
                ["all", `全部 ${tasks.length}`],
                ["open", `进行中 ${pending.length}`],
                ["done", `已完成 ${doneCount}`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                className={filter === key ? "tasks__chip tasks__chip--on" : "tasks__chip"}
                onClick={() => setFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>
        </>
      )}

      <div className="tasks__list">
        {connection === "ready" && visible.length === 0 && (
          <div className="tasks__empty">
            {tasks.length === 0 ? "还没有任务，加一个吧 🌱" : "没有符合条件的任务"}
          </div>
        )}
        {visible.map((task) => {
          const overdue = task.remindAt !== null && task.remindAt <= now && !task.done;
          const editingThis = editing?.id === task.id;
          return (
            <div key={task.id} className={`taskrow${task.done ? " taskrow--done" : ""}`}>
              <button
                className="taskrow__check"
                type="button"
                title={task.done ? "取消完成" : "完成"}
                aria-label={task.done ? "取消完成" : "完成"}
                onClick={() => handleToggle(task)}
              >
                {task.done ? "✓" : ""}
              </button>

              {editingThis ? (
                <div className="taskrow__edit">
                  <input
                    className="taskrow__edit-text"
                    value={editing.text}
                    maxLength={200}
                    autoFocus
                    onChange={(event) => setEditing({ ...editing, text: event.target.value })}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                        event.preventDefault();
                        saveEdit();
                      }
                      if (event.key === "Escape") setEditing(null);
                    }}
                  />
                  <div className="taskrow__edit-row">
                    <input
                      type="datetime-local"
                      aria-label="提醒时间（可选）"
                      value={editing.due}
                      onChange={(event) => setEditing({ ...editing, due: event.target.value })}
                    />
                    <button className="button" type="button" onClick={() => setEditing({ ...editing, due: "" })}>
                      清时间
                    </button>
                    <button className="button button--primary" type="button" onClick={saveEdit}>
                      保存
                    </button>
                    <button className="button" type="button" onClick={() => setEditing(null)}>
                      取消
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <div className="taskrow__body">
                    <span className="taskrow__text">{task.text}</span>
                    <span className="taskrow__meta">
                      {task.remindAt !== null && (
                        <span className={overdue ? "taskrow__due taskrow__due--overdue" : "taskrow__due"}>
                          {overdue ? "已过期 " : "提醒 "}
                          {formatDue(task.remindAt)}
                        </span>
                      )}
                      {task.notified && !task.done && <span className="taskrow__flag">已提醒</span>}
                    </span>
                  </div>
                  <div className="taskrow__actions">
                    <button className="taskrow__btn" type="button" onClick={() => startEdit(task)}>
                      改
                    </button>
                    <button className="taskrow__btn" type="button" onClick={() => handleDelete(task.id)}>
                      删
                    </button>
                  </div>
                </>
              )}
            </div>
          );
        })}
      </div>
    </main>
  );
}

import { confirm } from "@tauri-apps/plugin-dialog";
import { invoke } from "@tauri-apps/api/core";
import { emitTo, listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useCallback, useEffect, useRef, useState } from "react";

import { isTauri } from "../platform/desktop";

interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
}

interface ChatStatus {
  configured: boolean;
  model: string;
  endpoint: string;
}

type ConnectionState = "connecting" | "ready" | "unavailable";

const PLUGIN_ID = "chat";

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The chat window is only a surface: the conversation lives inside the `chat`
 * plugin (pet window iframe). Requests are relayed via `pet://plugin-event`,
 * replies arrive as `plugin://chat/...` broadcast events.
 */
export function Chat() {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [status, setStatus] = useState<ChatStatus | null>(null);
  const [connection, setConnection] = useState<ConnectionState>("connecting");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [input, setInput] = useState("");

  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const logRef = useRef<HTMLDivElement | null>(null);
  const nextId = useRef(0);

  const sendUiReady = useCallback(() => {
    if (!isTauri()) return;
    void emitTo("pet", "pet://plugin-event", {
      id: PLUGIN_ID,
      event: "chat:ui-ready",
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

    on(`plugin://${PLUGIN_ID}/chat:status`, (payload) => {
      if (!isRecord(payload)) return;
      setConnection("ready");
      // 注意：这里不清 error——错误横幅紧跟着的 status 事件会把它抹掉。
      setStatus({
        configured: payload.configured === true,
        model: typeof payload.model === "string" ? payload.model : "",
        endpoint: typeof payload.endpoint === "string" ? payload.endpoint : "",
      });
    });

    on(`plugin://${PLUGIN_ID}/chat:history`, (payload) => {
      if (!isRecord(payload) || !Array.isArray(payload.messages)) return;
      const list: ChatMessage[] = [];
      for (const item of payload.messages) {
        if (!isRecord(item)) continue;
        const role = item.role === "user" ? "user" : item.role === "assistant" ? "assistant" : null;
        if (!role || typeof item.content !== "string" || item.content.length === 0) continue;
        list.push({ id: `h${nextId.current++}`, role, content: item.content });
      }
      setMessages(list);
    });

    on(`plugin://${PLUGIN_ID}/chat:message`, (payload) => {
      if (!isRecord(payload)) return;
      const content = typeof payload.content === "string" ? payload.content : "";
      if (!content) return;
      const role = payload.role === "user" ? "user" : "assistant";
      setMessages((previous) => [...previous, { id: `m${nextId.current++}`, role, content }]);
      setBusy(false);
      setError(null);
    });

    on(`plugin://${PLUGIN_ID}/chat:error`, (payload) => {
      const message =
        isRecord(payload) && typeof payload.message === "string" && payload.message
          ? payload.message
          : "聊天插件出现错误";
      setBusy(false);
      setError(message);
    });

    on(`plugin://${PLUGIN_ID}/plugin:unavailable`, (payload) => {
      const reason =
        isRecord(payload) && typeof payload.reason === "string" && payload.reason
          ? payload.reason
          : "聊天插件未启用";
      setBusy(false);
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

  // Keep the log pinned to the newest message.
  useEffect(() => {
    const log = logRef.current;
    if (log) log.scrollTop = log.scrollHeight;
  }, [messages, busy]);

  const send = useCallback(() => {
    const text = input.trim();
    if (!text || busy || connection !== "ready") return;
    setInput("");
    setError(null);
    setBusy(true);
    setMessages((previous) => [
      ...previous,
      { id: `u${nextId.current++}`, role: "user", content: text },
    ]);
    void emitTo("pet", "pet://plugin-event", {
      id: PLUGIN_ID,
      event: "chat:send",
      payload: { text },
    }).catch((err: unknown) => {
      setBusy(false);
      setError(errorText(err));
    });
  }, [busy, connection, input]);

  const handleClear = useCallback(async () => {
    if (!isTauri() || messages.length === 0) return;
    const ok = await confirm("确定清空和 Vine 的聊天记录吗？此操作无法撤销。", {
      title: "清空聊天记录",
      kind: "warning",
      okLabel: "清空",
      cancelLabel: "取消",
    });
    if (!ok) return;
    void emitTo("pet", "pet://plugin-event", {
      id: PLUGIN_ID,
      event: "chat:clear",
      payload: {},
    }).catch((err: unknown) => setError(errorText(err)));
  }, [messages.length]);

  const openSettings = useCallback(() => {
    if (isTauri()) void invoke("open_settings").catch(() => undefined);
  }, []);

  if (!isTauri()) {
    return (
      <main className="chat">
        <div className="chat__empty chat__empty--page">请在 VinePalmaPet 桌面应用中使用聊天窗口。</div>
      </main>
    );
  }

  const canSend = Boolean(input.trim()) && !busy && connection === "ready";

  return (
    <main className="chat">
      <header className="chat__head">
        <div className="chat__title">
          <span aria-hidden="true">🌱</span>
          <span>和 Vine 聊天</span>
          {status?.configured && status.model && <em className="chat__model">{status.model}</em>}
        </div>
        <div className="chat__actions">
          <button className="button" type="button" onClick={() => void handleClear()} disabled={messages.length === 0}>
            清空
          </button>
          <button className="button" type="button" onClick={openSettings}>
            设置
          </button>
        </div>
      </header>

      {connection === "connecting" && <div className="chat__banner">正在连接聊天插件…</div>}
      {connection === "unavailable" && (
        <div className="chat__banner chat__banner--warn">
          <span>聊天插件未启用或未就绪，请先到「设置 → 插件」启用「AI 聊天」。</span>
          <button className="button" type="button" onClick={openSettings}>
            打开设置
          </button>
        </div>
      )}
      {connection === "ready" && status && !status.configured && (
        <div className="chat__banner chat__banner--warn">
          <span>还没有配置接口地址或 API Key，先到设置里填好就能开聊。</span>
          <button className="button" type="button" onClick={openSettings}>
            打开设置
          </button>
        </div>
      )}
      {error && <div className="chat__banner chat__banner--error">{error}</div>}

      <div className="chat__log" ref={logRef}>
        {messages.length === 0 && connection === "ready" && status?.configured && !busy && (
          <div className="chat__empty">跟 Vine 说点什么吧 🌱</div>
        )}
        {messages.map((message) => (
          <div key={message.id} className={`msg msg--${message.role}`}>
            {message.content}
          </div>
        ))}
        {busy && <div className="chat__typing">Vine 正在思考…</div>}
      </div>

      <form
        className="chat__input"
        onSubmit={(event) => {
          event.preventDefault();
          send();
        }}
      >
        <textarea
          ref={inputRef}
          value={input}
          placeholder={connection === "ready" ? "输入消息，Enter 发送，Shift+Enter 换行" : "聊天插件未就绪"}
          rows={2}
          onChange={(event) => setInput(event.target.value)}
          onKeyDown={(event) => {
            // Enter sends; Shift+Enter inserts a newline; the IME's Enter is ignored.
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              send();
            }
          }}
        />
        <button className="button button--primary" type="submit" disabled={!canSend}>
          发送
        </button>
      </form>
    </main>
  );
}

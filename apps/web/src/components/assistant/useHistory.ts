import { useCallback, useEffect, useRef, useState } from "react";
import {
  ASSISTANT_HISTORY_LIMIT,
  type AssistantHistoryResponse,
  type AssistantRemoteThread,
} from "../../../../api/src/contracts/assistantHistory";
import {
  assistantPath,
  isAssistantRevoked,
  mergeRemoteThreads,
  storeConversation,
  type AssistantRequest,
  type WebAssistantThread,
} from "../../lib/assistant";

export function useHistory(
  request: AssistantRequest,
  enabled: boolean,
  open: boolean,
  revoke: () => void,
  onFork: (oldId: string, newId: string) => void,
) {
  const [threads, setThreads] = useState<WebAssistantThread[]>([]);
  const [notice, setNotice] = useState("");
  const current = useRef<WebAssistantThread[]>([]);
  const forks = useRef(new Map<string, string>());
  const flight = useRef<{
    controller: AbortController;
    result: Promise<void>;
  } | null>(null);
  const publish = useCallback((next: WebAssistantThread[]) => {
    current.current = next.filter(
      (thread, index) => thread.dirty || index < ASSISTANT_HISTORY_LIMIT,
    );
    setThreads(current.current);
  }, []);
  const sync = useCallback(
    function syncHistory(pull = false): Promise<void> {
      if (!enabled) return Promise.resolve();
      const previous = flight.current;
      if (previous)
        return previous.result.then(() => {
          if (
            previous.controller.signal.aborted ||
            !current.current.some((thread) => thread.dirty)
          )
            return;
          return syncHistory(pull);
        });
      const controller = new AbortController(),
        { signal } = controller;
      const result = (async () => {
        if (pull) {
          const { data } = await request<{ threads: AssistantRemoteThread[] }>(
            assistantPath + "/history",
            { signal, timeoutMs: 15000 },
          );
          if (!signal.aborted)
            publish(mergeRemoteThreads(current.current, data.threads));
        }
        for (const thread of current.current.filter(
          (item) => item.dirty && item.turns.length,
        )) {
          const { data } = await request<AssistantHistoryResponse>(
            assistantPath + "/history",
            {
              signal,
              method: "PUT",
              timeoutMs: 15000,
              body: {
                baseRevision: thread.revision,
                conversation: storeConversation(thread),
              },
            },
          );
          if (signal.aborted) return;
          if (data.state === "conflict") {
            const latest =
              current.current.find((item) => item.id === thread.id) ?? thread;
            const branch = {
              ...latest,
              revision: 0,
              id: crypto.randomUUID(),
              changeId: crypto.randomUUID(),
              title: latest.title.slice(0, 44) + " · copia web",
            };
            publish([
              branch,
              data.thread,
              ...current.current.filter((item) => item.id !== thread.id),
            ]);
            forks.current.set(thread.id, branch.id);
            onFork(thread.id, branch.id);
            try {
              const saved = await request<AssistantHistoryResponse>(
                assistantPath + "/history",
                {
                  signal,
                  method: "PUT",
                  timeoutMs: 15000,
                  body: {
                    baseRevision: 0,
                    conversation: storeConversation(branch),
                  },
                },
              );
              if (!signal.aborted && saved.data.state === "saved") {
                publish(
                  current.current.map((item) =>
                    item.id === branch.id
                      ? {
                          ...item,
                          revision: saved.data.thread.revision,
                          dirty: item.changeId !== branch.changeId,
                        }
                      : item,
                  ),
                );
                setNotice(
                  "Este chat también cambió en otro dispositivo. Guardé una copia web para conservar tus mensajes.",
                );
              }
            } catch (error) {
              if (!signal.aborted) throw error;
            }
            return;
          }
          publish(
            current.current.map((item) =>
              item.id === thread.id
                ? {
                    ...item,
                    revision: data.thread.revision,
                    dirty: item.changeId !== thread.changeId,
                  }
                : item,
            ),
          );
        }
        if (!signal.aborted) setNotice("");
      })()
        .catch((error) => {
          if (signal.aborted) return;
          if (isAssistantRevoked(error)) revoke();
          else
            setNotice(
              "El historial no pudo sincronizarse. Puedes reintentar mientras esta sesión siga abierta.",
            );
        })
        .finally(() => {
          if (flight.current?.controller === controller) flight.current = null;
        });
      flight.current = { controller, result };
      return result;
    },
    [enabled, onFork, publish, request, revoke],
  );
  const commit = useCallback(
    (thread: WebAssistantThread) => {
      const branchId = forks.current.get(thread.id);
      if (branchId)
        thread = {
          ...thread,
          id: branchId,
          title:
            current.current.find((item) => item.id === branchId)?.title ??
            thread.title,
        };
      const previous = current.current.find((item) => item.id === thread.id);
      publish([
        { ...thread, revision: previous?.revision ?? thread.revision },
        ...current.current.filter((item) => item.id !== thread.id),
      ]);
    },
    [publish],
  );
  const select = (id: string | null) => {
    if (id) forks.current.delete(id);
  };
  useEffect(() => {
    if (!open || !enabled) return;
    const refresh = () => {
      if (!document.hidden) void sync(true);
    };
    const initial = setTimeout(refresh, 0),
      timer = setInterval(refresh, 30000);
    window.addEventListener("online", refresh);
    return () => {
      clearTimeout(initial);
      clearInterval(timer);
      window.removeEventListener("online", refresh);
    };
  }, [enabled, open, sync]);
  useEffect(
    () => () => {
      flight.current?.controller.abort();
      flight.current = null;
    },
    [],
  );
  return {
    threads,
    notice,
    sync,
    commit,
    select,
    read: (id: string) =>
      current.current.find(
        (thread) => thread.id === (forks.current.get(id) ?? id),
      ),
  };
}

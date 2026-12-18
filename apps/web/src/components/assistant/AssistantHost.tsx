import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import { useWorkspace } from "../../context/WorkspaceContext";
import { Icon } from "../Icon";
import {
  assistantPath,
  isAssistantRevoked,
  workScope,
  type AssistantCapabilities,
} from "../../lib/assistant";

const Conversation = lazy(() => import("./Conversation"));
const disabled = { enabled: false };
export type Appearance = "mascot" | "icon";

export function AssistantAvatar({ appearance }: { appearance: Appearance }) {
  return appearance === "mascot" ? (
    <img
      className="assistant-avatar"
      src="/brand/lumis-assistant.webp"
      alt=""
    />
  ) : (
    <span className="assistant-avatar assistant-symbol">
      <Icon name="chat" />
    </span>
  );
}

export function AssistantHost() {
  const { request, user } = useWorkspace();
  const [access, setAccess] = useState<AssistantCapabilities>(disabled);
  const [open, setOpen] = useState(false),
    [mounted, setMounted] = useState(false);
  const [opening, setOpening] = useState(false);
  const [accessNotice, setAccessNotice] = useState("");
  const [appearance, setAppearance] = useState<Appearance>("mascot");
  const scope = workScope + user.businessId + ":" + user.id;
  const flight = useRef<{
    controller: AbortController;
    result: Promise<boolean>;
  } | null>(null);
  const revoke = useCallback(() => {
    setAccess(disabled);
    setOpen(false);
    setMounted(false);
  }, []);
  const check = useCallback(() => {
    if (flight.current) return flight.current.result;
    const controller = new AbortController();
    const result = request<AssistantCapabilities>(
      assistantPath + "/access?capabilities=1",
      { signal: controller.signal, timeoutMs: 6500 },
    )
      .then(({ data }) => {
        if (controller.signal.aborted) return false;
        if (data?.enabled !== true) {
          revoke();
          return false;
        }
        setAccess(data);
        return true;
      })
      .catch((error) => {
        if (!controller.signal.aborted && isAssistantRevoked(error)) revoke();
        return false;
      })
      .finally(() => {
        if (flight.current?.controller === controller) flight.current = null;
      });
    flight.current = { controller, result };
    return result;
  }, [request, revoke]);
  useEffect(() => {
    const refresh = () => {
      if (!document.hidden) void check();
    };
    const initial = setTimeout(() => {
      try {
        if (localStorage.getItem(scope + ":appearance") === "icon")
          setAppearance("icon");
      } catch {}
      refresh();
    }, 0);
    const interval = setInterval(refresh, 30000);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      clearTimeout(initial);
      clearInterval(interval);
      flight.current?.controller.abort();
      flight.current = null;
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [check, scope]);
  if (!access.enabled) return null;
  return (
    <>
      <button
        type="button"
        className="assistant-launcher"
        aria-label="Abrir Asistente Lumis"
        aria-busy={opening}
        disabled={opening}
        onClick={() => {
          setOpening(true);
          setAccessNotice("");
          void check().then((allowed) => {
            if (allowed) {
              setMounted(true);
              setOpen(true);
            } else {
              setAccessNotice("La verificación del asistente no está disponible. Revisa tu conexión y vuelve a intentarlo.");
            }
          }).finally(() => setOpening(false));
        }}
      >
        <AssistantAvatar appearance={appearance} />
      </button>
      {accessNotice && <p role="status" className="assistant-access-notice">{accessNotice}</p>}
      {mounted && (
        <Suspense fallback={null}>
          <Conversation
            open={open}
            onClose={() => setOpen(false)}
            revoke={revoke}
            access={access}
            appearance={appearance}
            authorize={check}
            setAppearance={(next) => {
              setAppearance(next);
              try {
                localStorage.setItem(scope + ":appearance", next);
              } catch {}
            }}
          />
        </Suspense>
      )}
    </>
  );
}

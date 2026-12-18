import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  type ReactNode,
} from "react";
import { createPreviewStore } from "../lib/previewStore";
import { useWorkspace } from "./WorkspaceContext";
const Context = createContext<ReturnType<typeof createPreviewStore> | null>(
  null,
);
export function PreviewProvider({ children }: { children: ReactNode }) {
  const { user } = useWorkspace();
  const values = useMemo(() => {
    let storage: Storage | undefined;
    try {
      storage = window.sessionStorage;
    } catch {}
    return createPreviewStore(`${user.businessId}:${user.id}`, storage);
  }, [user.id, user.businessId]);
  useEffect(() => {
    values.persist();
    return () => values.clearStorage();
  }, [values]);
  return <Context.Provider value={values}>{children}</Context.Provider>;
}
export function usePreviewOptions() {
  const map = useContext(Context);
  if (!map) throw Error("PreviewProvider required");
  return map;
}

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { errorMessage } from "../components/Feedback";
export function useResource<T>(fetcher: (signal: AbortSignal) => Promise<T>) {
  const [data, setData] = useState<T | null>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true);
  const fetchRef = useRef(fetcher);
  useLayoutEffect(() => {
    fetchRef.current = fetcher;
  }, [fetcher]);
  const flight = useRef<AbortController | null>(null),
    alive = useRef(true);
  const load = useCallback(async () => {
    flight.current?.abort();
    const controller = new AbortController();
    flight.current = controller;
    try {
      const next = await fetchRef.current(controller.signal);
      if (alive.current && !controller.signal.aborted) {
        setData(next);
        setError("");
      }
    } catch (cause) {
      if (alive.current && !controller.signal.aborted)
        setError(errorMessage(cause));
    } finally {
      if (alive.current && !controller.signal.aborted) setLoading(false);
    }
  }, []);
  const refresh = useCallback(() => {
    setLoading(true);
    setError("");
    return load();
  }, [load]);
  useEffect(() => {
    alive.current = true;
    void load();
    const dataChanged = () => void load();
    window.addEventListener("lumis:assistant-changed", dataChanged);
    return () => {
      alive.current = false;
      window.removeEventListener("lumis:assistant-changed", dataChanged);
      flight.current?.abort();
    };
  }, [load]);
  return { data, error, loading, refresh, setData };
}

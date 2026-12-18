import { useEffect, useRef, useState } from "react";
import { useWorkspace } from "../../context/WorkspaceContext";
import { jpegUrl } from "../../lib/catalogMedia";
import { Icon } from "../Icon";

export function CatalogPhoto({
  path,
  version,
  name,
  className = "",
}: {
  path?: string;
  version?: string;
  name: string;
  className?: string;
}) {
  const { request } = useWorkspace();
  const target = useRef<HTMLDivElement>(null);
  const [photo, setPhoto] = useState<{ key: string; url: string } | null>(null);
  const key = path + ":" + version;
  useEffect(() => {
    if (!path || !version || !target.current) return;
    const controller = new AbortController();
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        void request<{ base64: string; version: string }>(path, {
          signal: controller.signal,
        })
          .then(({ data }) => {
            if (
              !controller.signal.aborted &&
              data.version === version &&
              /^\/9j\/[A-Za-z0-9+/]+=*$/.test(data.base64)
            ) {
              setPhoto({ key, url: jpegUrl(data.base64) });
            }
          })
          .catch(() => {});
      },
      { rootMargin: "120px" },
    );
    observer.observe(target.current);
    return () => {
      observer.disconnect();
      controller.abort();
    };
  }, [request, path, version, key]);
  return (
    <div ref={target} className={"catalog-photo " + className}>
      {photo?.key === key ? (
        <img src={photo.url} alt={name} />
      ) : (
        <Icon name="reception" />
      )}
    </div>
  );
}

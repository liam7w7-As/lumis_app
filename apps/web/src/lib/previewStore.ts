export type PreviewOptions = {
  showPaymentSummary?: boolean;
  deliverySignature?: { mode: "asesor" | "otro" | "sin_nombre"; name: string };
};
export function createPreviewStore(
  owner: string,
  storage?: Pick<Storage, "getItem" | "setItem" | "removeItem">,
) {
  const key = "lumis-web:preview:" + owner,
    values = new Map<string, PreviewOptions>();
  function checked(value: unknown): PreviewOptions | null {
    if (!value || typeof value !== "object") return null;
    const source = value as PreviewOptions,
      result: PreviewOptions = {};
    if (typeof source.showPaymentSummary === "boolean")
      result.showPaymentSummary = source.showPaymentSummary;
    if (
      source.deliverySignature &&
      ["asesor", "otro", "sin_nombre"].includes(
        source.deliverySignature.mode,
      ) &&
      typeof source.deliverySignature.name === "string"
    )
      result.deliverySignature = {
        mode: source.deliverySignature.mode,
        name: source.deliverySignature.name.slice(0, 150),
      };
    return result;
  }
  try {
    const entries = JSON.parse(storage?.getItem(key) || "[]");
    if (Array.isArray(entries))
      for (const entry of entries.slice(-30)) {
        if (
          !Array.isArray(entry) ||
          typeof entry[0] !== "string" ||
          !/^(quote|sale|delivery):[1-9]\d*$/.test(entry[0])
        )
          continue;
        const value = checked(entry[1]);
        if (value) values.set(entry[0], value);
      }
  } catch {
    /* A temporary preference never blocks a document. */
  }
  const persist = () => {
    try {
      storage?.setItem(key, JSON.stringify([...values]));
    } catch {
      /* The PDF still works if browser storage is unavailable. */
    }
  };
  const clearStorage = () => {
    try {
      storage?.removeItem(key);
    } catch {}
  };
  return {
    get: (id: string) => values.get(id),
    persist,
    clearStorage,
    set(id: string, input: PreviewOptions) {
      const value = checked(input);
      if (!value || !/^(quote|sale|delivery):[1-9]\d*$/.test(id)) return;
      values.delete(id);
      values.set(id, value);
      while (values.size > 30) values.delete(values.keys().next().value!);
      persist();
    },
    clear() {
      values.clear();
      clearStorage();
    },
  };
}

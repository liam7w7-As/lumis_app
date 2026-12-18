import test from "node:test";
import assert from "node:assert/strict";
import { safeReturnPath } from "../src/lib/returnPath";
import { createPreviewStore } from "../src/lib/previewStore";
import { swipeDirection } from "../src/components/SwipeButton";
test("un enlace de entrega conserva su tipo al iniciar sesión y rechaza redirecciones externas", () => {
  assert.equal(
    safeReturnPath("/pos/7/preview?type=delivery"),
    "/pos/7/preview?type=delivery",
  );
  assert.equal(safeReturnPath("/pos/7?tab=delivery"), "/pos/7?tab=delivery");
  assert.equal(safeReturnPath("/quotes/7"), "/quotes/7");
  for (const value of [
    "//otro.example",
    "https://otro.example",
    "/pos/7/preview?type=delivery&next=otro",
    "/api/platform",
  ])
    assert.equal(safeReturnPath(value), "/dashboard");
});
test("las preferencias de exportación sobreviven a recargar y se separan por usuario y empresa", () => {
  const values = new Map<string, string>();
  const storage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
  };
  const first = createPreviewStore("1:2", storage);
  first.set("delivery:7", {
    deliverySignature: { mode: "otro", name: "María" },
    showPaymentSummary: false,
  });
  assert.equal(
    createPreviewStore("1:2", storage).get("delivery:7")?.deliverySignature
      ?.name,
    "María",
  );
  assert.equal(createPreviewStore("2:2", storage).get("delivery:7"), undefined);
  assert.equal(createPreviewStore("1:3", storage).get("delivery:7"), undefined);
  first.clear();
  assert.equal(createPreviewStore("1:2", storage).get("delivery:7"), undefined);
  assert.doesNotThrow(() =>
    createPreviewStore("1:2", {
      getItem() {
        throw Error("blocked");
      },
      setItem() {
        throw Error("blocked");
      },
      removeItem() {
        throw Error("blocked");
      },
    }).set("sale:3", { showPaymentSummary: true }),
  );
});
test("los gestos verticales no se interpretan como swipe de acciones", () => {
  assert.equal(swipeDirection(-100, 10), "open");
  assert.equal(swipeDirection(100, 5), "close");
  assert.equal(swipeDirection(-30, 150), null);
  assert.equal(swipeDirection(-80, 70), null);
  assert.equal(swipeDirection(-20, 0), null);
});

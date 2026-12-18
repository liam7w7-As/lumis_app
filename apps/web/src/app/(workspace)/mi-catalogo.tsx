import { SupplierCatalogScreen } from "../../components/catalog/SupplierCatalog";
import { useLocalSearchParams } from "expo-router";
export default function Catalog() {
  const { catalog, pdf } = useLocalSearchParams<{ catalog?: string; pdf?: string }>();
  const initialCatalog = typeof catalog === "string" && /^[\da-f-]{36}$/i.test(catalog) ? catalog : "";
  return <SupplierCatalogScreen key={initialCatalog + ":" + pdf} initialCatalog={initialCatalog} exportNow={pdf === "1"} />;
}

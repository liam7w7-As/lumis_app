-- Supplier lists are company-owned and separate from received lots and sales items.
CREATE TABLE IF NOT EXISTS supplier_catalog_suppliers (
  business_id INT UNSIGNED NOT NULL,
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name VARCHAR(150) NOT NULL,
  contact VARCHAR(120) NOT NULL,
  phone VARCHAR(50) NOT NULL,
  email VARCHAR(190) NOT NULL,
  notes TEXT NOT NULL,
  version INT UNSIGNED NOT NULL DEFAULT 1,
  PRIMARY KEY (business_id, id),
  FOREIGN KEY (business_id) REFERENCES business(id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS supplier_catalogs (
  business_id INT UNSIGNED NOT NULL,
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  supplier_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name VARCHAR(150) NOT NULL,
  currency VARCHAR(10) NOT NULL,
  source ENUM('manual','csv','xlsx') NOT NULL,
  source_name VARCHAR(255) NOT NULL,
  version INT UNSIGNED NOT NULL DEFAULT 1,
  updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (business_id, id),
  FOREIGN KEY (business_id, supplier_id) REFERENCES supplier_catalog_suppliers(business_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS supplier_catalog_items (
  business_id INT UNSIGNED NOT NULL,
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  catalog_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  sku VARCHAR(80) NOT NULL,
  sku_key VARCHAR(160) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NULL,
  name VARCHAR(150) NOT NULL,
  description TEXT NOT NULL,
  unit VARCHAR(20) NOT NULL,
  brand VARCHAR(100) NOT NULL,
  origin VARCHAR(100) NOT NULL,
  supplier_price DECIMAL(12,2) NULL,
  sale_price DECIMAL(12,2) NULL,
  PRIMARY KEY (business_id, id),
  UNIQUE KEY uq_supplier_catalog_item_sku (business_id, catalog_id, sku_key),
  KEY idx_supplier_catalog_items_catalog (business_id, catalog_id, id),
  FOREIGN KEY (business_id, catalog_id) REFERENCES supplier_catalogs(business_id, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS supplier_catalog_operations (
  business_id INT UNSIGNED NOT NULL,
  user_id INT UNSIGNED NOT NULL,
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  request_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (business_id, user_id, id),
  FOREIGN KEY (user_id, business_id) REFERENCES users(id, business_id)
) ENGINE=InnoDB;

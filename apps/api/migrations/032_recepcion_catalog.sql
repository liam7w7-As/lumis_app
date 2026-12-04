CREATE TABLE IF NOT EXISTS recepcion_categories (
  business_id INT UNSIGNED NOT NULL,
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name VARCHAR(120) NOT NULL,
  PRIMARY KEY (business_id, id),
  FOREIGN KEY (business_id) REFERENCES business(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS recepcion_suppliers (
  business_id INT UNSIGNED NOT NULL,
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name VARCHAR(120) NOT NULL,
  phone VARCHAR(50) NOT NULL,
  nit VARCHAR(40) NOT NULL,
  address VARCHAR(250) NOT NULL,
  contact VARCHAR(120) NOT NULL,
  PRIMARY KEY (business_id, id),
  FOREIGN KEY (business_id) REFERENCES business(id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS recepcion_products (
  business_id INT UNSIGNED NOT NULL,
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  category_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  name VARCHAR(120) NOT NULL,
  subtitle VARCHAR(160) NOT NULL,
  description TEXT NOT NULL,
  finishes JSON NOT NULL,
  sizes JSON NOT NULL,
  tones JSON NOT NULL,
  sale_price DECIMAL(12, 2) NOT NULL,
  art_done TINYINT(1) NOT NULL DEFAULT 0,
  photo MEDIUMBLOB NOT NULL,
  photo_version CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  PRIMARY KEY (business_id, id),
  FOREIGN KEY (business_id, category_id) REFERENCES recepcion_categories(business_id, id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS recepcion_lots (
  business_id INT UNSIGNED NOT NULL,
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  product_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  supplier_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  received_on DATE NOT NULL,
  quantity DECIMAL(12, 3) NOT NULL,
  unit_cost DECIMAL(12, 2) NOT NULL,
  PRIMARY KEY (business_id, id),
  FOREIGN KEY (business_id, product_id) REFERENCES recepcion_products(business_id, id),
  FOREIGN KEY (business_id, supplier_id) REFERENCES recepcion_suppliers(business_id, id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS recepcion_catalog_operations (
  business_id INT UNSIGNED NOT NULL,
  user_id INT UNSIGNED NOT NULL,
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  request_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  PRIMARY KEY (business_id, user_id, id),
  FOREIGN KEY (business_id) REFERENCES business(id),
  FOREIGN KEY (user_id) REFERENCES recepcion_users(id)
) ENGINE=InnoDB;

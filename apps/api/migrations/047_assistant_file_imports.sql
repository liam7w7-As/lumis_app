CREATE TABLE IF NOT EXISTS assistant_import_drafts (
  business_id INT UNSIGNED NOT NULL,
  user_id INT UNSIGNED NOT NULL,
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  revision INT UNSIGNED NOT NULL DEFAULT 1,
  data JSON NOT NULL,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (business_id,user_id,id),
  FOREIGN KEY (user_id,business_id) REFERENCES users(id,business_id)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS assistant_import_photos (
  business_id INT UNSIGNED NOT NULL,
  user_id INT UNSIGNED NOT NULL,
  import_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  row_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  photo MEDIUMBLOB NOT NULL,
  PRIMARY KEY (business_id,user_id,import_id,row_id),
  FOREIGN KEY (business_id,user_id,import_id) REFERENCES assistant_import_drafts(business_id,user_id,id)
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS product_media (
  business_id INT UNSIGNED NOT NULL,
  source ENUM('articles','supplier_catalog') NOT NULL,
  product_id VARCHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  version CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  photo MEDIUMBLOB NOT NULL,
  PRIMARY KEY (business_id,source,product_id),
  FOREIGN KEY (business_id) REFERENCES business(id)
) ENGINE=InnoDB;
SET @assistant_import_ddl = IF(EXISTS(
  SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='recepcion_products' AND COLUMN_NAME='sku'
), 'SELECT 1', 'ALTER TABLE recepcion_products ADD COLUMN sku VARCHAR(80) NOT NULL DEFAULT ''''');
PREPARE assistant_import_stmt FROM @assistant_import_ddl;
EXECUTE assistant_import_stmt;
DEALLOCATE PREPARE assistant_import_stmt;
SET @assistant_import_ddl = IF(EXISTS(
  SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='recepcion_products' AND COLUMN_NAME='brand'
), 'SELECT 1', 'ALTER TABLE recepcion_products ADD COLUMN brand VARCHAR(100) NOT NULL DEFAULT ''''');
PREPARE assistant_import_stmt FROM @assistant_import_ddl;
EXECUTE assistant_import_stmt;
DEALLOCATE PREPARE assistant_import_stmt;
SET @assistant_import_ddl = IF(EXISTS(
  SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='recepcion_products' AND COLUMN_NAME='origin'
), 'SELECT 1', 'ALTER TABLE recepcion_products ADD COLUMN origin VARCHAR(100) NOT NULL DEFAULT ''''');
PREPARE assistant_import_stmt FROM @assistant_import_ddl;
EXECUTE assistant_import_stmt;
DEALLOCATE PREPARE assistant_import_stmt;

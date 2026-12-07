SET @catalog_pricing_ddl = IF(EXISTS (
  SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='supplier_catalog_items' AND COLUMN_NAME='pricing_rule'
), 'SELECT 1', 'ALTER TABLE supplier_catalog_items ADD COLUMN pricing_rule JSON NULL');
PREPARE catalog_pricing_statement FROM @catalog_pricing_ddl;
EXECUTE catalog_pricing_statement;
DEALLOCATE PREPARE catalog_pricing_statement;

SET @catalog_pricing_ddl = IF(EXISTS (
  SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='supplier_catalog_items' AND COLUMN_NAME='active'
), 'SELECT 1', 'ALTER TABLE supplier_catalog_items ADD COLUMN active TINYINT UNSIGNED NOT NULL DEFAULT 1');
PREPARE catalog_pricing_statement FROM @catalog_pricing_ddl;
EXECUTE catalog_pricing_statement;
DEALLOCATE PREPARE catalog_pricing_statement;

SET @catalog_pricing_ddl = IF(EXISTS (
  SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='supplier_catalogs' AND COLUMN_NAME='list_revision'
), 'SELECT 1', 'ALTER TABLE supplier_catalogs ADD COLUMN list_revision INT UNSIGNED NOT NULL DEFAULT 0');
PREPARE catalog_pricing_statement FROM @catalog_pricing_ddl;
EXECUTE catalog_pricing_statement;
DEALLOCATE PREPARE catalog_pricing_statement;

SET @catalog_pricing_ddl = IF(EXISTS (
  SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='supplier_catalogs' AND COLUMN_NAME='last_imported_at'
), 'SELECT 1', 'ALTER TABLE supplier_catalogs ADD COLUMN last_imported_at DATETIME(3) NULL');
PREPARE catalog_pricing_statement FROM @catalog_pricing_ddl;
EXECUTE catalog_pricing_statement;
DEALLOCATE PREPARE catalog_pricing_statement;

-- Private audit of changed rows; neither this table nor pricing rules are returned to sellers.
CREATE TABLE IF NOT EXISTS supplier_catalog_revisions (
  business_id INT UNSIGNED NOT NULL,
  catalog_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  revision INT UNSIGNED NOT NULL,
  user_id INT UNSIGNED NOT NULL,
  operation_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  operation_kind ENUM('save-items','update-list') NOT NULL,
  source ENUM('csv','xlsx','pdf','images') NOT NULL,
  source_name VARCHAR(255) NOT NULL,
  before_json LONGTEXT NOT NULL,
  after_json LONGTEXT NOT NULL,
  before_parts INT UNSIGNED NOT NULL DEFAULT 0,
  after_parts INT UNSIGNED NOT NULL DEFAULT 0,
  imported_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (business_id,catalog_id,revision),
  UNIQUE KEY uq_supplier_revision_operation (business_id,user_id,operation_id),
  FOREIGN KEY (business_id,catalog_id) REFERENCES supplier_catalogs(business_id,id),
  FOREIGN KEY (user_id,business_id) REFERENCES users(id,business_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

SET @catalog_pricing_ddl = IF(EXISTS (
  SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='supplier_catalog_revisions' AND COLUMN_NAME='before_parts'
), 'SELECT 1', 'ALTER TABLE supplier_catalog_revisions ADD COLUMN before_parts INT UNSIGNED NOT NULL DEFAULT 0');
PREPARE catalog_pricing_statement FROM @catalog_pricing_ddl;
EXECUTE catalog_pricing_statement;
DEALLOCATE PREPARE catalog_pricing_statement;

SET @catalog_pricing_ddl = IF(EXISTS (
  SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='supplier_catalog_revisions' AND COLUMN_NAME='after_parts'
), 'SELECT 1', 'ALTER TABLE supplier_catalog_revisions ADD COLUMN after_parts INT UNSIGNED NOT NULL DEFAULT 0');
PREPARE catalog_pricing_statement FROM @catalog_pricing_ddl;
EXECUTE catalog_pricing_statement;
DEALLOCATE PREPARE catalog_pricing_statement;

-- If before_parts/after_parts is zero, read the corresponding inline JSON.
-- Otherwise reconstruct the exact JSON by joining ordered payloads for that side
-- in the reader, not with SQL CONCAT (whose result can exceed max_allowed_packet).
CREATE TABLE IF NOT EXISTS supplier_catalog_revision_parts (
  business_id INT UNSIGNED NOT NULL,
  catalog_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  revision INT UNSIGNED NOT NULL,
  snapshot_side ENUM('before','after') NOT NULL,
  part_index INT UNSIGNED NOT NULL,
  payload LONGTEXT NOT NULL,
  PRIMARY KEY (business_id,catalog_id,revision,snapshot_side,part_index),
  FOREIGN KEY (business_id,catalog_id,revision) REFERENCES supplier_catalog_revisions(business_id,catalog_id,revision)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

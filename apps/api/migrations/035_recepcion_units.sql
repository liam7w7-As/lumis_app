CREATE TABLE IF NOT EXISTS recepcion_units (
  business_id INT UNSIGNED NOT NULL,
  unit_key VARCHAR(80) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
  name VARCHAR(20) NOT NULL,
  PRIMARY KEY (business_id, unit_key),
  FOREIGN KEY (business_id) REFERENCES business(id)
) ENGINE=InnoDB;

SET @recepcion_units_ddl = IF(EXISTS (
  SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='recepcion_products' AND COLUMN_NAME='unit'
), 'SELECT 1', 'ALTER TABLE recepcion_products ADD COLUMN unit VARCHAR(20) NOT NULL DEFAULT ''Unidad''');
PREPARE recepcion_units_statement FROM @recepcion_units_ddl;
EXECUTE recepcion_units_statement;
DEALLOCATE PREPARE recepcion_units_statement;

SET @recepcion_units_ddl = IF(EXISTS (
  SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='recepcion_products' AND COLUMN_NAME='measurements'
), 'SELECT 1', 'ALTER TABLE recepcion_products ADD COLUMN measurements JSON NULL');
PREPARE recepcion_units_statement FROM @recepcion_units_ddl;
EXECUTE recepcion_units_statement;
DEALLOCATE PREPARE recepcion_units_statement;

SET @recepcion_units_ddl = IF(EXISTS (
  SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='recepcion_lots' AND COLUMN_NAME='unit'
), 'SELECT 1', 'ALTER TABLE recepcion_lots ADD COLUMN unit VARCHAR(20) NOT NULL DEFAULT ''Unidad''');
PREPARE recepcion_units_statement FROM @recepcion_units_ddl;
EXECUTE recepcion_units_statement;
DEALLOCATE PREPARE recepcion_units_statement;

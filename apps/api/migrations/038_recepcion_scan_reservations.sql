-- Only integrated Lumis scans have a quota period. Independent Reception scans stay unmetered.
SET @reception_scan_ddl = IF(EXISTS (
  SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='recepcion_sheet_scans' AND COLUMN_NAME='period_key'
), 'SELECT 1', 'ALTER TABLE recepcion_sheet_scans ADD COLUMN period_key VARCHAR(20) NULL');
PREPARE reception_scan_statement FROM @reception_scan_ddl;
EXECUTE reception_scan_statement;
DEALLOCATE PREPARE reception_scan_statement;

SET @reception_scan_ddl = IF(EXISTS (
  SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='recepcion_sheet_scans' AND COLUMN_NAME='attempts'
), 'SELECT 1', 'ALTER TABLE recepcion_sheet_scans ADD COLUMN attempts INT UNSIGNED NOT NULL DEFAULT 1');
PREPARE reception_scan_statement FROM @reception_scan_ddl;
EXECUTE reception_scan_statement;
DEALLOCATE PREPARE reception_scan_statement;

SET @reception_scan_ddl = IF(EXISTS (
  SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='recepcion_sheet_scans' AND COLUMN_NAME='created_at'
), 'SELECT 1', 'ALTER TABLE recepcion_sheet_scans ADD COLUMN created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP');
PREPARE reception_scan_statement FROM @reception_scan_ddl;
EXECUTE reception_scan_statement;
DEALLOCATE PREPARE reception_scan_statement;

SET @reception_scan_ddl = IF(EXISTS (
  SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='recepcion_sheet_scans' AND INDEX_NAME='idx_recepcion_scan_pending'
), 'SELECT 1', 'ALTER TABLE recepcion_sheet_scans ADD KEY idx_recepcion_scan_pending (business_id,state,period_key,started_at)');
PREPARE reception_scan_statement FROM @reception_scan_ddl;
EXECUTE reception_scan_statement;
DEALLOCATE PREPARE reception_scan_statement;

SET @reception_scan_ddl = IF(EXISTS (
  SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='recepcion_sheet_scans' AND INDEX_NAME='idx_recepcion_scan_recent'
), 'SELECT 1', 'ALTER TABLE recepcion_sheet_scans ADD KEY idx_recepcion_scan_recent (business_id,created_at)');
PREPARE reception_scan_statement FROM @reception_scan_ddl;
EXECUTE reception_scan_statement;
DEALLOCATE PREPARE reception_scan_statement;

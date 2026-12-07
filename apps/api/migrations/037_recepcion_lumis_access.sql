-- Additive bridge: independent Reception users remain unlinked. Never match by name.
SET @reception_bridge_ddl = IF(EXISTS (
  SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='users' AND INDEX_NAME='uq_users_company_identity'
), 'SELECT 1', 'ALTER TABLE users ADD UNIQUE KEY uq_users_company_identity (id,business_id)');
PREPARE reception_bridge_statement FROM @reception_bridge_ddl;
EXECUTE reception_bridge_statement;
DEALLOCATE PREPARE reception_bridge_statement;

SET @reception_bridge_ddl = IF(EXISTS (
  SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='recepcion_users' AND COLUMN_NAME='lumis_user_id'
), 'SELECT 1', 'ALTER TABLE recepcion_users ADD COLUMN lumis_user_id INT UNSIGNED NULL');
PREPARE reception_bridge_statement FROM @reception_bridge_ddl;
EXECUTE reception_bridge_statement;
DEALLOCATE PREPARE reception_bridge_statement;

SET @reception_bridge_ddl = IF(EXISTS (
  SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='recepcion_users' AND COLUMN_NAME='lumis_access'
), 'SELECT 1', 'ALTER TABLE recepcion_users ADD COLUMN lumis_access ENUM(''none'',''view'',''design'') NOT NULL DEFAULT ''none''');
PREPARE reception_bridge_statement FROM @reception_bridge_ddl;
EXECUTE reception_bridge_statement;
DEALLOCATE PREPARE reception_bridge_statement;

SET @reception_bridge_ddl = IF(EXISTS (
  SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='recepcion_users' AND INDEX_NAME='uq_recepcion_lumis_user'
), 'SELECT 1', 'ALTER TABLE recepcion_users ADD UNIQUE KEY uq_recepcion_lumis_user (lumis_user_id)');
PREPARE reception_bridge_statement FROM @reception_bridge_ddl;
EXECUTE reception_bridge_statement;
DEALLOCATE PREPARE reception_bridge_statement;

SET @reception_bridge_ddl = IF(EXISTS (
  SELECT 1 FROM information_schema.TABLE_CONSTRAINTS WHERE CONSTRAINT_SCHEMA=DATABASE() AND TABLE_NAME='recepcion_users' AND CONSTRAINT_NAME='fk_recepcion_lumis_company'
), 'SELECT 1', 'ALTER TABLE recepcion_users ADD CONSTRAINT fk_recepcion_lumis_company FOREIGN KEY (lumis_user_id,business_id) REFERENCES users(id,business_id)');
PREPARE reception_bridge_statement FROM @reception_bridge_ddl;
EXECUTE reception_bridge_statement;
DEALLOCATE PREPARE reception_bridge_statement;

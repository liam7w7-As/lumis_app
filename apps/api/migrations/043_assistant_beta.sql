CREATE TABLE IF NOT EXISTS assistant_sheet_scans (
  business_id INT UNSIGNED NOT NULL,
  user_id INT UNSIGNED NOT NULL,
  scan_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  image_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  state ENUM('pending','complete','failed') NOT NULL,
  lease_token CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  started_at DATETIME NOT NULL,
  period_key VARCHAR(20) NOT NULL,
  attempts INT UNSIGNED NOT NULL DEFAULT 1,
  result_json MEDIUMTEXT NULL,
  product_id BIGINT UNSIGNED NULL,
  PRIMARY KEY (business_id,user_id,scan_id),
  KEY idx_assistant_scan_usage (business_id,started_at,state),
  FOREIGN KEY (business_id) REFERENCES business(id),
  FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB;

SET @assistant_beta_ddl = IF(EXISTS(
  SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='users' AND COLUMN_NAME='assistant_beta'
), 'SELECT 1', 'ALTER TABLE users ADD COLUMN assistant_beta TINYINT(1) NOT NULL DEFAULT 0');
PREPARE assistant_beta_stmt FROM @assistant_beta_ddl;
EXECUTE assistant_beta_stmt;
DEALLOCATE PREPARE assistant_beta_stmt;

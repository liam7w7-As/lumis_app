CREATE TABLE IF NOT EXISTS recepcion_sheet_scans (
  business_id INT UNSIGNED NOT NULL,
  user_id INT UNSIGNED NOT NULL,
  scan_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  image_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  state ENUM('pending','complete','failed') NOT NULL,
  lease_token CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  started_at DATETIME NOT NULL,
  result_json MEDIUMTEXT NULL,
  PRIMARY KEY (business_id, user_id, scan_id),
  FOREIGN KEY (business_id) REFERENCES business(id),
  FOREIGN KEY (user_id) REFERENCES recepcion_users(id)
) ENGINE=InnoDB;

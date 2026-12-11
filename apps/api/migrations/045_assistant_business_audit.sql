CREATE TABLE IF NOT EXISTS assistant_business_audit (
  business_id INT UNSIGNED NOT NULL,
  user_id INT UNSIGNED NOT NULL,
  operation_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  task VARCHAR(32) CHARACTER SET ascii NOT NULL,
  details JSON NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (business_id, user_id, operation_id),
  INDEX idx_assistant_business_date (business_id, created_at),
  FOREIGN KEY (business_id) REFERENCES business(id),
  FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB;

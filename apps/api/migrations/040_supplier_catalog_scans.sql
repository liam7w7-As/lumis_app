-- Add page-level extraction receipts without publishing extracted items automatically.
ALTER TABLE supplier_catalogs MODIFY COLUMN source ENUM('manual','csv','xlsx','pdf','images') NOT NULL;

CREATE TABLE IF NOT EXISTS supplier_catalog_scans (
  business_id INT UNSIGNED NOT NULL,
  user_id INT UNSIGNED NOT NULL,
  scan_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  catalog_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  image_hash CHAR(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  state ENUM('pending','complete','failed') NOT NULL,
  lease_token CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  period_key VARCHAR(20) NOT NULL,
  result_json LONGTEXT NULL,
  started_at DATETIME NOT NULL,
  attempts INT UNSIGNED NOT NULL DEFAULT 1,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (business_id, user_id, scan_id),
  KEY idx_supplier_catalog_scan_pending (business_id,state,period_key,started_at),
  KEY idx_supplier_catalog_scan_recent (business_id,created_at),
  FOREIGN KEY (user_id,business_id) REFERENCES users(id,business_id),
  FOREIGN KEY (business_id,catalog_id) REFERENCES supplier_catalogs(business_id,id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

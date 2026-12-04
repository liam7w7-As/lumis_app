CREATE TABLE IF NOT EXISTS recepcion_production_costs (
  business_id INT UNSIGNED NOT NULL,
  id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  values_json JSON NOT NULL,
  updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (business_id, id),
  FOREIGN KEY (business_id) REFERENCES business(id)
) ENGINE=InnoDB;

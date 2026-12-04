CREATE TABLE IF NOT EXISTS recepcion_users (
  id INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  business_id INT UNSIGNED NOT NULL,
  username VARCHAR(60) NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  role ENUM('admin', 'designer') NOT NULL,
  text_size ENUM('small', 'normal', 'large', 'very-large', 'huge') NOT NULL DEFAULT 'normal',
  enabled TINYINT(1) NOT NULL DEFAULT 1,
  login_attempts SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  login_window_started DATETIME NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (business_id) REFERENCES business(id),
  KEY idx_recepcion_users_business (business_id, id)
);

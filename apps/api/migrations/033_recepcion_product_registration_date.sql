-- La migración puede reanudarse si la conexión se corta entre el ALTER y el UPDATE.
SET @recepcion_registration_ddl = IF(
  EXISTS (
    SELECT 1 FROM information_schema.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'recepcion_products' AND COLUMN_NAME = 'created_on'
  ),
  'SELECT 1',
  'ALTER TABLE recepcion_products ADD COLUMN created_on DATE NULL'
);
PREPARE recepcion_registration_statement FROM @recepcion_registration_ddl;
EXECUTE recepcion_registration_statement;
DEALLOCATE PREPARE recepcion_registration_statement;

UPDATE recepcion_products product
INNER JOIN (
  SELECT business_id, product_id, MIN(received_on) AS first_receipt
  FROM recepcion_lots
  GROUP BY business_id, product_id
) legacy ON legacy.business_id = product.business_id AND legacy.product_id = product.id
SET product.created_on = legacy.first_receipt
WHERE product.created_on IS NULL;

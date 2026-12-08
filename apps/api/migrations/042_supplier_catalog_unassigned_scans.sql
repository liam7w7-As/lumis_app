-- Allow reviewing an imported page before the administrator chooses its supplier.
-- The receipt remains scoped by business and user; non-null targets keep their FK.
ALTER TABLE supplier_catalog_scans
  MODIFY COLUMN catalog_id CHAR(36) CHARACTER SET ascii COLLATE ascii_bin NULL;

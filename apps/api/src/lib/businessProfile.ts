import type { RowDataPacket } from 'mysql2/promise';

export const BUSINESS_PREFERENCES = ['pdf_mostrar_marca', 'pdf_mostrar_procedencia', 'mostrar_facebook', 'mostrar_instagram', 'mostrar_tiktok', 'mostrar_linkedin', 'mostrar_website', 'mostrar_direccion'] as const;
export const BUSINESS_COLUMNS = 'id, nombre, color_primario, moneda, logo_url, sello_url, terminos_default, redes_sociales, website, direccion, ciudad, nit, email, telefono, ' + BUSINESS_PREFERENCES.join(', ');
export const publicBusiness = (row: RowDataPacket) => ({ ...row,
  ...Object.fromEntries(BUSINESS_PREFERENCES.map(key => [key, !!row[key]])) });

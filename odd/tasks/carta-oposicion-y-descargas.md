# Carta de oposición y nombres de descarga

## Specs

### S1. Carta de oposición

Pedido: “Debemos agregar este documento para que se genere tambien”

- El expediente incluye Carta de oposición a la DGII en el selector, el paquete inicial y el historial. La opción genera Word y PDF.
- El modelo proviene del documento entregado y conserva su formato. El nombre, identidad, tratamiento y demás datos del titular vienen del cliente del expediente. El vehículo y la fecha vienen del expediente. El autorizado y el firmante vienen de la ficha de empresa. Los datos del ejemplo no forman parte del modelo.
- La carta de oposición tiene su propia identificación y se distingue del poder para levantamiento.

### S2. Nombres de descarga

Pedido: “cuando se descarguen los documentos, tenga el nombre del documento y el nombre del cliente”

- Con un cliente asociado, el nombre al descargar tiene la forma `Documento de Nombre del cliente.ext`. Aplica a archivos nuevos, descargas de historial y entradas ZIP de los expedientes cuando se conoce el cliente.
- El nombre incluye la extensión, conserva los acentos permitidos y evita caracteres de ruta y sufijos repetidos. La descarga de documentos sin cliente sigue disponible.

## Tasks

- [x] T1 · S1 · Modelo, catálogo y generación Word/PDF
- [x] T2 · S2 · Nombres de descarga y compatibilidad con documentos guardados
- [ ] T3 · S1/S2 · Pruebas, DEV y producción

## Log

- El archivo entregado tiene datos de un expediente de ejemplo. La plantilla sustituye contenido específico por marcadores.
- T1 · S1 · API. `carta_oposicion` tiene clave y campos propios. El generador aplica el tratamiento y la fecha del modelo revisado. La identidad del autorizado se valida como cédula y los campos de firma provienen de la configuración guardada de la empresa. La plantilla de levantamiento conserva su reconocimiento y formato.
- T1 · Evidencia API. La prueba de catálogo falló con la variante desconocida antes del cambio. `cargo test --manifest-path services/api/Cargo.toml --lib --test api_case_documents` pasó 47 pruebas unitarias y 5 de integración con PostgreSQL local, incluida la paridad de los 19 tipos entre portal y API con datos sintéticos.
- T1 · Word revisado. El ZIP y XML del DOCX son válidos. Los 13 marcadores requeridos en Rust aparecen una vez cada uno en el documento.
- T1 · Gates de API. `crapper FAIL` (máximo 930 en `word_label`, existente), `dryer FAIL` (duplicidad entre las tablas existentes de clave y etiqueta del catálogo), `mutator FAIL` (el comando inicial no encontró el manifiesto desde la raíz). La reejecución de mutación con el manifiesto correcto se detuvo para dejar una sola ejecución de gates durante la integración.
- T2 · El historial conserva el nombre del cliente al preparar correos. Los nombres dentro del ZIP reservan espacio para la numeración de copias.
- T3 · Pruebas locales de Portal, API y paridad Word aprobadas. La migración se verificó con un catálogo sintético dentro de una transacción. Los gates de complejidad, duplicidad y mutación quedaron en FAIL.

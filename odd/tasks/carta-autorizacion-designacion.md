# Carta de autorización y designación

## Specs

### S1. Carta del expediente

- El catálogo identifica el documento como «Carta de autorización y designación» y mantiene la clave y el contrato de «Autorización de desembolso». Las copias generadas previamente siguen descargables. «Designación de cuenta» conserva su flujo y plantilla.
- El Word sigue la estructura de la referencia. Cliente y vehículo se completan del expediente. Empresa, RNC y domicilio se completan de la ficha de la empresa. Fecha del contrato con fecha de firma de respaldo si aquella falta.
- La última cuota de capital, el monto solicitado, el GPS y el remanente se imprimen en letras y números. El monto de GPS se configura por empresa y usa RD$20,000.00 cuando el campo está vacío. Acepta cero y valida que la distribución no supere el capital.
- El cheque toma el nombre del cliente como beneficiario inicial y se puede ajustar. La entrega admite una persona física con cédula, o un dealer con RNC, representante y cédula de ese representante.
- La carta se genera en Word y PDF en el flujo individual, el paquete inicial y la regeneración del expediente. El portal y la API aplican la misma distribución.

## Tasks

- [x] T1 · Formato Word y sustitución del catálogo
- [x] T2 · Formulario Arc y generación desde el portal
- [x] T3 · Generación en API y paridad de valores
- [ ] T4 · Verificación y despliegue

## Log

- El usuario confirmó que el documento sustituye únicamente a «Autorización de desembolso».
- Se usó Graphify para confirmar que el generador en lote se comparte entre la emisión y la regeneración.
- Se validó la sustitución del catálogo en una transacción local. El contrato y la plantilla conservan sus IDs, el archivo anterior queda en el almacenamiento y la Designación sigue activa.
- El motor de DEV generó ambos PDF sintéticos en una página. Coinciden la fecha, el receptor y los cuatro montos de la carta.
- Pasaron 74 pruebas de Portal y 76 de API, incluida la paridad de los 19 documentos con el Portal y la generación de la carta con el Word real. Los gates dirigidos de Portal reportaron crapper FAIL, dryer PASS y mutator FAIL.

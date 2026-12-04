# 0002 · Escritura transaccional del agregado PTAP por RPC

## Decisión

Exponer una sola función PostgreSQL para aplicar el registro, sus mediciones, su revisión y su recibo idempotente. Mantener las tablas remotas de negocio en consulta directa para los usuarios autenticados. El servidor determina el actor y lee la configuración autorizada antes de confirmar la escritura.

## Motivación

Las escrituras mediante varias peticiones no garantizan que el agregado quede completo. Los reintentos de red requieren un acuse estable, y las correcciones simultáneas requieren comparar versiones. La función y sus restricciones mantienen esas garantías dentro de PostgreSQL.

## Consecuencias

El cliente futuro debe enviar una revisión inmutable y conservar la misma operación al reintentar. Una membresía revocada impide acceder a recibos previos. Las versiones de parámetros que el servidor no pueda comprobar requieren reconciliación. El modo demostración y su outbox permanecen locales. [Contrato técnico](../sync-protocol.md)

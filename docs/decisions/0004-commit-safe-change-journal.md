# 0004 · Diario de cambios transaccional y reconciliación

## Decisión

Crear un diario inmutable por organización a partir de recibos de escritura. Asignar posiciones con un contador bloqueado hasta commit y capturar registros legados con los escritores bloqueados. El cliente aplica páginas y cursores dentro de la misma transacción de la bóveda.

## Consecuencias

Un cursor no rebasa una escritura pendiente en la misma organización. Las escrituras de organizaciones distintas mantienen contadores separados. Las correcciones en conflicto preservan su intención y la revisión remota en tablas cifradas independientes. Las escrituras administrativas directas fuera de la migración no se distribuyen. La fase siguiente ofrecerá resolución interactiva. [Motor](../sync-engine.md)

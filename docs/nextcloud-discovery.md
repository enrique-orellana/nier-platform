# Descubrimiento en Nextcloud

En el despliegue local con Docker Compose, el explorador usa la cuenta WebDAV ya configurada y abre `arthouse`. Cambia `NEXTCLOUD_DISCOVERY_ROOT` en el archivo de entorno para limitarlo a otra carpeta, por ejemplo `arthouse/clips/Art House Reels/clips-sfw/todo`. La ruta es relativa a la raíz WebDAV de la cuenta. Fuera de Compose, si la variable no existe se usa la fuente existente. La raíz de descubrimiento no puede incluir la carpeta de exportaciones. Se mantienen los identificadores antiguos y los destinos de los proyectos.

1. Abre Explorer. Entra en las carpetas o pega un enlace de Nextcloud con el parámetro `dir` en el buscador. Solo se utiliza la ruta del enlace.
2. Pulsa sobre el nombre para marcar cada vídeo, sobre la miniatura para reproducirlo o usa Mayús para seleccionar un intervalo. La selección se mantiene entre carpetas. «Carpeta actual» incluye todos sus vídeos aunque haya filtros en pantalla.
3. Elige Visión para enviar fotogramas a un modelo visual local de Ollama elegido en Ajustes. Transcripción usa el proveedor de audio configurado y el modelo de texto, y puede generar costes. Elige el perfil, las instrucciones y los límites por vídeo. Si el vídeo dura menos del mínimo no genera cortes.
4. Activa el seguimiento solo si quieres procesar también los archivos existentes. El servidor comprueba tamaño, fecha y ETag en dos lecturas separadas por al menos un minuto. Procesa una tarea de descubrimiento cada vez. Si está ocupado, el siguiente sondeo se aplaza. Detener la vigilancia evita nuevas entradas y conserva la cola existente.
5. En Actividad puedes pausar después de la tarea actual o reintentar un error. En Bandeja compara los momentos, ajusta los tiempos y aprueba un corte. En Aprobados, pulsa Crear proyecto. Los cortes de visión entran sin pista de texto. Usa la transcripción del editor si necesitas subtítulos. Los cortes de transcripción reutilizan el texto ya generado.

## Operación

- El servicio descarga temporalmente un vídeo por análisis, hasta 16 GiB. La reproducción usa solicitudes por rango. La compatibilidad de las vistas previas depende del navegador y del códec.
- La cola y los resultados se guardan en `output/.openshorts/discovery-*.json`. Los fotogramas reducidos y las transcripciones quedan en `output/.openshorts/features`. Reserva espacio en ese volumen y protege su acceso. No hay purga automática. Eliminar transcripciones pendientes de aprobación impide reutilizarlas.
- La cola está diseñada para una instancia de la API. Reanuda el análisis visual tras reiniciar. Las claves de transcripción se conservan solo en memoria. Tras reiniciar, pulsa Reintentar en una tarea con estado Reconectar usando el mismo proveedor y dirección para reactivar esa configuración.
- Las tomas similares se agrupan mediante tres huellas visuales. Es una heurística. Despliega los grupos para comparar alternativas antes de aprobar. Los estados de revisión no entrenan ningún modelo.
- El análisis y la vigilancia no escriben en Nextcloud. La creación del proyecto y las exportaciones utilizan el flujo habitual de OpenShorts. La aplicación debe mantenerse en una red de confianza con acceso controlado.

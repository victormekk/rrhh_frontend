import { onMounted, onBeforeUnmount } from 'vue'

// Vuelve a pedir los datos de la pantalla cuando el usuario regresa a la pestaña
// (por ejemplo, después de cancelar un préstamo o dar de baja a alguien en otra
// pestaña), sin tener que presionar F5.
//   recargar(): función que trae los datos.
//   ocupado():  true mientras no conviene refrescar (un modal abierto, una celda a
//               medio escribir...): ese regreso se salta y se refresca en el siguiente.
export function useRefrescoAlVolver(recargar, { ocupado = () => false, intervaloMinimo = 3000 } = {}) {
  let ultimo   = Date.now()
  let enCurso  = false

  async function alVolver() {
    if (document.visibilityState !== 'visible' || enCurso) return
    if (Date.now() - ultimo < intervaloMinimo) return
    // Escribiendo en un campo de la pantalla: no se pisa lo que está editando.
    const activo = document.activeElement
    if (ocupado() || (activo && ['INPUT', 'TEXTAREA', 'SELECT'].includes(activo.tagName))) return

    enCurso = true
    ultimo  = Date.now()
    try {
      await recargar()
    } catch {
      // Sin conexión o sesión vencida: se queda con lo que ya mostraba.
    } finally {
      enCurso = false
    }
  }

  onMounted(() => {
    document.addEventListener('visibilitychange', alVolver)
    window.addEventListener('focus', alVolver)
  })
  onBeforeUnmount(() => {
    document.removeEventListener('visibilitychange', alVolver)
    window.removeEventListener('focus', alVolver)
  })
}

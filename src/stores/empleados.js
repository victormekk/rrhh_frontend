import { defineStore } from 'pinia'
import { ref } from 'vue'
import api from '../services/api'
import { useToast } from '../composables/useToast'

export const useEmpleadosStore = defineStore('empleados', () => {
  const { success, error } = useToast()

  const empleados  = ref([])
  const empleado   = ref(null)
  const pagination = ref(null)
  const loading    = ref(false)

  async function fetchEmpleados(params = {}) {
    loading.value = true
    try {
      const { data } = await api.get('/empleados', { params })
      empleados.value  = data.data
      pagination.value = data
    } finally {
      loading.value = false
    }
  }

  // El backend lo agrega o lo quita de las planillas de pago abiertas; se avisa cuál.
  function conPlanillas(mensaje, planillas) {
    return planillas ? `${mensaje} ${planillas}` : mensaje
  }

  async function fetchEmpleado(id) {
    const { data } = await api.get(`/empleados/${id}`)
    empleado.value = data
    return data
  }

  async function createEmpleado(payload) {
    const { data } = await api.post('/empleados', payload)
    success(conPlanillas('Empleado registrado exitosamente.', data.planillas))
    return data
  }

  async function updateEmpleado(id, payload) {
    const { data } = await api.put(`/empleados/${id}`, payload)
    success(conPlanillas('Empleado actualizado.', data.planillas))
    return data
  }

  async function uploadFoto(id, file) {
    const form = new FormData()
    form.append('foto', file)
    const { data } = await api.post(`/empleados/${id}/foto`, form, {
      headers: { 'Content-Type': 'multipart/form-data' },
    })
    return data
  }

  async function deleteFoto(id) {
    await api.delete(`/empleados/${id}/foto`)
  }

  // ── Historial laboral ──────────────────────────────────────────────────────
  // Dar de baja: { fecha_cese, motivo_cese, liquidacion, observaciones }
  async function darDeBaja(id, payload) {
    const { data } = await api.post(`/empleados/${id}/cese`, payload)
    success(conPlanillas('Empleado dado de baja.', data.planillas))
  }

  // Reintegro: { fecha_inicio, tipo_contrato, motivo }
  async function reintegrar(id, payload) {
    const { data } = await api.post(`/empleados/${id}/reintegro`, payload)
    success(conPlanillas('Empleado reintegrado.', data.planillas))
  }

  async function fetchHistorial(id) {
    const { data } = await api.get(`/empleados/${id}/historial`)
    return data
  }

  async function actualizarLiquidacion(idMovimiento, liquidacion) {
    const { data } = await api.patch(`/historial-laboral/${idMovimiento}/liquidacion`, { liquidacion })
    success('Liquidación actualizada.')
    return data
  }

  // Devuelve { existe, empleado: { id, nombre, cedula, estado, fecha_cese } }
  async function verificarDni(cedula, excluir) {
    const { data } = await api.get('/empleados-verificar-dni', { params: { cedula, excluir } })
    return data
  }

  return {
    empleados, empleado, pagination, loading,
    fetchEmpleados, fetchEmpleado, createEmpleado,
    updateEmpleado, uploadFoto, deleteFoto,
    darDeBaja, reintegrar, fetchHistorial, actualizarLiquidacion, verificarDni,
  }
})

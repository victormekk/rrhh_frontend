<script setup>
import { ref, computed, onMounted } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useEmpleadosStore } from '../../stores/empleados'
import { useAuthStore } from '../../stores/auth'
import HistorialLaboral from '../../components/empleados/HistorialLaboral.vue'
import CeseModal from '../../components/empleados/CeseModal.vue'
import ReintegroModal from '../../components/empleados/ReintegroModal.vue'

const route  = useRoute()
const router = useRouter()
const store  = useEmpleadosStore()
const authStore = useAuthStore()

const loading       = ref(true)
const fotoInput     = ref(null)
const camaraInput   = ref(null)
const uploadingFoto = ref(false)
const showFotoMenu  = ref(false)
const showConfirmEliminarFoto = ref(false)
const eliminandoFoto = ref(false)

onMounted(async () => {
  await store.fetchEmpleado(route.params.id)
  loading.value = false
  // Viene del formulario al detectar un DNI de un empleado inactivo: abre el reintegro.
  if (route.query.reintegrar && store.empleado?.informacion_laboral?.estado === 'Inactivo') {
    empleadoReintegro.value = store.empleado
    router.replace({ query: {} })
  }
})

// ── Baja / reintegro ─────────────────────────────────────────────────────────
const empleadoCese      = ref(null)
const empleadoReintegro = ref(null)
const versionHistorial  = ref(0)

async function despuesDeMovimiento() {
  empleadoCese.value = null
  empleadoReintegro.value = null
  await store.fetchEmpleado(route.params.id)
  versionHistorial.value++
}

function abrirGaleria() {
  showFotoMenu.value = false
  fotoInput.value.click()
}

function abrirCamara() {
  showFotoMenu.value = false
  camaraInput.value.click()
}

async function onFotoChange(e) {
  const file = e.target.files[0]
  if (!file) return
  uploadingFoto.value = true
  try {
    const res = await store.uploadFoto(route.params.id, file)
    store.empleado.foto_url = res.foto_url
  } finally {
    uploadingFoto.value = false
    e.target.value = ''
  }
}

function pedirEliminarFoto() {
  showFotoMenu.value = false
  showConfirmEliminarFoto.value = true
}

async function confirmarEliminarFoto() {
  eliminandoFoto.value = true
  try {
    await store.deleteFoto(route.params.id)
    store.empleado.foto_url = null
    showConfirmEliminarFoto.value = false
  } finally {
    eliminandoFoto.value = false
  }
}

function formatCurrency(val, moneda = 'HNL') {
  if (val == null) return '—'
  const currency = moneda === 'Dólares' ? 'USD' : 'HNL'
  return new Intl.NumberFormat('es-HN', { style: 'currency', currency, minimumFractionDigits: 2 }).format(val)
}

function formatDate(d) {
  if (!d) return '—'
  const date = new Date(String(d).slice(0, 10) + 'T00:00:00')
  if (isNaN(date.getTime())) return '—'
  return date.toLocaleDateString('es-HN', { year: 'numeric', month: 'long', day: 'numeric' })
}

// Inactivo con fecha de cese: se mide hasta el cese ("Tiempo laborado"); si no, hasta hoy.
const fechaCeseVigente = computed(() => {
  const il = store.empleado?.informacion_laboral
  return il?.estado === 'Inactivo' && il.fecha_cese ? il.fecha_cese : null
})

function tiempoLaborando(fechaInicio, fechaFin = null) {
  if (!fechaInicio) return null
  const inicio = new Date(String(fechaInicio).slice(0, 10) + 'T00:00:00')
  if (isNaN(inicio.getTime())) return null

  const hoy = fechaFin ? new Date(String(fechaFin).slice(0, 10) + 'T00:00:00') : new Date()
  if (isNaN(hoy.getTime())) return null
  // Fecha de inicio futura (p. ej. reintegro o cambio de contrato programado)
  if (!fechaFin && inicio > hoy) return `Inicia el ${formatDate(fechaInicio)}`
  if (inicio > hoy) return null
  let years  = hoy.getFullYear() - inicio.getFullYear()
  let months = hoy.getMonth() - inicio.getMonth()

  if (months < 0) { years--; months += 12 }
  if (hoy.getDate() < inicio.getDate()) {
    months--
    if (months < 0) { years--; months += 12 }
  }

  const parts = []
  if (years  > 0) parts.push(`${years}  ${years  === 1 ? 'año'  : 'años'}`)
  if (months > 0) parts.push(`${months} ${months === 1 ? 'mes'  : 'meses'}`)
  if (parts.length === 0) {
    const dias = Math.floor((hoy - inicio) / 86400000)
    return `${dias} ${dias === 1 ? 'día' : 'días'}`
  }
  return parts.join(' ')
}

function estadoClass(estado) {
  const map = {
    Activo:     'bg-emerald-100 text-emerald-700',
    Inactivo:   'bg-red-100 text-red-700',
    Suspendido: 'bg-amber-100 text-amber-700',
  }
  return map[estado] ?? 'bg-gray-100 text-gray-600'
}
</script>

<template>
  <div>
    <!-- Back button -->
    <div class="flex items-center gap-3 mb-6">
      <button @click="router.push('/empleados')" class="text-slate-400 hover:text-slate-600 transition">
        <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="w-5 h-5">
          <path stroke-linecap="round" stroke-linejoin="round" d="M10.5 19.5L3 12m0 0l7.5-7.5M3 12h18" />
        </svg>
      </button>
      <h2 class="text-xl font-bold text-slate-800">Ficha del Empleado</h2>
    </div>

    <!-- Loading -->
    <div v-if="loading" class="flex flex-col items-center justify-center py-24 gap-3 bg-white rounded-xl border border-slate-200">
      <svg class="w-10 h-10 animate-spin text-blue-600" fill="none" viewBox="0 0 24 24">
        <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"/>
        <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
      </svg>
      <p class="text-sm text-slate-500">Cargando Información...</p>
    </div>

    <template v-else-if="store.empleado">
      <!-- Profile header card -->
      <div class="bg-white rounded-xl border border-gray-200 p-6 mb-6">
        <div class="flex flex-col sm:flex-row gap-5 items-start sm:items-center">
          <!-- Foto -->
          <div class="relative group flex-shrink-0">
            <img
              v-if="store.empleado.foto_url"
              :src="store.empleado.foto_url"
              alt="Foto"
              class="w-24 h-24 rounded-full object-cover border-4 border-white shadow-md"
            />
            <div v-else class="w-24 h-24 rounded-full bg-blue-100 flex items-center justify-center text-blue-700 font-bold text-3xl border-4 border-white shadow-md">
              {{ store.empleado.nombres?.charAt(0) }}{{ store.empleado.apellidos?.charAt(0) }}
            </div>
            <button
              v-if="authStore.puede('empleados.editar')"
              @click="showFotoMenu = !showFotoMenu"
              :disabled="uploadingFoto"
              class="absolute bottom-0 right-0 w-7 h-7 bg-blue-600 rounded-full flex items-center justify-center text-white shadow hover:bg-blue-700 transition disabled:opacity-60"
              title="Cambiar foto"
            >
              <svg v-if="uploadingFoto" class="w-3.5 h-3.5 animate-spin" fill="none" viewBox="0 0 24 24">
                <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"/>
                <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
              </svg>
              <svg v-else xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" class="w-3.5 h-3.5">
                <path stroke-linecap="round" stroke-linejoin="round" d="M6.827 6.175A2.31 2.31 0 015.186 7.23c-.38.054-.757.112-1.134.175C2.999 7.58 2.25 8.507 2.25 9.574V18a2.25 2.25 0 002.25 2.25h15A2.25 2.25 0 0021.75 18V9.574c0-1.067-.75-1.994-1.802-2.169a47.865 47.865 0 00-1.134-.175 2.31 2.31 0 01-1.64-1.055l-.822-1.316a2.192 2.192 0 00-1.736-1.039 48.774 48.774 0 00-5.232 0 2.192 2.192 0 00-1.736 1.039l-.821 1.316z" /><path stroke-linecap="round" stroke-linejoin="round" d="M16.5 12.75a4.5 4.5 0 11-9 0 4.5 4.5 0 019 0zM18.75 10.5h.008v.008h-.008V10.5z" />
              </svg>
            </button>

            <!-- Overlay para cerrar el menu al hacer click afuera -->
            <div v-if="showFotoMenu" class="fixed inset-0 z-40" @click="showFotoMenu = false"></div>

            <!-- Menu de opciones -->
            <div
              v-if="showFotoMenu"
              class="absolute z-50 top-full left-1/2 -translate-x-1/2 mt-2 w-44 bg-white rounded-lg shadow-lg border border-slate-200 py-1 text-sm"
            >
              <button @click="abrirCamara" class="w-full text-left px-3 py-2 hover:bg-slate-50 flex items-center gap-2 text-slate-700">
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="w-4 h-4">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M6.827 6.175A2.31 2.31 0 015.186 7.23c-.38.054-.757.112-1.134.175C2.999 7.58 2.25 8.507 2.25 9.574V18a2.25 2.25 0 002.25 2.25h15A2.25 2.25 0 0021.75 18V9.574c0-1.067-.75-1.994-1.802-2.169a47.865 47.865 0 00-1.134-.175 2.31 2.31 0 01-1.64-1.055l-.822-1.316a2.192 2.192 0 00-1.736-1.039 48.774 48.774 0 00-5.232 0 2.192 2.192 0 00-1.736 1.039l-.821 1.316z" /><path stroke-linecap="round" stroke-linejoin="round" d="M16.5 12.75a4.5 4.5 0 11-9 0 4.5 4.5 0 019 0zM18.75 10.5h.008v.008h-.008V10.5z" />
                </svg>
                Tomar foto
              </button>
              <button @click="abrirGaleria" class="w-full text-left px-3 py-2 hover:bg-slate-50 flex items-center gap-2 text-slate-700">
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="w-4 h-4">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5M16.5 12L12 16.5m0 0L7.5 12m4.5 4.5V3" />
                </svg>
                Subir foto
              </button>
              <button
                v-if="store.empleado.foto_url"
                @click="pedirEliminarFoto"
                class="w-full text-left px-3 py-2 hover:bg-red-50 flex items-center gap-2 text-red-600"
              >
                <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="w-4 h-4">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" />
                </svg>
                Eliminar foto
              </button>
            </div>

            <input ref="fotoInput" type="file" accept="image/*" class="hidden" @change="onFotoChange" />
            <input ref="camaraInput" type="file" accept="image/*" capture="environment" class="hidden" @change="onFotoChange" />
          </div>

          <!-- Info principal -->
          <div class="flex-1">
            <div class="flex flex-wrap items-center gap-3 mb-1">
              <h3 class="text-2xl font-bold text-slate-800">{{ store.empleado.nombres }} {{ store.empleado.apellidos }}</h3>
              <span :class="[estadoClass(store.empleado.informacion_laboral?.estado), 'text-xs font-semibold px-2.5 py-1 rounded-full']">
                {{ store.empleado.informacion_laboral?.estado ?? '—' }}
              </span>
            </div>
            <p class="text-slate-500 text-sm">{{ store.empleado.cargo?.nombre ?? '—' }} · {{ store.empleado.departamento?.nombre ?? '—' }}</p>
            <p class="text-slate-400 text-xs mt-1">DNI: {{ store.empleado.cedula }}</p>
          </div>

          <!-- Acciones -->
          <div class="flex flex-wrap gap-2 flex-shrink-0">
            <button
              v-if="authStore.puede('empleados.editar')"
              @click="router.push(`/empleados/${store.empleado.id}/editar`)"
              class="flex items-center gap-2 bg-amber-500 hover:bg-amber-600 text-white text-sm font-semibold px-4 py-2 rounded-lg transition"
            >
              <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="w-4 h-4">
                <path stroke-linecap="round" stroke-linejoin="round" d="M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L10.582 16.07a4.5 4.5 0 01-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 011.13-1.897l8.932-8.931zm0 0L19.5 7.125" />
              </svg>
              Editar
            </button>
            <button
              v-if="authStore.puede('empleados.baja') && store.empleado.informacion_laboral?.estado === 'Inactivo'"
              @click="empleadoReintegro = store.empleado"
              class="flex items-center gap-2 bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold px-4 py-2 rounded-lg transition"
            >
              <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" d="M16.023 9.348h4.992v-.001M2.985 19.644v-4.992m0 0h4.992m-4.993 0l3.181 3.183a8.25 8.25 0 0013.803-3.7M4.031 9.865a8.25 8.25 0 0113.803-3.7l3.181 3.182m0-4.991v4.99" />
              </svg>
              Reintegrar
            </button>
            <button
              v-else-if="authStore.puede('empleados.baja')"
              @click="empleadoCese = store.empleado"
              class="flex items-center gap-2 border border-red-200 text-red-600 hover:bg-red-50 text-sm font-semibold px-4 py-2 rounded-lg transition"
            >
              <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" d="M18.364 18.364A9 9 0 005.636 5.636m12.728 12.728A9 9 0 015.636 5.636m12.728 12.728L5.636 5.636" />
              </svg>
              Dar de baja
            </button>
          </div>
        </div>
      </div>

      <!-- Details grid -->
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-6">

        <!-- Datos Personales -->
        <div class="bg-white rounded-xl border border-gray-200 p-6">
          <h4 class="font-semibold text-slate-700 mb-4 text-sm uppercase tracking-wide">Datos Personales</h4>
          <dl class="space-y-3">
            <div class="grid grid-cols-[7.5rem_minmax(0,1fr)] sm:grid-cols-2 gap-2 text-sm [overflow-wrap:anywhere]">
              <dt class="text-slate-400">Sexo</dt>
              <dd class="text-slate-700 font-medium">{{ store.empleado.genero }}</dd>
            </div>
            <div class="grid grid-cols-[7.5rem_minmax(0,1fr)] sm:grid-cols-2 gap-2 text-sm [overflow-wrap:anywhere]">
              <dt class="text-slate-400">Nacimiento</dt>
              <dd class="text-slate-700 font-medium">{{ formatDate(store.empleado.fecha_nacimiento) }} ({{ store.empleado.edad }} años)</dd>
            </div>
            <div class="grid grid-cols-[7.5rem_minmax(0,1fr)] sm:grid-cols-2 gap-2 text-sm [overflow-wrap:anywhere]">
              <dt class="text-slate-400">Estado Civil</dt>
              <dd class="text-slate-700 font-medium">{{ store.empleado.estado_civil }}</dd>
            </div>
            <div class="grid grid-cols-[7.5rem_minmax(0,1fr)] sm:grid-cols-2 gap-2 text-sm [overflow-wrap:anywhere]">
              <dt class="text-slate-400">N° de Hijos</dt>
              <dd class="text-slate-700 font-medium">{{ store.empleado.num_hijos }}</dd>
            </div>
            <div class="grid grid-cols-[7.5rem_minmax(0,1fr)] sm:grid-cols-2 gap-2 text-sm [overflow-wrap:anywhere]">
              <dt class="text-slate-400">Tipo de Sangre</dt>
              <dd class="text-slate-700 font-medium">{{ store.empleado.tipo_sangre }}</dd>
            </div>
            <div class="grid grid-cols-[7.5rem_minmax(0,1fr)] sm:grid-cols-2 gap-2 text-sm [overflow-wrap:anywhere]">
              <dt class="text-slate-400">Nacionalidad</dt>
              <dd class="text-slate-700 font-medium">{{ store.empleado.nacionalidad }}</dd>
            </div>
            <div class="grid grid-cols-[7.5rem_minmax(0,1fr)] sm:grid-cols-2 gap-2 text-sm [overflow-wrap:anywhere]">
              <dt class="text-slate-400">Residencia</dt>
              <dd class="text-slate-700 font-medium">{{ store.empleado.residencia }}</dd>
            </div>
            <div class="grid grid-cols-[7.5rem_minmax(0,1fr)] sm:grid-cols-2 gap-2 text-sm [overflow-wrap:anywhere]">
              <dt class="text-slate-400">Teléfono</dt>
              <dd class="text-slate-700 font-medium">{{ store.empleado.telefono }}</dd>
            </div>
            <div class="grid grid-cols-[7.5rem_minmax(0,1fr)] sm:grid-cols-2 gap-2 text-sm [overflow-wrap:anywhere]">
              <dt class="text-slate-400">Correo</dt>
              <dd class="text-slate-700 font-medium">{{ store.empleado.correo ?? '—' }}</dd>
            </div>
            <div class="grid grid-cols-[7.5rem_minmax(0,1fr)] sm:grid-cols-2 gap-2 text-sm [overflow-wrap:anywhere]">
              <dt class="text-slate-400">Emergencia</dt>
              <dd class="text-slate-700 font-medium">{{ store.empleado.contacto_emergencia }}<span v-if="store.empleado.parentesco_emergencia"> ({{ store.empleado.parentesco_emergencia }})</span> · {{ store.empleado.telefono_emergencia }}</dd>
            </div>
          </dl>
        </div>

        <!-- Información Laboral -->
        <div class="bg-white rounded-xl border border-gray-200 p-6">
          <h4 class="font-semibold text-slate-700 mb-4 text-sm uppercase tracking-wide">Información Laboral</h4>
          <dl class="space-y-3" v-if="store.empleado.informacion_laboral">
            <div class="grid grid-cols-[7.5rem_minmax(0,1fr)] sm:grid-cols-2 gap-2 text-sm [overflow-wrap:anywhere]">
              <dt class="text-slate-400">Tipo Contrato</dt>
              <dd class="text-slate-700 font-medium">{{ store.empleado.informacion_laboral.tipo_contrato }}</dd>
            </div>
            <div class="grid grid-cols-[7.5rem_minmax(0,1fr)] sm:grid-cols-2 gap-2 text-sm [overflow-wrap:anywhere]">
              <dt class="text-slate-400">Fecha Inicio</dt>
              <dd class="text-slate-700 font-medium">{{ formatDate(store.empleado.informacion_laboral.fecha_inicio) }}</dd>
            </div>
            <div v-if="tiempoLaborando(store.empleado.informacion_laboral.fecha_inicio, fechaCeseVigente)" class="grid grid-cols-[7.5rem_minmax(0,1fr)] sm:grid-cols-2 gap-2 text-sm [overflow-wrap:anywhere]">
              <dt class="text-slate-400">{{ fechaCeseVigente ? 'Tiempo laborado' : 'Tiempo laborando' }}</dt>
              <dd :class="fechaCeseVigente ? 'text-slate-700' : 'text-emerald-600'" class="font-medium">
                {{ tiempoLaborando(store.empleado.informacion_laboral.fecha_inicio, fechaCeseVigente) }}
              </dd>
            </div>
            <template v-if="store.empleado.informacion_laboral.tipo_contrato !== 'Ejecutivo'">
            <template v-if="authStore.puede('salarios.ver')">
            <div class="grid grid-cols-[7.5rem_minmax(0,1fr)] sm:grid-cols-2 gap-2 text-sm [overflow-wrap:anywhere]">
              <dt class="text-slate-400">Salario Base</dt>
              <dd class="text-slate-700 font-bold text-base">{{ formatCurrency(store.empleado.informacion_laboral.salario_base, store.empleado.informacion_laboral.moneda) }}</dd>
            </div>
            <div class="grid grid-cols-[7.5rem_minmax(0,1fr)] sm:grid-cols-2 gap-2 text-sm [overflow-wrap:anywhere]">
              <dt class="text-slate-400">Quincenal</dt>
              <dd class="text-slate-700 font-medium">{{ formatCurrency(store.empleado.informacion_laboral.salario_quincenal, store.empleado.informacion_laboral.moneda) }}</dd>
            </div>
            <div class="grid grid-cols-[7.5rem_minmax(0,1fr)] sm:grid-cols-2 gap-2 text-sm [overflow-wrap:anywhere]">
              <dt class="text-slate-400">Diario</dt>
              <dd class="text-slate-700 font-medium">{{ formatCurrency(store.empleado.informacion_laboral.salario_diario, store.empleado.informacion_laboral.moneda) }}</dd>
            </div>
            </template>
            <div class="grid grid-cols-[7.5rem_minmax(0,1fr)] sm:grid-cols-2 gap-2 text-sm [overflow-wrap:anywhere]">
              <dt class="text-slate-400">Forma de Pago</dt>
              <dd class="text-slate-700 font-medium">
                {{ store.empleado.informacion_laboral.forma_de_pago }}
                <span
                  v-if="store.empleado.informacion_laboral.forma_de_pago !== 'Transferencia' && store.empleado.informacion_laboral.num_cuenta"
                  class="block text-xs font-normal text-blue-600"
                  title="Tiene cuenta registrada, pero cobra por cheque a solicitud suya. Para volver a depositarle, cambie la forma de pago a Transferencia."
                >
                  A solicitud (tiene cuenta)
                </span>
              </dd>
            </div>
            <div class="grid grid-cols-[7.5rem_minmax(0,1fr)] sm:grid-cols-2 gap-2 text-sm [overflow-wrap:anywhere]">
              <dt class="text-slate-400">Banco</dt>
              <dd class="text-slate-700 font-medium">{{ store.empleado.informacion_laboral.banco?.nombre ?? '—' }}</dd>
            </div>
            <div class="grid grid-cols-[7.5rem_minmax(0,1fr)] sm:grid-cols-2 gap-2 text-sm [overflow-wrap:anywhere]">
              <dt class="text-slate-400">N° Cuenta</dt>
              <dd class="text-slate-700 font-medium font-mono">{{ store.empleado.informacion_laboral.num_cuenta ?? '—' }}</dd>
            </div>
            </template>
            <p v-else class="text-xs text-violet-700 bg-violet-50 rounded-lg px-3 py-2">
              Ejecutivo: no aparece en planillas, aguinaldo ni catorceavo.
            </p>
            <div v-if="store.empleado.informacion_laboral.fecha_cese" class="grid grid-cols-[7.5rem_minmax(0,1fr)] sm:grid-cols-2 gap-2 text-sm [overflow-wrap:anywhere]">
              <dt class="text-slate-400">Fecha Cese</dt>
              <dd class="text-red-600 font-medium">{{ formatDate(store.empleado.informacion_laboral.fecha_cese) }}</dd>
            </div>
            <div v-if="store.empleado.informacion_laboral.motivo_cese" class="text-sm">
              <dt class="text-slate-400 mb-1">Motivo de Cese</dt>
              <dd class="text-slate-700 bg-slate-50 rounded p-2 text-xs">{{ store.empleado.informacion_laboral.motivo_cese }}</dd>
            </div>
          </dl>
        </div>
      </div>

      <HistorialLaboral v-if="authStore.puede('empleados.ver_historial')" class="mt-6" :id-empleado="store.empleado.id" :version="versionHistorial" />
    </template>

    <CeseModal :empleado="empleadoCese" @cerrar="empleadoCese = null" @guardado="despuesDeMovimiento" />
    <ReintegroModal :empleado="empleadoReintegro" @cerrar="empleadoReintegro = null" @guardado="despuesDeMovimiento" />

    <!-- Modal confirmación: eliminar foto -->
    <Teleport to="body">
      <div
        v-if="showConfirmEliminarFoto"
        class="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4"
        @click.self="showConfirmEliminarFoto = false"
      >
        <div class="bg-white rounded-2xl shadow-xl w-full max-w-md p-6 space-y-4">
          <div class="flex items-center gap-3">
            <div class="w-10 h-10 rounded-full bg-red-100 flex items-center justify-center flex-shrink-0">
              <svg class="w-5 h-5 text-red-600" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor">
                <path stroke-linecap="round" stroke-linejoin="round" d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0" />
              </svg>
            </div>
            <div>
              <h3 class="text-base font-bold text-slate-800">Eliminar foto</h3>
              <p class="text-xs text-slate-500 mt-0.5">Esta acción no se puede deshacer</p>
            </div>
          </div>

          <p class="text-sm text-slate-600">
            ¿Seguro que deseas eliminar la foto de {{ store.empleado?.nombres }} {{ store.empleado?.apellidos }}?
          </p>

          <div class="flex justify-end gap-3 pt-1">
            <button
              type="button"
              @click="showConfirmEliminarFoto = false"
              :disabled="eliminandoFoto"
              class="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-300 text-sm text-slate-700 hover:bg-slate-50 transition-colors disabled:opacity-60"
            >
              Cancelar
            </button>
            <button
              type="button"
              @click="confirmarEliminarFoto"
              :disabled="eliminandoFoto"
              class="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-sm font-semibold transition-colors"
            >
              <svg v-if="eliminandoFoto" class="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
                <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"/>
                <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
              </svg>
              {{ eliminandoFoto ? 'Eliminando...' : 'Sí, eliminar' }}
            </button>
          </div>
        </div>
      </div>
    </Teleport>
  </div>
</template>

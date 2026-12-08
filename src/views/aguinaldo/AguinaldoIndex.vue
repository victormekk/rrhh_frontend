<script setup>
import { ref, computed, onMounted, watch } from 'vue'
import { useRouter, useRoute } from 'vue-router'
import { useAguinaldoStore } from '../../stores/aguinaldo'
import { useAuthStore } from '../../stores/auth'
import { useToast } from '../../composables/useToast'

const router = useRouter()
const route  = useRoute()
const store  = useAguinaldoStore()
const authStore = useAuthStore()
const { error, info } = useToast()

// Una planilla especial cerrada no se puede anular: el candado solo avisa.
function avisoCerrada() {
  info('Planilla especial cerrada, no se puede anular.')
}

// Planillas Especiales: aguinaldo y catorceavo, de fijos y extras, en una sola lista
// con filtros (el concepto y el tipo se eligen al crear cada planilla).
const filtroTipo     = ref(route.query.tipo ?? '')
const filtroConcepto = ref(route.query.concepto ?? '')

const listaFiltrada = computed(() =>
  store.lista.filter((a) =>
    (!filtroTipo.value || a.tipo_aguinaldo === filtroTipo.value) &&
    (!filtroConcepto.value || a.concepto === filtroConcepto.value)
  )
)

// Los filtros viajan en la URL para que al volver de Crear o del detalle la lista quede igual.
const filtrosQuery = () => ({ concepto: filtroConcepto.value || undefined, tipo: filtroTipo.value || undefined })

function generar() {
  router.push({ path: '/aguinaldo/crear', query: filtrosQuery() })
}

onMounted(() => store.fetchLista())

watch(() => route.query, (q) => {
  filtroTipo.value     = q.tipo ?? ''
  filtroConcepto.value = q.concepto ?? ''
})

// ── modal confirmación de eliminar ───────────────────────────────────────────
const showConfirm  = ref(false)
const confirmItem  = ref(null)
const eliminando   = ref(false)

function eliminar(nombre) {
  confirmItem.value = nombre
  showConfirm.value = true
}

function cancelarEliminar() {
  showConfirm.value = false
  confirmItem.value = null
}

async function confirmarEliminar() {
  eliminando.value = true
  try {
    await store.eliminar(confirmItem.value)
    await store.fetchLista()
    cancelarEliminar()
  } catch {
    error('Ocurrió un error. Intenta de nuevo.')
  } finally {
    eliminando.value = false
  }
}

function tipoClass(tipo) {
  const m = {
    Fijos:   'bg-blue-100 text-blue-700',
    Extras:  'bg-amber-100 text-amber-700',
    Ambos:   'bg-purple-100 text-purple-700',
  }
  return m[tipo] ?? 'bg-gray-100 text-gray-600'
}

function estadoClass(estado) {
  return estado === 'Cerrado'
    ? 'bg-slate-100 text-slate-600'
    : 'bg-emerald-100 text-emerald-700'
}

function formatCurrency(val) {
  if (val == null) return '—'
  return 'L ' + Number(val).toLocaleString('es-HN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
}

function formatDate(d) {
  if (!d) return '—'
  const date = new Date(String(d).slice(0, 10) + 'T00:00:00')
  if (isNaN(date.getTime())) return '—'
  return date.toLocaleDateString('es-HN', { year: 'numeric', month: 'short', day: 'numeric' })
}
</script>

<template>
  <div>
    <!-- Top bar -->
    <div class="flex flex-col sm:flex-row sm:items-center gap-3 mb-6">
      <div class="flex-1 flex gap-3">
        <select v-model="filtroConcepto" class="border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500">
          <option value="">Aguinaldo y Catorceavo</option>
          <option>Aguinaldo</option>
          <option>Catorceavo</option>
        </select>
        <select v-model="filtroTipo" class="border border-slate-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500">
          <option value="">Todos los tipos</option>
          <option>Fijos</option>
          <option>Extras</option>
        </select>
      </div>
      <button
        v-if="authStore.puede('aguinaldo.crear')"
        @click="generar"
        class="flex items-center gap-2 bg-blue-700 hover:bg-blue-800 text-white text-sm font-semibold px-4 py-2 rounded-lg transition"
      >
        <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor" class="w-4 h-4">
          <path stroke-linecap="round" stroke-linejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
        </svg>
        Nueva Planilla Especial
      </button>
    </div>

    <!-- Table -->
    <div class="bg-white rounded-xl border border-gray-200 overflow-hidden">
      <div class="overflow-x-auto">
        <table class="w-full text-sm">
          <thead>
            <tr class="bg-slate-50 border-b border-gray-200 text-left text-xs font-semibold text-slate-500 uppercase tracking-wide">
              <th class="px-4 py-3">Nombre</th>
              <th class="px-4 py-3">Concepto</th>
              <th class="px-4 py-3">Tipo</th>
              <th class="px-4 py-3">Fecha</th>
              <th class="px-4 py-3 text-right">Empleados</th>
              <th class="px-4 py-3 text-right">Total</th>
              <th class="px-4 py-3">Estado</th>
              <th class="px-4 py-3 text-right">Acciones</th>
            </tr>
          </thead>
          <tbody>
            <template v-if="store.loading">
              <tr v-for="n in 4" :key="n" class="border-b border-slate-100">
                <td v-for="i in 8" :key="i" class="px-4 py-3">
                  <div class="h-4 bg-slate-200 rounded animate-pulse" />
                </td>
              </tr>
            </template>

            <tr v-else-if="listaFiltrada.length === 0">
              <td colspan="8" class="px-4 py-12 text-center text-slate-400">
                No hay planillas especiales generadas.
              </td>
            </tr>

            <tr
              v-else
              v-for="a in listaFiltrada"
              :key="a.nombre_aguinaldo"
              class="border-b border-gray-100 hover:bg-slate-50 transition-colors"
            >
              <td class="px-4 py-3 font-medium text-slate-800">{{ a.nombre_aguinaldo }}</td>
              <td class="px-4 py-3 text-slate-700">{{ a.concepto }}</td>
              <td class="px-4 py-3">
                <span :class="[tipoClass(a.tipo_aguinaldo), 'text-xs font-medium px-2.5 py-1 rounded-full']">
                  {{ a.tipo_aguinaldo }}
                </span>
              </td>
              <td class="px-4 py-3 text-slate-600">{{ formatDate(a.fecha_generada) }}</td>
              <td class="px-4 py-3 text-right font-medium text-slate-700">{{ a.empleados }}</td>
              <td class="px-4 py-3 text-right font-semibold text-slate-800">{{ formatCurrency(a.total) }}</td>
              <td class="px-4 py-3">
                <span :class="[estadoClass(a.estado), 'text-xs font-medium px-2.5 py-1 rounded-full']">
                  {{ a.estado }}
                </span>
              </td>
              <td class="px-4 py-3">
                <div class="flex items-center justify-end gap-1">
                  <button
                    @click="router.push({ path: `/aguinaldo/${encodeURIComponent(a.nombre_aguinaldo)}`, query: filtrosQuery() })"
                    class="p-1.5 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded transition"
                    title="Ver detalle"
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="w-4 h-4">
                      <path stroke-linecap="round" stroke-linejoin="round" d="M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.964-7.178z" /><path stroke-linecap="round" stroke-linejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                    </svg>
                  </button>
                  <button
                    v-if="authStore.puede('aguinaldo.eliminar') && a.estado === 'Activo'"
                    @click="eliminar(a.nombre_aguinaldo)"
                    class="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded transition"
                    title="Anular planilla especial"
                    aria-label="Anular planilla especial"
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="w-4 h-4">
                      <path stroke-linecap="round" stroke-linejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9zM9.75 12.75l4.5 4.5m0-4.5l-4.5 4.5" />
                    </svg>
                  </button>
                  <button
                    v-if="a.estado === 'Cerrado'"
                    @click="avisoCerrada"
                    class="p-1.5 text-slate-400 hover:text-slate-600 hover:bg-slate-100 rounded transition"
                    title="Planilla especial cerrada, no se puede anular"
                    aria-label="Planilla especial cerrada, no se puede anular"
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor" class="w-4 h-4">
                      <path stroke-linecap="round" stroke-linejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 10-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 002.25-2.25v-6.75a2.25 2.25 0 00-2.25-2.25H6.75a2.25 2.25 0 00-2.25 2.25v6.75a2.25 2.25 0 002.25 2.25z" />
                      <path stroke-linecap="round" stroke-linejoin="round" d="M9.75 14.25l1.5 1.5 3-3" />
                    </svg>
                  </button>
                </div>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
    </div>
  </div>

  <!-- Modal confirmación anular planilla especial -->
  <Teleport to="body">
    <div
      v-if="showConfirm"
      class="fixed inset-0 z-50 flex items-center justify-center bg-black/40 backdrop-blur-sm p-4"
      @click.self="cancelarEliminar"
    >
      <div class="bg-white rounded-2xl shadow-xl w-full max-w-md p-6 space-y-4">

        <!-- Encabezado -->
        <div class="flex items-center gap-3">
          <div class="w-10 h-10 rounded-full bg-red-100 flex items-center justify-center flex-shrink-0">
            <svg class="w-5 h-5 text-red-600" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor">
              <path stroke-linecap="round" stroke-linejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9zM9.75 12.75l4.5 4.5m0-4.5l-4.5 4.5" />
            </svg>
          </div>
          <div>
            <h3 class="text-base font-bold text-slate-800">Anular planilla especial</h3>
            <p class="text-xs text-slate-500 mt-0.5">¿Seguro que quieres anular esta planilla?</p>
          </div>
        </div>

        <!-- Detalle -->
        <div class="bg-slate-50 rounded-xl border border-slate-200 px-4 py-3 text-sm">
          <div class="flex justify-between items-center">
            <span class="text-slate-500">Planilla</span>
            <span class="font-semibold text-slate-800">{{ confirmItem }}</span>
          </div>
        </div>

        <p class="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
          Esta acción no se puede deshacer.
        </p>

        <!-- Acciones -->
        <div class="flex justify-end gap-3 pt-1">
          <button
            type="button"
            @click="cancelarEliminar"
            :disabled="eliminando"
            class="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg border border-slate-300 text-sm text-slate-700 hover:bg-slate-50 transition-colors disabled:opacity-60"
          >
            <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke-width="2" stroke="currentColor">
              <path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12" />
            </svg>
            Cancelar
          </button>
          <button
            type="button"
            @click="confirmarEliminar"
            :disabled="eliminando"
            class="inline-flex items-center gap-1.5 px-5 py-2 rounded-lg bg-red-600 hover:bg-red-700 disabled:opacity-60 text-white text-sm font-semibold transition-colors"
          >
            <svg v-if="eliminando" class="w-4 h-4 animate-spin" fill="none" viewBox="0 0 24 24">
              <circle class="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" stroke-width="4"/>
              <path class="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
            </svg>
            <svg v-else class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke-width="1.5" stroke="currentColor">
              <path stroke-linecap="round" stroke-linejoin="round" d="M19.5 14.25v-2.625a3.375 3.375 0 00-3.375-3.375h-1.5A1.125 1.125 0 0113.5 7.125v-1.5a3.375 3.375 0 00-3.375-3.375H8.25m2.25 0H5.625c-.621 0-1.125.504-1.125 1.125v17.25c0 .621.504 1.125 1.125 1.125h12.75c.621 0 1.125-.504 1.125-1.125V11.25a9 9 0 00-9-9zM9.75 12.75l4.5 4.5m0-4.5l-4.5 4.5" />
            </svg>
            {{ eliminando ? 'Anulando...' : 'Anular' }}
          </button>
        </div>
      </div>
    </div>
  </Teleport>
</template>
